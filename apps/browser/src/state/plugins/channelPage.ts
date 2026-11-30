import { ownValue } from "../../lib/decode";
import { errorText } from "../../lib/errors";
import type { PluginManifest } from "../../lib/pluginManifest";
import { PLATFORM_FEATURES } from "../../lib/platformFeatures";
import { pluginWebUrl } from "../../lib/pluginWebUrl";
import { minimizedUrl } from "../../lib/urlParts";
import { controlCancel, controlClick, controlDevToolsClose, controlDevToolsOpen, controlDevToolsSend, controlSnapshot, controlTabInput, controlWaitSettled, onControlDevTools } from "../../platform/control";
import { confirm, pickFiles } from "../../platform/dialogs";
import { hideKeyedToast, showToast } from "../app/toasts";
import { failure } from "../automation/automationMethods";
import { isEligibleTab } from "../automation/automationWindows";
import type { Body } from "../automation/controlSocket";
import { checkedInput } from "../automation/tabInput";
import { refuseSyncedLinkChange } from "../automation/workspaceSharedGuard";
import { OpError } from "../automation/workspaceTargets";
import { activeTabId } from "../browser/model";
import { useBrowser } from "../browser/store";
import { isInternalTab } from "../pages/urls";
import { goBackAsking } from "../tabs/navigation";
import { shownLiveOf } from "../tabs/tabLive";
import { clip, flat, isActionable, letters, listedRow, nearestRows, PAGE_ACTIONS, PAGE_KEYS, PAGE_LIMITS, PAGE_REF, pageText, takesText, type PageRow, type PageShot } from "./channelPageRows";
import { acceptsRun, onProcessStopped } from "./process";
import { activeManifest, currentPlugins } from "./store";

export { PAGE_ACTIONS, PAGE_KEYS, PAGE_LIMITS };

const ENGINE_ROWS = 1500;
const ENGINE_TEXT_BYTES = 131072;
const SETTLE_LEAD_MS = 150;
const SCROLL_PAUSE_MS = 300;
const SCROLL_SHARE = 0.85;
const NEEDS_PERMISSION = "Operating a page needs the pageControl permission.";
const NO_SESSION = "No page session is open. Call page.begin first.";
const SECRET_FIELD = "That is a password, card or code field. Plugins never click or type there; the user fills it.";
const TAB_GONE = "The page session ended: the tab was closed.";
const TAB_PRIVATE = "The page session ended: the tab moved somewhere plugins never operate.";

type Caller = { name: string; run: number };
type PageAction = (typeof PAGE_ACTIONS)[number];
type Click = Awaited<ReturnType<typeof controlClick>>;
type Outcome = { ok: true; done: string; settled?: boolean; verified?: boolean } | { ok: false; reason: string };
type Session = {
  name: string;
  run: number;
  tabId: string;
  windowId: string;
  title: string;
  task: string;
  owner: string;
  startedAt: number;
  actions: number;
  busy: boolean;
  redactedByRef: Map<string, boolean>;
  snapshotUrl: string | null;
  viewport: [number, number];
  forget(): void;
};

type AttachedFile = { id: string; name: string; path: string };

const sessions = new Map<string, Session>();
const endings = new Map<string, string>();
const asking = new Set<string>();
const attached = new Map<string, { run: number; files: AttachedFile[]; next: number }>();
const picking = new Set<string>();

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const toastKey = (name: string) => `plugin-page:${name}`;
const ownerOf = (c: Caller) => `plugin:${c.name.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 40)}:${c.run}`;

function endSession(name: string, why: string) {
  const session = sessions.get(name);
  if (!session) return;
  sessions.delete(name);
  endings.set(name, why);
  session.forget();
  hideKeyedToast(session.windowId, toastKey(name));
  void controlCancel(session.owner).catch(() => {});
}

function showOperating(session: Session) {
  showToast(session.windowId, `${session.title} is operating this tab`, session.task, {
    key: toastKey(session.name),
    sticky: true,
    icon: "cursorarrow",
    action: { title: "Stop", run: () => endSession(session.name, "The page session ended: you stopped it.") },
  });
}

function tabProblem(tabId: unknown): { gone: boolean; text: string } | null {
  const s = useBrowser.getState();
  const tab = typeof tabId === "string" ? ownValue(s.tabs, tabId) : undefined;
  if (!tab) return { gone: true, text: "That tab is closed." };
  if (!isEligibleTab(s, tab.id)) return { gone: false, text: "Plugins never operate a tab in a private window or a peek." };
  if (isInternalTab(tab) || !/^https?:/i.test(tab.url)) return { gone: false, text: "Plugins operate only web pages, not Ard's own pages. Open a web page in the tab first." };
  return null;
}

function watchSession(name: string, tabId: string): () => void {
  const stopWatchingTab = useBrowser.subscribeTo(["tabs", "windows"], (s) => {
    if (!ownValue(s.tabs, tabId)) endSession(name, TAB_GONE);
    else if (!isEligibleTab(s, tabId)) endSession(name, TAB_PRIVATE);
  });
  const stopWatchingProcess = onProcessStopped((stopped) => {
    if (stopped !== name) return;
    endSession(name, "The page session ended: the plugin stopped.");
    endings.delete(name);
  });
  return () => {
    stopWatchingTab();
    stopWatchingProcess();
  };
}

function liveSession(c: Caller, m: PluginManifest, tabId: unknown): { session: Session } | { body: Body } {
  if (!m.permissions.pageControl) {
    endSession(c.name, NEEDS_PERMISSION);
    return { body: failure("refused", NEEDS_PERMISSION) };
  }
  const session = sessions.get(c.name);
  if (!session || session.run !== c.run) return { body: failure("refused", endings.get(c.name) ?? NO_SESSION) };
  const closed = (why: string) => {
    endSession(c.name, why);
    return { body: failure("refused", why) };
  };
  if (!acceptsRun(c.name, c.run)) return closed("The page session ended: the plugin stopped.");
  if (tabId !== session.tabId) return { body: failure("refused", "The page session covers only the tab you allowed.") };
  if (Date.now() - session.startedAt > PAGE_LIMITS.sessionMs) return closed("The page session ended: 10 minutes have passed since it began.");
  const problem = tabProblem(session.tabId);
  if (problem?.gone) return closed(TAB_GONE);
  if (problem) return { body: failure("refused", problem.text) };
  if (session.busy) return { body: failure("failed", "The last action in this tab is still running.") };
  const windowId = useBrowser.getState().tabs[session.tabId]!.windowId;
  if (windowId !== session.windowId) {
    hideKeyedToast(session.windowId, toastKey(session.name));
    session.windowId = windowId;
  }
  showOperating(session);
  return { session };
}

function stillLive(session: Session) {
  if (sessions.get(session.name) !== session) throw new OpError("refused", endings.get(session.name) ?? NO_SESSION);
  const problem = tabProblem(session.tabId);
  if (problem) throw new OpError("refused", problem.text);
}

export async function beginPage(c: Caller, m: PluginManifest, params: Record<string, unknown>): Promise<Body> {
  if (!m.permissions.pageControl) return failure("refused", NEEDS_PERMISSION);
  if (!PLATFORM_FEATURES.drivesTabsFromEngine) return failure("refused", "Operating a page isn't available on this platform yet.");
  const { tabId } = params;
  const task = typeof params.task === "string" ? clip(flat(params.task), PAGE_LIMITS.taskChars) : "";
  if (typeof tabId !== "string" || !task) return failure("bad_request", "page.begin needs a tabId and a task in words.");
  const open = sessions.get(c.name);
  if (open && open.run === c.run && Date.now() - open.startedAt <= PAGE_LIMITS.sessionMs && !tabProblem(open.tabId)?.gone) return failure("refused", "This plugin already has a page session. End it with page.end first.");
  if (open) endSession(c.name, "The page session ended.");
  if (asking.has(c.name)) return failure("failed", "A request to operate a tab is already waiting for your answer.");
  const problem = tabProblem(tabId);
  if (problem) return failure("refused", problem.text);
  const windowId = useBrowser.getState().tabs[tabId]!.windowId;
  if (activeTabId(useBrowser.getState(), windowId) !== tabId) return failure("refused", "The tab must be the one shown in its window.");
  asking.add(c.name);
  try {
    const answer = await confirm({
      title: `Let ${m.title} operate this tab?`,
      message: `${task}\n\nIt can click, type, press keys, open addresses and upload files you attached in this tab, at most ${PAGE_LIMITS.actions} actions within 10 minutes. It can't use password, card or code fields, and Stop ends it at any time.`,
      confirmTitle: "Allow",
      cancelTitle: "Don't Allow",
      windowId,
      sheetOnly: true,
    });
    if (answer.unavailable === true) return failure("no_window", "No visible window to ask in.");
    if (answer.confirmed !== true) return { result: { allowed: false } };
  } finally {
    asking.delete(c.name);
  }
  if (!acceptsRun(c.name, c.run) || !activeManifest(currentPlugins(), c.name)?.permissions.pageControl) return failure("refused", "The plugin stopped while you were asked.");
  if (sessions.has(c.name)) return failure("refused", "This plugin already has a page session. End it with page.end first.");
  const after = tabProblem(tabId);
  if (after) return failure("refused", after.text);
  const session: Session = {
    name: c.name,
    run: c.run,
    tabId,
    windowId: useBrowser.getState().tabs[tabId]!.windowId,
    title: m.title,
    task,
    owner: ownerOf(c),
    startedAt: Date.now(),
    actions: 0,
    busy: false,
    redactedByRef: new Map(),
    snapshotUrl: null,
    viewport: [0, 0],
    forget: watchSession(c.name, tabId),
  };
  endings.delete(c.name);
  sessions.set(c.name, session);
  showOperating(session);
  return { result: { allowed: true, tabId, maxActions: PAGE_LIMITS.actions, expiresInMs: PAGE_LIMITS.sessionMs } };
}

export function endPage(c: Caller): Body {
  const session = sessions.get(c.name);
  if (session && session.run === c.run) endSession(c.name, NO_SESSION);
  return { result: { ok: true } };
}

const listedFiles = (files: AttachedFile[]) => files.map(({ id, name }) => ({ id, name }));

function attachedOf(c: Caller): AttachedFile[] {
  const held = attached.get(c.name);
  return held && held.run === c.run ? held.files : [];
}

function filePathOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "file:" ? decodeURIComponent(parsed.pathname) : null;
  } catch {
    return null;
  }
}

export async function attachFiles(c: Caller, m: PluginManifest): Promise<Body> {
  if (!m.permissions.pageControl) return failure("refused", NEEDS_PERMISSION);
  if (picking.has(c.name)) return failure("failed", "A file picker is already open.");
  picking.add(c.name);
  let urls: string[];
  try {
    urls = await pickFiles();
  } catch (error) {
    return failure("failed", clip(errorText(error), 300));
  } finally {
    picking.delete(c.name);
  }
  if (!acceptsRun(c.name, c.run)) return failure("refused", "The plugin stopped while you were choosing files.");
  const held = attached.get(c.name);
  const current = held && held.run === c.run ? held : { run: c.run, files: [], next: 1 };
  for (const url of Array.isArray(urls) ? urls : []) {
    const path = typeof url === "string" ? filePathOf(url) : null;
    if (!path || current.files.some((f) => f.path === path)) continue;
    if (current.files.length >= PAGE_LIMITS.attachedFiles) break;
    current.files.push({ id: `f${current.next++}`, name: clip(path.split("/").pop() || path, PAGE_LIMITS.labelChars), path });
  }
  attached.set(c.name, current);
  return { result: { files: listedFiles(current.files) } };
}

export function detachFiles(c: Caller): Body {
  attached.delete(c.name);
  return { result: { files: [] } };
}

const tabUrl = (session: Session) => useBrowser.getState().tabs[session.tabId]?.url ?? null;

export async function snapshotPage(c: Caller, m: PluginManifest, params: Record<string, unknown>): Promise<Body> {
  const found = liveSession(c, m, params.tabId);
  if ("body" in found) return found.body;
  const { session } = found;
  let shot: PageShot;
  const urlBefore = tabUrl(session);
  session.busy = true;
  try {
    shot = await controlSnapshot(session.tabId, { owner: session.owner, maxRefs: ENGINE_ROWS, maxTextBytes: ENGINE_TEXT_BYTES });
    stillLive(session);
  } catch (error) {
    return failure(error instanceof OpError ? error.code : "failed", clip(errorText(error), 300));
  } finally {
    session.busy = false;
  }
  if (tabUrl(session) !== urlBefore) return failure("failed", "The page changed while it was read. Take the snapshot again.");
  const rows = Array.isArray(shot.refs) ? shot.refs.filter((row) => typeof row.ref === "string" && PAGE_REF.test(row.ref)) : [];
  const actionable = rows.filter(isActionable);
  session.redactedByRef = new Map(actionable.map((row) => [row.ref, row.redacted === true]));
  session.snapshotUrl = urlBefore;
  if (Array.isArray(shot.viewport)) session.viewport = [Number(shot.viewport[0]) || 0, Number(shot.viewport[1]) || 0];
  const tab = useBrowser.getState().tabs[session.tabId]!;
  const listed = nearestRows(actionable, PAGE_LIMITS.refs);
  return {
    result: {
      tabId: session.tabId,
      url: m.permissions.fullUrls ? tab.url : minimizedUrl(tab.url),
      title: clip(tab.customTitle || tab.title || "", 200),
      refs: listed.map(listedRow),
      text: pageText(rows),
      truncated: shot.truncated === true || listed.length < actionable.length,
    },
  };
}

async function settle(session: Session): Promise<boolean> {
  await pause(SETTLE_LEAD_MS);
  if (sessions.get(session.name) !== session) return false;
  return controlWaitSettled(session.tabId, { owner: session.owner, timeoutMs: PAGE_LIMITS.settleMs }).then(
    (waited) => waited.settled === true,
    () => false,
  );
}

async function sendInput(session: Session, fields: Record<string, unknown>) {
  if (!PLATFORM_FEATURES.nativeTabTools) throw new OpError("refused", "Typing, keys and scrolling in a page aren't available on this platform yet.");
  const checked = checkedInput(fields);
  stillLive(session);
  const primed = await controlTabInput({ tabId: session.tabId, ...checked, prime: true });
  stillLive(session);
  const reply = primed.ok && "painted" in primed && primed.painted === true ? await controlTabInput({ tabId: session.tabId, ...checked, ...(primed.token === undefined ? {} : { token: primed.token }) }) : primed;
  if (!reply.ok) throw new Error(typeof reply.reason === "string" ? reply.reason : "Ard couldn't send that input.");
  if ("painted" in reply) throw new Error("The page didn't draw a frame in time, so it can't take input yet.");
}

const pressKey = (session: Session, key: string, modifiers: string[] = []) => sendInput(session, { action: "key", ...(key === "Space" ? { key: " ", code: "Space" } : { key }), ...(modifiers.length ? { modifiers } : {}) });

function knownRef(session: Session, given: unknown): string {
  if (typeof given !== "string" || !PAGE_REF.test(given)) throw new OpError("bad_request", "ref is an element's ref from page.snapshot, like e12.");
  if (session.snapshotUrl === null || session.snapshotUrl !== tabUrl(session)) throw new OpError("refused", "The page changed since the last page.snapshot. Take a new snapshot and use a ref from it.");
  const redacted = session.redactedByRef.get(given);
  if (redacted === undefined) throw new OpError("refused", `${given} isn't in the latest page.snapshot. Take a snapshot and use a ref from it.`);
  if (redacted) throw new OpError("refused", SECRET_FIELD);
  return given;
}

function unclicked(click: Click): Outcome {
  const named = (hit: { ref: string; role: string; name: string }) => `${hit.role} ${JSON.stringify(clip(hit.name, 60))} (${hit.ref})`;
  if (click.blocked) return { ok: false, reason: `Something covers that element${click.blocker ? `: ${named(click.blocker)}` : ""}${click.dismiss ? `. ${named(click.dismiss)} may close it` : ""}.` };
  return { ok: false, reason: click.reason === "moved" ? "The page moved under the pointer, so nothing was clicked. Take a new snapshot." : "Ard couldn't confirm what a click there reaches, so nothing was clicked." };
}

async function focusedRow(session: Session, ref?: string): Promise<PageRow | null> {
  const shot = await controlSnapshot(session.tabId, { owner: session.owner, maxRefs: 2000, interactiveOnly: true, occlusion: false });
  stillLive(session);
  const wanted = ref ?? shot.focused;
  return (wanted && shot.refs.find((row) => row.ref === wanted)) || null;
}

async function typeInto(session: Session, ref: string, text: string, enter: boolean): Promise<Outcome> {
  stillLive(session);
  const click = await controlClick(session.tabId, { owner: session.owner, ref, clickCount: 3 });
  if (!click.clicked) return unclicked(click);
  const focused = await focusedRow(session);
  if (focused?.redacted === true) throw new OpError("refused", SECRET_FIELD);
  if (!focused || !takesText(focused, ref)) return { ok: false, reason: "That element didn't take the keyboard focus as a text field, so nothing was typed." };
  if (focused.disabled) return { ok: false, reason: "That field is disabled." };
  await pressKey(session, "ArrowUp", ["meta"]);
  await pressKey(session, "ArrowDown", ["shift", "meta"]);
  const selected = await focusedRow(session);
  if (selected?.redacted === true) throw new OpError("refused", SECRET_FIELD);
  if (selected?.ref !== focused.ref) return { ok: false, reason: "The keyboard focus left that field before typing, so nothing was typed." };
  await (text ? sendInput(session, { action: "text", text }) : pressKey(session, "Backspace"));
  const after = await focusedRow(session, focused.ref);
  if (after?.redacted === true) throw new OpError("refused", SECRET_FIELD);
  const held = after?.value;
  if (typeof held === "string" && letters(held) !== letters(text)) return { ok: false, reason: `The field holds ${JSON.stringify(clip(flat(held), PAGE_LIMITS.labelChars))} after typing, so the text didn't replace what was there.` };
  const verified = typeof held === "string" || (!!after?.name && !!text && letters(after.name) === letters(text));
  if (!enter) return { ok: true, done: "typed", verified };
  await pressKey(session, "Enter");
  return { ok: true, done: "typed and pressed Enter", verified, settled: await settle(session) };
}

function chosenFiles(session: Session, given: unknown): AttachedFile[] {
  const held = attached.get(session.name);
  const files = held && held.run === session.run ? held.files : [];
  if (!Array.isArray(given) || !given.length || given.length > PAGE_LIMITS.attachedFiles || !given.every((id) => typeof id === "string")) throw new OpError("bad_request", "upload needs files: the ids of files the user attached, like [\"f1\"].");
  return [...new Set(given as string[])].map((id) => {
    const file = files.find((f) => f.id === id);
    if (!file) throw new OpError("refused", `${clip(id, 20)} isn't a file the user attached. Only attached files can be uploaded; ask the user to attach it.`);
    return file;
  });
}

async function uploadInto(session: Session, ref: string, files: AttachedFile[]): Promise<Outcome> {
  stillLive(session);
  const opened = await controlDevToolsOpen(session.tabId, session.owner, "full");
  const send = (method: string, params?: Record<string, unknown>) => controlDevToolsSend({ session: opened.session, owner: session.owner, method, ...(params ? { params } : {}) });
  const chooser: { node?: number; multiple?: boolean } = {};
  let chooserOpened = () => {};
  const opening = new Promise<void>((resolve) => (chooserOpened = resolve));
  const listening = onControlDevTools((event) => {
    if (event.session !== opened.session || event.method !== "Page.fileChooserOpened") return;
    const node = event.params?.backendNodeId;
    if (typeof node === "number") Object.assign(chooser, { node, multiple: event.params?.mode === "selectMultiple" });
    chooserOpened();
  });
  try {
    await send("Page.enable");
    await send("Page.setInterceptFileChooserDialog", { enabled: true });
    stillLive(session);
    const click = await controlClick(session.tabId, { owner: session.owner, ref });
    if (!click.clicked) return unclicked(click);
    await Promise.race([opening, pause(PAGE_LIMITS.chooserWaitMs)]);
    stillLive(session);
    if (chooser.node === undefined) return { ok: false, reason: "That click didn't open a file picker, so nothing was uploaded. Use the page's upload button or its choose-file field." };
    const sent = chooser.multiple ? files : files.slice(0, 1);
    await send("DOM.setFileInputFiles", { files: sent.map((f) => f.path), backendNodeId: chooser.node });
    const names = sent.map((f) => f.name).join(", ");
    const left = sent.length < files.length ? `; the field takes one file, so the others were left out` : "";
    return { ok: true, done: `uploaded ${names}${left}`, settled: await settle(session) };
  } finally {
    listening.remove();
    void send("Page.setInterceptFileChooserDialog", { enabled: false })
      .catch(() => undefined)
      .finally(() => void controlDevToolsClose(opened.session, session.owner).catch(() => undefined));
  }
}

async function perform(session: Session, action: PageAction, params: Record<string, unknown>): Promise<Outcome> {
  switch (action) {
    case "click": {
      const ref = knownRef(session, params.ref);
      stillLive(session);
      const click = await controlClick(session.tabId, { owner: session.owner, ref });
      return click.clicked ? { ok: true, done: "clicked", settled: await settle(session) } : unclicked(click);
    }
    case "type": {
      const ref = knownRef(session, params.ref);
      const { text } = params;
      if (typeof text !== "string") throw new OpError("bad_request", "type needs text.");
      if (text.length > PAGE_LIMITS.typedChars) throw new OpError("refused", `type takes at most ${PAGE_LIMITS.typedChars} characters.`);
      return typeInto(session, ref, text, params.enter === true);
    }
    case "key": {
      const { key } = params;
      if (typeof key !== "string" || !(PAGE_KEYS as readonly string[]).includes(key)) throw new OpError("refused", `key is one of ${PAGE_KEYS.join(", ")}.`);
      await pressKey(session, key);
      return { ok: true, done: `pressed ${key}`, settled: await settle(session) };
    }
    case "scroll": {
      const [width, height] = session.viewport;
      if (width < 2 || height < 2) throw new OpError("refused", "Take a page.snapshot before scrolling.");
      await sendInput(session, { action: "wheel", x: Math.floor(width / 2), y: Math.floor(height / 2), deltaY: (params.dir === "up" ? -1 : 1) * Math.round(height * SCROLL_SHARE) });
      await pause(SCROLL_PAUSE_MS);
      return { ok: true, done: `scrolled ${params.dir === "up" ? "up" : "down"}` };
    }
    case "navigate": {
      const checked = pluginWebUrl(params.url);
      if ("problem" in checked) throw new OpError("refused", `url ${checked.problem}: a plugin opens only http and https addresses without a user name or password.`);
      refuseSyncedLinkChange(session.tabId, "loading another page");
      stillLive(session);
      useBrowser.getState().navigate(session.tabId, checked.url, { userInitiated: false });
      return { ok: true, done: "opened", settled: await settle(session) };
    }
    case "back": {
      refuseSyncedLinkChange(session.tabId, "going back");
      stillLive(session);
      if (!shownLiveOf(useBrowser.getState(), session.tabId).canGoBack) return { ok: false, reason: "There is no page to go back to." };
      const went = await goBackAsking(session.tabId, () => sessions.get(session.name) === session);
      return went ? { ok: true, done: "went back", settled: await settle(session) } : { ok: false, reason: "The tab stayed on its page." };
    }
    case "upload": {
      const ref = knownRef(session, params.ref);
      return uploadInto(session, ref, chosenFiles(session, params.files));
    }
    case "wait": {
      const [least, most] = PAGE_LIMITS.waitMs;
      await pause(Math.min(most, Math.max(least, typeof params.ms === "number" && Number.isFinite(params.ms) ? params.ms : 1000)));
      return { ok: true, done: "waited" };
    }
  }
}

export async function actOnPage(c: Caller, m: PluginManifest, params: Record<string, unknown>): Promise<Body> {
  const found = liveSession(c, m, params.tabId);
  if ("body" in found) return found.body;
  const { session } = found;
  const { action } = params;
  if (typeof action !== "string" || !(PAGE_ACTIONS as readonly string[]).includes(action)) return failure("bad_request", `action is one of ${PAGE_ACTIONS.join(", ")}.`);
  if (session.actions >= PAGE_LIMITS.actions) {
    const why = `The page session ended: it reached ${PAGE_LIMITS.actions} actions.`;
    endSession(c.name, why);
    return failure("refused", why);
  }
  session.actions++;
  session.busy = true;
  try {
    const outcome = await perform(session, action as PageAction, params);
    return { result: { ...outcome, actionsLeft: PAGE_LIMITS.actions - session.actions } };
  } catch (error) {
    if (error instanceof OpError) return failure(error.code, error.message);
    return { result: { ok: false, reason: clip(errorText(error), 300), actionsLeft: PAGE_LIMITS.actions - session.actions } };
  } finally {
    session.busy = false;
  }
}
