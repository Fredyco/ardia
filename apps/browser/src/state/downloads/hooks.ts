import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useBrowser } from "../browser/store";
import { downloadsIn } from "./downloadsSlice";
import { useDownloadProgress, withProgress } from "./progress";

export function useDownload(id: string) {
  const download = useBrowser((s) => s.downloads.find((d) => d.id === id));
  const progress = useDownloadProgress((s) => s[id]);
  return useMemo(() => withProgress(download, progress), [download, progress]);
}

export function useDownloadingSteps(windowId: string, steps: number): number | null {
  const ids = useBrowser(useShallow((s) => downloadsIn(s, windowId).filter((d) => d.state === "downloading").map((d) => d.id)));
  return useDownloadProgress((live) => {
    let received = 0;
    let total = 0;
    for (const id of ids) {
      const progress = live[id];
      if (!progress || progress.total <= 0) continue;
      received += Math.min(progress.received, progress.total);
      total += progress.total;
    }
    return total > 0 ? Math.round((received / total) * steps) : null;
  });
}
