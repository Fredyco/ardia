import { showToast } from "../app/toasts";
import { useBrowser, type BrowserState } from "../browser/store";
import { lastClosedEntry } from "../windows/reopenClosed";
import { patchWindowUi } from "../windows/ui";

export type WindowUndo = { title: string; undo: () => boolean | void; canUndo?: (s: BrowserState) => boolean };

type Kept = WindowUndo & { at: number };

export const MAX_WINDOW_UNDOS = 30;
const TOAST = "windowUndo";
const stacks = new Map<string, Kept[]>();

function publish(windowId: string) {
  const top = stacks.get(windowId)?.at(-1);
  const s = useBrowser.getState();
  const shown = s.windowUi[windowId]?.undo;
  if (!s.windows[windowId] || (shown?.at === top?.at && shown?.title === top?.title)) return;
  useBrowser.setState((now) => patchWindowUi(now, windowId, { undo: top ? { title: top.title, at: top.at } : undefined }));
}

export function noteUndoable(windowId: string, entry: WindowUndo) {
  const s = useBrowser.getState();
  if (!s.windows[windowId]) return;
  for (const id of stacks.keys()) if (!s.windows[id]) stacks.delete(id);
  const stack = stacks.get(windowId) ?? [];
  stack.push({ ...entry, at: Date.now() });
  if (stack.length > MAX_WINDOW_UNDOS) stack.splice(0, stack.length - MAX_WINDOW_UNDOS);
  stacks.set(windowId, stack);
  publish(windowId);
}

export function windowUndoTitle(s: BrowserState, windowId: string): string | null {
  const top = s.windowUi[windowId]?.undo;
  const closed = lastClosedEntry(s, windowId);
  if (closed && (!top || closed.closedAt > top.at)) return "Undo Close Tab";
  return top ? `Undo ${top.title}` : null;
}

export function undoLastChange(windowId: string): boolean {
  const stack = stacks.get(windowId) ?? [];
  for (;;) {
    const s = useBrowser.getState();
    const top = stack.at(-1);
    const closed = lastClosedEntry(s, windowId);
    if (closed && (!top || closed.closedAt > top.at)) {
      publish(windowId);
      s.reopenClosed(windowId);
      return true;
    }
    if (!top) {
      publish(windowId);
      return false;
    }
    stack.pop();
    if (top.canUndo && !top.canUndo(s)) continue;
    const undone = top.undo() !== false;
    publish(windowId);
    if (undone) showToast(windowId, `Undid ${top.title}`, undefined, { icon: "arrow.uturn.backward", key: TOAST });
    else showToast(windowId, `Couldn't undo ${top.title}`, "The tabs have changed since.", { icon: "exclamationmark.triangle", key: TOAST });
    return undone;
  }
}
