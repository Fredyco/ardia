import { LiveError, type LiveFolder, type LiveItem } from "./types";

export const MAX_FEED_ITEMS = 20;
export const MAX_FEED_LENGTH = 512 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_LINK_LENGTH = 1000;
const MAX_ELEMENTS_READ = 200;
export const FEED_SYMBOL = "dot.radiowaves.up.forward";
const FEED_ACCEPT = "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1";

export type FeedEntry = { title: string; link: string };

type Element = { attributes: string; body: string };

export function feedAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text || text.length > MAX_LINK_LENGTH || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function feedHost(address: string): string {
  try {
    return new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function character(code: number): string {
  if (!Number.isInteger(code) || code < 0x20 || code > 0x10ffff || (code >= 0x7f && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff)) return " ";
  return String.fromCodePoint(code);
}

const unescaped = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|apos|#[0-9]{1,7}|#x[0-9a-f]{1,6});/gi, (_whole, name: string) => {
    const key = name.toLowerCase();
    if (key.startsWith("#x")) return character(parseInt(key.slice(2), 16));
    if (key.startsWith("#")) return character(parseInt(key.slice(1), 10));
    return NAMED[key] ?? " ";
  });

const CDATA_OPEN = "<![CDATA[";
const CDATA_CLOSE = "]]>";

function textOf(raw: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = raw.indexOf(CDATA_OPEN, at);
    const close = open < 0 ? -1 : raw.indexOf(CDATA_CLOSE, open + CDATA_OPEN.length);
    if (close < 0) break;
    out += unescaped(raw.slice(at, open)) + raw.slice(open + CDATA_OPEN.length, close);
    at = close + CDATA_CLOSE.length;
  }
  return out + unescaped(raw.slice(at));
}

const plainTitle = (raw: string) =>
  textOf(raw)
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);

function webLink(raw: string): string | null {
  const text = textOf(raw).trim();
  if (!text || text.length > MAX_LINK_LENGTH || !/^https?:\/\//i.test(text) || /\s/.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function elements(xml: string, lower: string, tag: string, limit: number): Element[] {
  const out: Element[] = [];
  const opening = `<${tag}`;
  const closing = `</${tag}`;
  let at = 0;
  while (out.length < limit) {
    const open = lower.indexOf(opening, at);
    if (open < 0) break;
    const named = open + opening.length;
    if (!/[\s>/]/.test(lower.charAt(named))) {
      at = named;
      continue;
    }
    const openEnd = lower.indexOf(">", named);
    if (openEnd < 0) break;
    const selfClosed = lower.charAt(openEnd - 1) === "/";
    const attributes = xml.slice(named, selfClosed ? openEnd - 1 : openEnd);
    if (selfClosed) {
      out.push({ attributes, body: "" });
      at = openEnd + 1;
      continue;
    }
    const close = lower.indexOf(closing, openEnd + 1);
    if (close < 0) break;
    out.push({ attributes, body: xml.slice(openEnd + 1, close) });
    at = close + closing.length;
  }
  return out;
}

const inside = (text: string, tag: string, limit: number) => elements(text, text.toLowerCase(), tag, limit);

function attribute(attributes: string, name: string): string | null {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attributes);
  return found ? (found[1] ?? found[2] ?? "") : null;
}

function entryLink(body: string): string | null {
  const links = inside(body, "link", 8);
  const hrefs = links.flatMap((link) => {
    const href = attribute(link.attributes, "href");
    return href === null ? [] : [{ href, rel: (attribute(link.attributes, "rel") ?? "alternate").toLowerCase() }];
  });
  const chosen = hrefs.find((link) => link.rel === "alternate") ?? hrefs[0];
  if (chosen) return webLink(chosen.href);
  for (const link of links) {
    const address = webLink(link.body);
    if (address) return address;
  }
  return null;
}

export function parseFeed(xml: string, limit = MAX_FEED_ITEMS): FeedEntry[] {
  const text = xml.length > MAX_FEED_LENGTH ? xml.slice(0, MAX_FEED_LENGTH) : xml;
  const lower = text.toLowerCase();
  const found = elements(text, lower, "item", MAX_ELEMENTS_READ);
  const blocks = found.length ? found : elements(text, lower, "entry", MAX_ELEMENTS_READ);
  const entries: FeedEntry[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    if (entries.length >= limit) break;
    const link = entryLink(block.body);
    if (!link || seen.has(link)) continue;
    seen.add(link);
    const title = plainTitle(inside(block.body, "title", 1)[0]?.body ?? "");
    entries.push({ title: title || link, link });
  }
  return entries;
}

export const looksLikeFeed = (xml: string) => /<(?:rss|feed|rdf:rdf)[\s>]/i.test(xml.slice(0, 4096));

const FEED_TIMEOUT_MS = 15_000;

async function requestText(url: string, accept: string, maxLength: number): Promise<string> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Accept: accept }, credentials: "omit", signal: abort.signal });
    if (res.status === 429) throw new LiveError("rateLimited", "Rate Limit Exceeded");
    if (!res.ok) throw new LiveError("other", `The server answered ${res.status}`);
    if (res.url && !/^https:/i.test(res.url)) throw new LiveError("other", "The address led somewhere that isn't secure");
    if (Number(res.headers.get("content-length") ?? 0) > maxLength) throw new LiveError("other", "The answer is too large");
    const text = await res.text();
    if (text.length > maxLength) throw new LiveError("other", "The answer is too large");
    return text;
  } catch (error) {
    if (error instanceof LiveError) throw error;
    throw new LiveError("network", "Couldn't connect");
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchFeed(folder: Pick<LiveFolder, "feedUrl">): Promise<LiveItem[]> {
  const address = folder.feedUrl ? feedAddress(folder.feedUrl) : null;
  if (!address) throw new LiveError("other", "The feed needs a secure web address");
  const xml = await requestText(address, FEED_ACCEPT, MAX_FEED_LENGTH);
  const entries = parseFeed(xml);
  if (!entries.length && !looksLikeFeed(xml)) throw new LiveError("other", "That address isn't an RSS or Atom feed");
  const subtitle = feedHost(address);
  return entries.map((entry, at) => ({ id: `rss:${entry.link}`, source: "rss" as const, url: entry.link, title: entry.title, subtitle, icon: null, updatedAt: -at }));
}
