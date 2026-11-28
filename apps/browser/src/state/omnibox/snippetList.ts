import type { SuggestionResult } from "@ardia/core";
import { isFields } from "../../lib/decode";
import type { JsonSchema } from "../../lib/jsonSchema";

export type Snippet = { name: string; text: string };

export const MAX_SNIPPETS = 50;
export const MAX_SNIPPET_NAME = 40;
export const MAX_SNIPPET_TEXT = 2000;
export const SNIPPET_PREFIX = ";";
const SNIPPET_ROWS = 8;
const SNIPPET_ACTION = "snippet:";
const NAME_PATTERN = `^[^\\n\\r]{1,${MAX_SNIPPET_NAME}}$`;
const TEXT_PATTERN = `^[\\s\\S]{1,${MAX_SNIPPET_TEXT}}$`;
const NAME = new RegExp(NAME_PATTERN);
const TEXT = new RegExp(TEXT_PATTERN);

const isSnippet = (v: unknown): v is Snippet => isFields(v) && typeof v.name === "string" && NAME.test(v.name) && typeof v.text === "string" && TEXT.test(v.text);

export const isSnippetList = (v: unknown): v is Snippet[] => Array.isArray(v) && v.length <= MAX_SNIPPETS && v.every(isSnippet);

export const SNIPPETS_SCHEMA: JsonSchema = {
  type: "array",
  description: `Text you paste often. In the command bar, type ${SNIPPET_PREFIX} and part of a name, then press Return to copy its text.`,
  maxItems: MAX_SNIPPETS,
  items: {
    type: "object",
    properties: { name: { type: "string", pattern: NAME_PATTERN }, text: { type: "string", pattern: TEXT_PATTERN } },
    required: ["name", "text"],
  },
};

export const isSnippetAction = (id: string) => id.startsWith(SNIPPET_ACTION);

export function snippetOfAction(id: string, snippets: readonly Snippet[]): Snippet | null {
  const at = Number(id.slice(SNIPPET_ACTION.length));
  return (isSnippetAction(id) && Number.isInteger(at) && snippets[at]) || null;
}

export function snippetSuggestions(query: string, snippets: readonly Snippet[]): SuggestionResult | null {
  if (!snippets.length || !query.startsWith(SNIPPET_PREFIX)) return null;
  const asked = query.slice(SNIPPET_PREFIX.length).trim().toLowerCase();
  const starts: number[] = [];
  const holds: number[] = [];
  snippets.forEach((snippet, at) => {
    const found = snippet.name.toLowerCase().indexOf(asked);
    if (found === 0) starts.push(at);
    else if (found > 0) holds.push(at);
  });
  const rows = [...starts, ...holds].slice(0, SNIPPET_ROWS);
  if (!rows.length) return null;
  return { items: rows.map((at) => ({ kind: "action" as const, id: `${SNIPPET_ACTION}${at}`, title: snippets[at]!.name, icon: "doc.on.clipboard", hint: "Copy Snippet" })), completion: "" };
}
