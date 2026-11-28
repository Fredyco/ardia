import { copyImage } from "../../platform/clipboard";
import { webviews } from "../../platform/webviews";
import { useBrowser } from "../browser/store";
import { showToast } from "../app/toasts";

const TOAST = "pagePicture";
const copying = new Set<string>();

export async function copyPagePicture(tabId: string): Promise<boolean> {
  const tab = useBrowser.getState().tabs[tabId];
  const web = webviews.get(tabId);
  if (!tab || !web || copying.has(tabId)) return false;
  copying.add(tabId);
  let copied = false;
  try {
    const picture = await web.capturePicture(1);
    copied = !!picture && (await copyImage(picture.data));
  } catch {
    copied = false;
  } finally {
    copying.delete(tabId);
  }
  const windowId = useBrowser.getState().tabs[tabId]?.windowId ?? tab.windowId;
  if (copied) showToast(windowId, "Copied a picture of the page", undefined, { icon: "camera.viewfinder", key: TOAST });
  else showToast(windowId, "Couldn't copy a picture of the page", "The page has to be on screen. Try again.", { icon: "exclamationmark.triangle", key: TOAST });
  return copied;
}
