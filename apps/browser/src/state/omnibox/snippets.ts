import { copyText } from "../../platform/clipboard";
import { showToast } from "../app/toasts";
import { useBrowser } from "../browser/store";
import { snippetOfAction, snippetSuggestions } from "./snippetList";

export { isSnippetAction } from "./snippetList";

export const currentSnippetSuggestions = (query: string) => snippetSuggestions(query, useBrowser.getState().settings.snippets);

export function runSnippet(id: string, windowId: string) {
  const snippet = snippetOfAction(id, useBrowser.getState().settings.snippets);
  if (!snippet) return;
  copyText(snippet.text);
  showToast(windowId, `Copied snippet ${snippet.name}`, undefined, { icon: "doc.on.clipboard", key: "snippet" });
}
