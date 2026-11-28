import { openDownload } from "../downloads/openDownload";
import { useBrowser, type BrowserState } from "../browser/store";
import { downloadVisibleIn } from "../downloads/downloadsSlice";
import { focusedWindowOf } from "./ui";
import { showToast } from "../app/toasts";

const openWhenDone = new Set<string>();

let openingWhenDone = false;

export function startOpenWhenDone() {
  if (openingWhenDone) return;
  openingWhenDone = true;
  useBrowser.subscribeTo(["downloads"], (s, prev) => {
    if (s.downloads === prev.downloads || !openWhenDone.size) return;
    for (const d of s.downloads) {
      if (d.state !== "downloading" && openWhenDone.delete(d.id) && d.state === "finished") void openDownload(d.path);
    }
  });
}

let noticingDownloads = false;

export function startDownloadNotices() {
  if (noticingDownloads) return;
  noticingDownloads = true;
  useBrowser.subscribeTo(["downloads"], (s, prev) => {
    if (s.downloads === prev.downloads) return;
    const windowId = focusedWindowOf(s);
    if (!windowId || s.windowUi[windowId]?.downloadsOpen) return;
    for (const d of s.downloads) {
      if (d.state !== "finished" && d.state !== "failed") continue;
      if (!prev.downloads.some((before) => before.id === d.id && before.state === "downloading")) continue;
      if (!downloadVisibleIn(s, d, s.windows[windowId])) continue;
      showToast(windowId, d.state === "finished" ? `Downloaded ${d.filename}` : `Couldn’t download ${d.filename}`, undefined, {
        icon: d.state === "finished" ? "arrow.down.circle" : "exclamationmark.circle",
        key: "download",
        action: { title: "Show", run: () => useBrowser.getState().setDownloadsOpen(windowId, true) },
      });
    }
  });
}

export const opensWhenDone = (id: string) => openWhenDone.has(id);

export function toggleOpenWhenDone(id: string) {
  if (openWhenDone.has(id)) openWhenDone.delete(id);
  else openWhenDone.add(id);
}

export const onDownloadsChanged = (listener: () => void) =>
  useBrowser.subscribeTo(["downloads"], (s, prev) => {
    if (s.downloads !== prev.downloads) listener();
  });

export function watchNewDownloads(windowId: string, onFresh: (download: BrowserState["downloads"][number]) => void) {
  const seen = new Set(useBrowser.getState().downloads.map((d) => d.id));
  return useBrowser.subscribeTo(["downloads"], (s, prev) => {
    if (s.downloads === prev.downloads) return;
    const fresh = s.downloads.find((d) => !seen.has(d.id));
    s.downloads.forEach((d) => seen.add(d.id));
    if (!fresh || focusedWindowOf(s) !== windowId || !downloadVisibleIn(s, fresh, s.windows[windowId])) return;
    onFresh(fresh);
  });
}
