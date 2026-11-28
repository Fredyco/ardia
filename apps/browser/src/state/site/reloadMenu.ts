import { confirm } from "../../platform/dialogs";
import { showMenu, type MenuItem } from "../../platform/menus";
import { webviews } from "../../platform/webviews";
import { clearSiteDataEverywhere } from "../engines/siteData";
import { getContentBlocker, isContentBlockerAllowed, setContentBlockerAllowed } from "../../platform/contentBlocker";
import { menuSections } from "../app/menuSections";
import { menuShortcut } from "../commands/commandShortcuts";
import { currentTab } from "../browser/current";
import { engineProfile } from "../browser/model";
import type { Tab } from "../browser/types";
import { useBrowser } from "../browser/store";
import { openSettings } from "../settings/settingsWindows";
import { showToast } from "../app/toasts";
import { withLivePage } from "../tabs/livePage";

export function siteOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

export async function setSiteBlocking(tab: Pick<Tab, "id" | "windowId">, host: string, on: boolean): Promise<boolean> {
  const failed = await setContentBlockerAllowed(host, !on).then(
    () => false,
    () => true,
  );
  const allowed = await isContentBlockerAllowed(host);
  if (failed) showToast(tab.windowId, "Couldn't Change the Ad Blocker", `Blocking on ${host} is as it was. Try again.`, { icon: "exclamationmark.triangle" });
  else void webviews.get(tab.id)?.reload();
  return allowed;
}

const RELOADS_BEFORE_OFFER = 3;
const RELOAD_WINDOW_MS = 20_000;
const RELOADS_KEPT = 64;
const NOT_WORKING_TOAST = "pageNotWorking";
const recentReloads = new Map<string, { host: string; at: number[] }>();
const offeredHosts = new Set<string>();

export function noteUserReload(tabId: string, now = Date.now()) {
  const tab = currentTab(tabId);
  const origin = tab ? siteOrigin(tab.url) : null;
  if (!tab || !origin) return void recentReloads.delete(tabId);
  const host = new URL(origin).hostname;
  if (offeredHosts.has(host)) return;
  const before = recentReloads.get(tabId);
  const at = [...(before?.host === host ? before.at : []), now].filter((time) => now - time <= RELOAD_WINDOW_MS);
  if (at.length < RELOADS_BEFORE_OFFER) {
    if (recentReloads.size >= RELOADS_KEPT) recentReloads.clear();
    return void recentReloads.set(tabId, { host, at });
  }
  recentReloads.delete(tabId);
  void offerToAllowAds(tab, host);
}

async function offerToAllowAds(tab: Pick<Tab, "id" | "windowId">, host: string) {
  const [state, allowed] = await Promise.all([getContentBlocker().catch(() => null), isContentBlockerAllowed(host).catch(() => true)]);
  if (!state?.enabled || allowed || offeredHosts.has(host)) return;
  offeredHosts.add(host);
  showToast(tab.windowId, "Page not working?", "Ads and trackers are blocked here.", {
    icon: "shield.lefthalf.filled",
    key: NOT_WORKING_TOAST,
    action: { title: "Allow on This Site", run: () => void setSiteBlocking(tab, host, false) },
  });
}

export async function clearSiteDataAfterConfirm(tab: Pick<Tab, "id" | "windowId" | "profileId">, origin: string): Promise<number | null> {
  const host = new URL(origin).hostname;
  const { confirmed } = await confirm({
    title: `Clear cookies and site data for ${host}?`,
    message: "You'll be signed out of this site, and its offline data will be deleted.",
    confirmTitle: "Clear",
    destructive: true,
    windowId: tab.windowId,
  });
  if (!confirmed) return null;
  const profile = engineProfile(useBrowser.getState(), tab.profileId);
  const result = await clearSiteDataEverywhere(profile, origin).catch(() => null);
  const now = currentTab(tab.id);
  if (now && now.profileId === tab.profileId && siteOrigin(now.url) === origin) void webviews.get(tab.id)?.reload();
  return result && typeof result.cookies === "number" ? result.cookies : 0;
}

type ReloadMenuState = { blocker: "on" | "off" | "offInSettings" | "unavailable" };

export function reloadMenuItems({ blocker }: ReloadMenuState): MenuItem[] {
  return menuSections(
    [
      { id: "reload", title: "Reload", symbol: "arrow.clockwise", ...menuShortcut("reload") },
      { id: "forceReload", title: "Hard Reload", symbol: "arrow.triangle.2.circlepath", ...menuShortcut("forceReload") },
    ],
    [{ id: "blocking", title: "Block Ads & Trackers", symbol: "hand.raised", checked: blocker === "on", enabled: blocker !== "unavailable" }],
    [{ id: "clearData", title: "Clear Cookies and Site Data…", symbol: "trash" }],
  );
}

export async function showReloadMenu(tabId: string) {
  const tab = currentTab(tabId);
  const origin = tab ? siteOrigin(tab.url) : null;
  if (!tab || !origin) return;
  const host = new URL(origin).hostname;
  const [state, allowed] = await Promise.all([getContentBlocker().catch(() => null), isContentBlockerAllowed(host).catch(() => false)]);
  const blocker: ReloadMenuState["blocker"] = !state ? "unavailable" : !state.enabled ? "offInSettings" : allowed ? "off" : "on";
  const choice = await showMenu(reloadMenuItems({ blocker }));
  if (choice === "blocking") {
    if (blocker === "offInSettings") return openSettings("general");
    return void setSiteBlocking(tab, host, blocker === "off");
  }
  if (choice === "reload" || choice === "forceReload") noteUserReload(tabId);
  if (choice === "reload") return void withLivePage(tabId, (page) => page.reload());
  if (choice === "forceReload") return void withLivePage(tabId, (page) => page.forceReload());
  if (choice === "clearData") return void clearSiteDataAfterConfirm(tab, origin);
}
