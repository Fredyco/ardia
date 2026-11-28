import { withEntry } from "../browser/changes";
import { useBrowser, type BrowserState } from "../browser/store";
import type { TabGroup, TabPin } from "../browser/types";
import { depthOf, innermostGroupOf, withParent } from "../groups/groups";
import { placing } from "../pins/placing";
import { withGroup } from "../pins/tabGrouping";
import { withSplitRows } from "../splits/splits";
import { sameList } from "../../lib/lists";
import { noteUndoable } from "./windowUndo";

type Spot = { pin: TabPin | null; groupId: string | null; home: string | null };

type Layout = { order: string[]; spots: Map<string, Spot>; groups: TabGroup[] };

type LayoutChange = {
  windowId: string;
  profileId: string;
  title: string;
  order: string[];
  spots: Record<string, Spot>;
  removed: TabGroup[];
  left: string[];
  touched: Record<string, string>;
};

const LOOSE: Spot = { pin: null, groupId: null, home: null };

const placeKey = ({ pin, groupId }: Pick<Spot, "pin" | "groupId">) => `${pin ? (pin.as === "tile" ? `tile:${pin.folder?.id ?? ""}` : "row") : ""}|${groupId ?? ""}`;

function layoutOf(s: BrowserState, windowId: string, profileId: string): Layout | null {
  const w = s.windows[windowId];
  if (!w) return null;
  const groups = Object.values(s.groups)
    .filter((g) => g.windowId === windowId && g.profileId === profileId)
    .map((g) => ({ g, depth: depthOf(s.groups, g.id) }))
    .sort((a, z) => a.depth - z.depth)
    .map(({ g }) => g);
  const innermost = new Map<string, string>();
  for (const g of groups) for (const id of g.tabIds) innermost.set(id, g.id);
  const order = w.tabIds.filter((id) => s.tabs[id]?.profileId === profileId);
  const spots = new Map(order.map((id): [string, Spot] => [id, { pin: s.tabs[id]!.pin, groupId: innermost.get(id) ?? null, home: s.tabs[id]!.pinnedUrl }]));
  return { order, spots, groups };
}

const followers = (order: string[]) => new Map(order.map((id, at) => [id, order[at + 1] ?? null]));

function changeBetween(before: BrowserState, after: BrowserState, windowId: string): LayoutChange | null {
  const w = before.windows[windowId];
  const now = after.windows[windowId];
  if (!w || !now || w.kind === "small" || w.profileId !== now.profileId) return null;
  if (w === now && before.groups === after.groups && before.tabs === after.tabs) return null;
  const was = layoutOf(before, windowId, w.profileId);
  const is = layoutOf(after, windowId, w.profileId);
  if (!was || !is || was.order.length !== is.order.length || !is.order.every((id) => was.spots.has(id))) return null;
  for (const g of is.groups) {
    const earlier = before.groups[g.id];
    if (earlier && (earlier.pinned !== g.pinned || (earlier.parentId ?? null) !== (g.parentId ?? null))) return null;
  }
  const removed = was.groups.filter((g) => !after.groups[g.id]);
  if (removed.some((g) => g.pinned)) return null;
  const followedBy = followers(was.order);
  const follows = followers(is.order);
  const touched: Record<string, string> = {};
  const spots: Record<string, Spot> = {};
  let pinned = false;
  let unpinned = false;
  for (const id of was.order) {
    const from = was.spots.get(id)!;
    const to = is.spots.get(id)!;
    if (from.pin || from.groupId || from.home) spots[id] = from;
    if (placeKey(from) === placeKey(to) && followedBy.get(id) === follows.get(id)) continue;
    touched[id] = placeKey(to);
    pinned ||= !from.pin && !!to.pin;
    unpinned ||= !!from.pin && !to.pin;
  }
  if (!Object.keys(touched).length) return null;
  const grouped = is.groups.some((g) => !before.groups[g.id]);
  const title = pinned ? "Pin" : unpinned ? "Unpin" : grouped ? "New Group" : removed.length && sameList(was.order, is.order) ? "Ungroup" : "Move";
  return { windowId, profileId: w.profileId, title, order: was.order, spots, removed, left: is.order, touched };
}

function stillAsLeft(s: BrowserState, c: LayoutChange): boolean {
  if (s.windows[c.windowId]?.profileId !== c.profileId) return false;
  const here = layoutOf(s, c.windowId, c.profileId);
  if (!here) return false;
  const known = new Set(c.left);
  if (!sameList(here.order.filter((id) => known.has(id)), c.left.filter((id) => here.spots.has(id)))) return false;
  const ids = Object.keys(c.touched).filter((id) => here.spots.has(id));
  return ids.length > 0 && ids.every((id) => placeKey(here.spots.get(id)!) === c.touched[id]);
}

const inWindow = (s: BrowserState, c: LayoutChange, id: string) => s.tabs[id]?.windowId === c.windowId && s.tabs[id]?.profileId === c.profileId;

function regrouped(s: BrowserState, c: LayoutChange): BrowserState {
  let next = s;
  for (const g of c.removed) {
    if (next.groups[g.id]) continue;
    const members = g.tabIds.filter((id) => inWindow(next, c, id) && !next.tabs[id]!.pin);
    if (!members.length) continue;
    const [made, id] = withGroup(next, members, { name: g.name, pinned: false, parentId: g.parentId && next.groups[g.parentId] ? g.parentId : null });
    const created = made.groups[id];
    if (!id || !created) continue;
    const { [id]: _, ...others } = made.groups;
    next = { ...made, groups: { ...others, [g.id]: withParent({ ...g, tabIds: created.tabIds, pinned: created.pinned }, created.parentId) } };
  }
  return next;
}

function placedBack(s: BrowserState, c: LayoutChange): BrowserState {
  const known = new Set(c.order);
  const settled = new Set<string>();
  let next = s;
  let following: string | null = null;
  for (let at = c.order.length - 1; at >= 0; at--) {
    const id = c.order[at]!;
    if (settled.has(id) || !inWindow(next, c, id)) continue;
    const block = new Set(withSplitRows(next, [id]));
    const spot = c.spots[id] ?? LOOSE;
    const groupId = spot.groupId && next.groups[spot.groupId] ? spot.groupId : null;
    const tab = next.tabs[id]!;
    const order = next.windows[c.windowId]!.tabIds;
    const follower = order.slice(order.indexOf(id) + 1).find((later) => known.has(later) && !block.has(later) && inWindow(next, c, later)) ?? null;
    const placed = placeKey({ pin: tab.pin, groupId: innermostGroupOf(next.groups, id)?.id ?? null }) === placeKey({ pin: spot.pin, groupId });
    if (!placed || follower !== following) {
      next = placing(
        next,
        [id],
        !spot.pin
          ? { pinned: false, groupId, beforeId: following }
          : spot.pin.as === "row"
            ? { pinned: true, row: true, beforeId: following, last: !following }
            : { pinned: true, row: false, tileFolder: spot.pin.folder ?? null, beforeId: following },
      );
      const moved = next.tabs[id];
      if (moved && spot.home && moved.pinnedUrl !== spot.home) next = { ...next, tabs: withEntry(next.tabs, id, { ...moved, pinnedUrl: spot.home }) };
    }
    block.forEach((pane) => settled.add(pane));
    following = id;
  }
  return next;
}

function restored(s: BrowserState, c: LayoutChange): BrowserState | null {
  if (!stillAsLeft(s, c)) return null;
  let next = s;
  for (let round = 0; round < 2; round++) next = placedBack(regrouped(next, c), c);
  const here = layoutOf(next, c.windowId, c.profileId);
  if (!here) return null;
  const known = new Set(c.order);
  const kept = c.order.filter((id) => here.spots.has(id));
  if (!sameList(here.order.filter((id) => known.has(id)), kept)) return null;
  return kept.every((id) => placeKey(here.spots.get(id)!) === placeKey(c.spots[id] ?? LOOSE)) ? next : null;
}

function putBack(c: LayoutChange): boolean {
  let done = false;
  useBrowser.setState((s) => {
    const next = restored(s, c);
    done = !!next;
    return next ?? s;
  });
  return done;
}

let recording = false;

export function undoably<T>(windowId: string | null | undefined, act: () => T): T {
  if (recording) return act();
  const before = useBrowser.getState();
  recording = true;
  let result: T;
  try {
    result = act();
  } finally {
    recording = false;
  }
  const after = useBrowser.getState();
  const change = windowId && after !== before ? changeBetween(before, after, windowId) : null;
  if (change) noteUndoable(change.windowId, { title: change.title, undo: () => putBack(change), canUndo: (s) => stillAsLeft(s, change) });
  return result;
}

export const undoablyForTabs = <T,>(tabIds: readonly string[], act: () => T): T => undoably(useBrowser.getState().tabs[tabIds[0] ?? ""]?.windowId, act);
