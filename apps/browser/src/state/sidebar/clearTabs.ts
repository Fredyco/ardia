import { closeTab } from "../browser/actions";
import { useBrowser } from "../browser/store";
import { activeTabId, plural } from "../browser/model";
import { pinnedGroupMembers } from "../browser/structure";
import { showToast } from "../app/toasts";
import { closeIntent, openPages } from "../tabs/tabs";
import { cleanedTabsFor } from "../pins/closedTabs";
import { canUndoClear, clearedTabIds, type ClearedTabs } from "../pins/clearedTabs";
import { live } from "../live/store";
import { noteCleanUp, noteClearClosedSelectedTab } from "../telemetry/usage";
import { duplicateTabIds } from "../pins/duplicateTabs";
import { noteDuplicateTabsClosed, noteDuplicateTabsUndo } from "../telemetry/tidyTabsCounts";
import { showUndoToast } from "./undoToast";
import { userClose, type ByUser } from "../tabs/closeActivation";

const store = () => useBrowser.getState();

export function closeAllTabs(windowId: string, user?: ByUser) {
  const cleared = store().clearUnpinnedTabs(windowId, user ? userClose(clearedTabIds(store(), windowId), user) : {});
  const count = (cleared?.entries.length ?? 0) + (cleared?.blankPanes?.length ?? 0);
  if (!cleared || !count) return;
  if (cleared.selectedTabId) noteClearClosedSelectedTab(user?.consent);
  showClearUndo(cleared, "Clear", `Cleared ${plural(count, "Tab")}`, "arrow.down");
}

function unloadPinnedPages(windowId: string, profileId: string, user: ByUser): number {
  const s = store();
  const shown = activeTabId(s, windowId, profileId);
  const pages = new Set<string>();
  let tabs = 0;
  const inPinnedFolders = pinnedGroupMembers(s.groups);
  for (const t of Object.values(s.tabs)) {
    if ((!t.pin && !inPinnedFolders.has(t.id)) || t.profileId !== profileId || t.id === shown || !openPages(s, t.id).length) continue;
    const intent = closeIntent(s, t.id);
    if (intent.kind !== "unload" || intent.ids.includes(shown ?? "")) continue;
    tabs++;
    for (const id of intent.ids) pages.add(id);
  }
  if (!pages.size) return 0;
  const ids = [...pages];
  s.closeTabs(ids, userClose(ids, user, { keepTopApps: false }));
  return tabs;
}

const unloadedTitle = (tabs: number) => `Unloaded ${plural(tabs, "Pinned Tab")}`;

export function unloadPinnedTabs(windowId: string, profileId: string, user: ByUser) {
  const tabs = unloadPinnedPages(windowId, profileId, user);
  showToast(windowId, tabs ? unloadedTitle(tabs) : "No pinned tabs to unload", undefined, { icon: "moon.zzz", key: "unloadPinned" });
}

export function clearAllTabs(windowId: string, profileId: string, user: ByUser) {
  if (!clearedTabIds(store(), windowId).length) return unloadPinnedTabs(windowId, profileId, user);
  const cleared = store().clearUnpinnedTabs(windowId, userClose(clearedTabIds(store(), windowId), user));
  const count = (cleared?.entries.length ?? 0) + (cleared?.blankPanes?.length ?? 0);
  if (cleared?.selectedTabId) noteClearClosedSelectedTab(user.consent);
  const unloaded = unloadPinnedPages(windowId, profileId, user);
  if (!cleared || !count) return void showToast(windowId, unloaded ? unloadedTitle(unloaded) : "Nothing to clear", undefined, { icon: "moon.zzz", key: "unloadPinned" });
  showClearUndo(cleared, "Clear", `Cleared ${plural(count, "Tab")}${unloaded ? `, ${unloadedTitle(unloaded)}` : ""}`, "arrow.down");
}

export function closeDuplicateTabs(windowId: string, user?: ByUser) {
  const closed = store().closeDuplicateTabs(windowId, user ? userClose(duplicateTabIds(store(), windowId), user) : {});
  if (!closed?.entries.length) return;
  noteDuplicateTabsClosed(closed.entries.length, user?.consent);
  showClearUndo(closed, "Close Duplicate Tabs", `Closed ${plural(closed.entries.length, "Duplicate Tab")}`, "square.on.square", () => noteDuplicateTabsUndo(user?.consent));
}

export function cleanUpWithUndo(windowId: string) {
  const before = new Set(cleanedTabsFor(store(), windowId).map((c) => c.id));
  if (!store().cleanUpTabs(windowId)) return;
  const cleanedIds = cleanedTabsFor(store(), windowId).map((c) => c.id).filter((id) => !before.has(id));
  showUndoToast(windowId, `Cleaned Up ${plural(cleanedIds.length, "Tab")}`, "wand.and.stars", {
    act: "Clean Up",
    undo: () => {
      noteCleanUp("undone");
      store().restoreCleaned(cleanedIds, windowId);
    },
    watched: (s) => [s.cleanedTabs, s.privateCleanedTabs],
    canUndo: (s) => {
      const left = new Set(cleanedTabsFor(s, windowId).map((c) => c.id));
      return cleanedIds.every((id) => left.has(id));
    },
  });
}

export function middleClickTab(tabId: string, user: ByUser) {
  const removed = store().removeClosedPin(tabId);
  if (!removed) return void closeTab(tabId, { user });
  if (removed.entries.length) showClearUndo(removed, "Remove Pinned Tab", "Removed Pinned Tab", "pin.slash");
}

const showClearUndo = (cleared: ClearedTabs, act: string, title: string, icon: string, onUndo?: () => void) =>
  showUndoToast(cleared.windowId, title, icon, {
    act,
    undo: () => {
      store().undoClearTabs(cleared, (folderId) => !!live().folders[folderId]);
      onUndo?.();
    },
    watched: (s) => [s.windows[cleared.windowId], s.tabs, s.groups, s.splits, s.closedTabs],
    canUndo: (s) => canUndoClear(s, cleared),
  });
