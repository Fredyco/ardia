import { changedIds } from "../browser/changes";
import { onLiveChange } from "../tabs/tabLive";
import type { Tab } from "../browser/types";
import type { Settings } from "../settings/settings";
import { useBrowser } from "../browser/store";
import { webviews } from "../tabs/webviewHandles";
import { hidingHost } from "./hiddenElements";

type SiteStyles = Settings["siteStyles"];

export const MAX_STYLED_SITES = 200;
export const MAX_SITE_STYLE_LENGTH = 20_000;

export const siteStyleHost = hidingHost;

export function siteStyleOf(styles: SiteStyles, host: string | null): string | null {
  if (!host || !Object.hasOwn(styles, host)) return null;
  const css = styles[host];
  return typeof css === "string" && css.length <= MAX_SITE_STYLE_LENGTH && css.trim() ? css : null;
}

export function siteStylesWith(styles: SiteStyles, host: string, css: string | null): SiteStyles {
  const next: SiteStyles = { ...styles };
  if (css === null) delete next[host];
  else next[host] = css;
  return next;
}

export function siteStyleProblem(styles: SiteStyles, host: string, css: string): string | null {
  if (css.length > MAX_SITE_STYLE_LENGTH) return `A site's style holds up to ${MAX_SITE_STYLE_LENGTH.toLocaleString("en-US")} characters. This one has ${css.length.toLocaleString("en-US")}.`;
  if (!Object.hasOwn(styles, host) && Object.keys(styles).length >= MAX_STYLED_SITES) return `Up to ${MAX_STYLED_SITES} sites can have a style. Remove one first.`;
  return null;
}

export function siteStyleScript(css: string | null): string {
  return `(() => {
  const KEY = Symbol.for("ard.siteStyle");
  const ID = "ard-site-style";
  const css = ${JSON.stringify(css)};
  const kept = Object.prototype.hasOwnProperty.call(window, KEY) ? window[KEY] : null;
  const element = () => document.querySelector("style#" + ID);
  if (css === null) {
    if (kept && kept.sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== kept.sheet);
    const el = element();
    if (el) el.remove();
    delete window[KEY];
    return;
  }
  try {
    const sheet = kept && kept.sheet instanceof CSSStyleSheet ? kept.sheet : new CSSStyleSheet();
    if (!kept || kept.sheet !== sheet || kept.css !== css) sheet.replaceSync(css);
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    window[KEY] = { sheet, css };
    return;
  } catch (e) {}
  const place = () => {
    let el = element();
    if (!el) {
      const root = document.head || document.documentElement;
      if (!root) return false;
      el = document.createElement("style");
      el.id = ID;
      root.appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
    return true;
  };
  if (!place()) document.addEventListener("DOMContentLoaded", place, { once: true });
})();`;
}

const hasStyles = (styles: SiteStyles) => {
  for (const host in styles) if (Object.hasOwn(styles, host)) return true;
  return false;
};

function applyTo(styles: SiteStyles, tab: Tab) {
  const css = siteStyleOf(styles, siteStyleHost(tab.url));
  if (css !== null) void webviews.get(tab.id)?.executeJavaScript(siteStyleScript(css));
}

function restyleOpenTabs(host: string, css: string | null) {
  const script = siteStyleScript(css);
  for (const tab of Object.values(useBrowser.getState().tabs)) if (siteStyleHost(tab.url) === host) void webviews.get(tab.id)?.executeJavaScript(script);
}

export function saveSiteStyle(url: string, text: string): { ok: true } | { problem: string } {
  const host = siteStyleHost(url);
  if (!host) return { problem: "This page can't be styled." };
  const s = useBrowser.getState();
  const css = text.trim() ? text : null;
  const problem = css === null ? null : siteStyleProblem(s.settings.siteStyles, host, css);
  if (problem) return { problem };
  if (css === null && !Object.hasOwn(s.settings.siteStyles, host)) return { ok: true };
  s.updateSettings({ siteStyles: siteStylesWith(s.settings.siteStyles, host, css) });
  restyleOpenTabs(host, css);
  return { ok: true };
}

export const removeSiteStyle = (url: string) => saveSiteStyle(url, "");

let started = false;

export function startSiteStyles() {
  if (started) return;
  started = true;
  useBrowser.subscribeTo(["tabs"], (s, prev) => {
    if (s.tabs === prev.tabs || !hasStyles(s.settings.siteStyles)) return;
    for (const tabId of changedIds(s.tabs, prev.tabs)) {
      const tab = s.tabs[tabId];
      if (tab && tab.url !== prev.tabs[tabId]?.url) applyTo(s.settings.siteStyles, tab);
    }
  });
  onLiveChange((tabId, live, prev) => {
    if (live.isLoading === prev.isLoading) return;
    const s = useBrowser.getState();
    if (!hasStyles(s.settings.siteStyles)) return;
    const tab = s.tabs[tabId];
    if (tab) applyTo(s.settings.siteStyles, tab);
  });
}
