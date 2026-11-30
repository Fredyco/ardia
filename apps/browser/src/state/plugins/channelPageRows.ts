import type { controlSnapshot } from "../../platform/control";

export const PAGE_LIMITS = { actions: 60, sessionMs: 10 * 60_000, settleMs: 8000, refs: 300, textChars: 8000, labelChars: 120, typedChars: 4000, taskChars: 300, waitMs: [200, 5000], attachedFiles: 20, chooserWaitMs: 3000 } as const;
export const PAGE_ACTIONS = ["click", "type", "key", "scroll", "navigate", "back", "wait", "upload"] as const;
export const PAGE_KEYS = ["Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Space"] as const;
export const PAGE_REF = /^e[0-9]{1,9}$/;

export type PageShot = Awaited<ReturnType<typeof controlSnapshot>>;
export type PageRow = PageShot["refs"][number];

const TEXT_ROLES = /text|search|combo|editable|spin/i;

export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export const flat = (text: string) => text.replace(/\s+/g, " ").trim();
export const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
export const isActionable = (row: PageRow) => typeof row.fp === "string" || row.redacted === true;
export const takesText = (row: PageRow, ref: string) => row.ref === ref || TEXT_ROLES.test(String(row.role));

export function nearestRows(rows: PageRow[], max: number): PageRow[] {
  if (rows.length <= max) return rows;
  const kept = new Set<number>();
  rows.forEach((row, index) => {
    if (kept.size < max && !row.offscreen) kept.add(index);
  });
  rows.forEach((_, index) => {
    if (kept.size < max) kept.add(index);
  });
  return rows.filter((_, index) => kept.has(index));
}

export function listedRow(row: PageRow) {
  const redacted = row.redacted === true;
  return {
    ref: row.ref,
    role: clip(String(row.role), 40),
    ...(row.name ? { name: clip(flat(row.name), PAGE_LIMITS.labelChars) } : {}),
    ...(!redacted && row.value ? { value: clip(flat(row.value), PAGE_LIMITS.labelChars) } : {}),
    ...(typeof row.checked === "boolean" ? { checked: row.checked } : {}),
    ...(row.disabled ? { disabled: true } : {}),
    ...(row.offscreen ? { offscreen: true } : {}),
    ...(redacted ? { redacted: true } : {}),
  };
}

export function pageText(rows: PageRow[]): string {
  const lines: string[] = [];
  let size = 0;
  for (const row of rows) {
    if (isActionable(row) || !row.name || row.role === "RootWebArea") continue;
    const line = flat(row.name);
    if (!line || line === lines[lines.length - 1]) continue;
    lines.push(line);
    size += line.length + 1;
    if (size >= PAGE_LIMITS.textChars) break;
  }
  return lines.join("\n").slice(0, PAGE_LIMITS.textChars);
}
