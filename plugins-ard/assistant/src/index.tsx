import { ardia, definePlugin, Action, Box, Button, EmptyState, Form, Markdown, Text, WebView, useEffect, useState, type ViewProps } from "@ardia/plugin-sdk";
import { agentState, answerConfirm, attachFiles, clearAgent, clearHistory, removeFiles, runAgent, stopAgent, watchAgent, type AgentLine, type AgentState, type Finished } from "./agent";
import { ask, type Page, type Picture, type Turn } from "./model";

type Shown = Turn & { failed?: boolean; about?: string };
type Mode = "chat" | "agent";
type Chat = { turns: Shown[]; busy: boolean; round: number; usePage: boolean; mode: Mode };

// One conversation for the app, kept here so that hiding the panel or opening it in another window keeps it.
let chat: Chat = { turns: [], busy: false, round: 0, usePage: true, mode: "chat" };
const watchers = new Set<() => void>();
const change = (next: Partial<Chat>) => {
  chat = { ...chat, ...next };
  for (const watcher of watchers) watcher();
};

function useChat(): Chat {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watcher = () => redraw((n) => n + 1);
    watchers.add(watcher);
    return () => void watchers.delete(watcher);
  }, []);
  return chat;
}

async function readPage(): Promise<Page> {
  const page = await ardia.tabs.activePage().catch(() => null);
  if (!page || !page.text) return null;
  return { title: page.title ?? "", url: page.url ?? "", text: page.text, selection: page.selection ?? "" };
}

async function send(question: string, withPage: boolean, images: Picture[] = []) {
  const text = question.trim();
  if ((!text && !images.length) || chat.busy) return;
  // The page is read first, while this press still counts as the user's own action on that tab.
  const page = withPage ? await readPage() : null;
  const asked: Shown = { role: "user", content: text, ...(images.length ? { images } : {}), about: page ? page.title || page.url : undefined };
  change({ turns: [...chat.turns, asked], busy: true, round: chat.round + 1 });
  try {
    const answer = await ask(chat.turns.filter((t) => !t.failed), page);
    change({ turns: [...chat.turns, { role: "assistant", content: answer }], busy: false });
  } catch (error) {
    change({ turns: [...chat.turns, { role: "assistant", content: error instanceof Error ? error.message : String(error), failed: true }], busy: false });
  }
}

const newChat = () => change({ turns: [], busy: false, round: chat.round + 1 });

function Answer({ text }: { text: string }) {
  return (
    <Box gap="xs">
      <Markdown markdown={text} />
      <Box direction="row">
        <Action.CopyToClipboard title="Copy" content={text} onCopy={() => void ardia.ui.toast("Copied as Markdown", undefined, { icon: "doc.on.doc" })} />
      </Box>
    </Box>
  );
}

const imagesLabel = (count: number) => (count === 1 ? "1 image" : `${count} images`);

function Bubble({ turn }: { turn: Shown }) {
  if (turn.role === "user") {
    return (
      <Box align="end" gap="xs">
        <Box background="subtle" radius="m" paddingX="m" paddingY="s">
          {turn.content ? <Text selectable>{turn.content}</Text> : null}
          {turn.images?.length ? <Text size="caption" tone="secondary">{imagesLabel(turn.images.length)}</Text> : null}
        </Box>
        {turn.about ? <Text size="caption" tone="tertiary" lines={1}>{`with: ${turn.about}`}</Text> : null}
      </Box>
    );
  }
  if (turn.failed) return <Text tone="destructive" selectable>{turn.content}</Text>;
  return <Answer text={turn.content} />;
}

function useAgent(): AgentState {
  const [, redraw] = useState(0);
  useEffect(() => watchAgent(() => redraw((n) => n + 1)), []);
  return agentState();
}

function AgentRow({ line, waiting }: { line: AgentLine; waiting: boolean }) {
  switch (line.kind) {
    case "task":
      return (
        <Box align="end">
          <Box background="subtle" radius="m" paddingX="m" paddingY="s">
            <Text selectable>{line.text}</Text>
            {line.images ? <Text size="caption" tone="secondary">{imagesLabel(line.images)}</Text> : null}
          </Box>
        </Box>
      );
    case "step":
      return (
        <Box gap="xs">
          <Text size="small" weight="medium" lines={2}>{line.text}</Text>
          {line.note ? <Text size="caption" tone="tertiary" lines={2}>{line.note}</Text> : null}
          {line.outcome ? <Text size="caption" tone="warning" lines={3}>{line.outcome}</Text> : null}
        </Box>
      );
    case "confirm":
      return (
        <Box background="raised" radius="m" padding="m" gap="s">
          <Text weight="medium">{line.question}</Text>
          {line.answer ? (
            <Text size="small" tone="tertiary">{line.answer === "allowed" ? "Allowed" : "Skipped"}</Text>
          ) : waiting ? (
            <Box direction="row" gap="s">
              <Button title="Allow" variant="primary" onPress={() => answerConfirm(true)} />
              <Button title="Skip" variant="secondary" onPress={() => answerConfirm(false)} />
            </Box>
          ) : null}
        </Box>
      );
    case "answer":
      return <Answer text={line.text} />;
    case "question":
      return (
        <Box gap="xs">
          <Markdown markdown={line.text} />
          <Text size="caption" tone="tertiary">Answer below to continue, or start another task.</Text>
        </Box>
      );
    case "error":
      return <Text tone="destructive" selectable>{line.text}</Text>;
  }
}

function ModeSwitch({ mode, disabled }: { mode: Mode; disabled: boolean }) {
  return (
    <Box direction="row" gap="xs" paddingX="s">
      <Button title="Chat" icon="bubble.left" variant={mode === "chat" ? "primary" : "plain"} disabled={disabled} onPress={() => change({ mode: "chat" })} />
      <Button title="Agent" icon="cursorarrow" variant={mode === "agent" ? "primary" : "plain"} disabled={disabled} onPress={() => change({ mode: "agent" })} />
    </Box>
  );
}

let draft = "";
let pictures: { id: string; picture: Picture }[] = [];
const arriving = new Map<string, string[]>();
const MAX_PICTURES = 4;
const MAX_PICTURE_PARTS = 40;

function draftOf(message: unknown): { draft?: string; submit?: string } {
  if (!message || typeof message !== "object") return {};
  const m = message as Record<string, unknown>;
  return { ...(typeof m.draft === "string" ? { draft: m.draft } : {}), ...(typeof m.submit === "string" ? { submit: m.submit } : {}) };
}

function takePicturePart(message: unknown) {
  if (!message || typeof message !== "object") return;
  const m = message as Record<string, unknown>;
  if (typeof m.removeImage === "string") {
    const gone = m.removeImage;
    pictures = pictures.filter((p) => p.id !== gone);
    arriving.delete(gone);
    return;
  }
  const part = m.image as Record<string, unknown> | undefined;
  if (!part || typeof part !== "object") return;
  const { id, index, count, mediaType, data } = part;
  if (typeof id !== "string" || typeof index !== "number" || typeof count !== "number" || typeof data !== "string") return;
  if (!/^image\/(jpeg|png|gif|webp)$/.test(String(mediaType)) || count < 1 || count > MAX_PICTURE_PARTS || index < 0 || index >= count) return;
  if (pictures.length >= MAX_PICTURES || pictures.some((p) => p.id === id)) return;
  const parts = arriving.get(id) ?? new Array<string>(count).fill("");
  if (parts.length !== count) return;
  parts[index] = data;
  arriving.set(id, parts);
  if (parts.every((p) => p)) {
    arriving.delete(id);
    pictures = [...pictures, { id, picture: { mediaType: String(mediaType), data: parts.join("") } }];
  }
}

const takePictures = (): Picture[] => {
  const taken = pictures.map((p) => p.picture);
  pictures = [];
  arriving.clear();
  return taken;
};

function InputBox({ round, placeholder, onSubmit }: { round: number; placeholder: string; onSubmit: (text: string, images: Picture[]) => void }) {
  useEffect(() => void takePictures(), [round, placeholder]);
  return (
    <Box paddingX="s">
      <WebView
        key={`input-${round}`}
        src={placeholder.startsWith("Ask") ? "page/chat.html" : placeholder.startsWith("Your") ? "page/answer.html" : "page/task.html"}
        height={96}
        onMessage={(message) => {
          takePicturePart(message);
          const got = draftOf(message);
          if (got.draft !== undefined) draft = got.draft;
          if (got.submit !== undefined) {
            draft = "";
            onSubmit(got.submit, takePictures());
          }
        }}
      />
    </Box>
  );
}

const takeDraft = () => {
  const text = draft.trim();
  draft = "";
  return text;
};

let showHistory = false;

function startTask(task: string, windowId: string | undefined, images: Picture[]) {
  if ((!task.trim() && !images.length) || agentState().running) return;
  showHistory = false;
  change({ round: chat.round + 1 });
  void runAgent(task, windowId, images);
}

let ratedLines: AgentLine[] | null = null;
let rating = false;

function resultText(lines: AgentLine[]): string {
  const task = lines.filter((l) => l.kind === "task").map((l) => l.text).join(" / ");
  const last = [...lines].reverse().find((l) => l.kind === "answer" || l.kind === "question" || l.kind === "error");
  const result = last && "text" in last ? last.text : "";
  return `Tugas: ${task.slice(0, 1200)}\nHasil: ${result.slice(0, 1500)}`;
}

let asking: AgentLine[] | null = null;

async function sendReason(lines: AgentLine[], raw: string) {
  const reason = raw.trim();
  if (!reason || rating) return;
  rating = true;
  change({});
  try {
    await ardia.tools.call("ard-updates", "add-wish", { text: `Agent Ard (⌘E) hasilnya kurang oke.\n${resultText(lines)}\nAlasan: ${reason.slice(0, 2000)}` });
    ratedLines = lines;
    asking = null;
    void ardia.ui.toast("Sent to Update Ard", undefined, { icon: "wand.and.stars" });
  } catch (error) {
    void ardia.ui.toast("Couldn't send to Update Ard", error instanceof Error ? error.message : String(error), { tone: "destructive" });
  } finally {
    rating = false;
    change({});
  }
}

let reasonDraft = "";

function Rating({ lines }: { lines: AgentLine[] }) {
  if (ratedLines === lines) return <Text size="caption" tone="tertiary">Thanks for rating this result.</Text>;
  if (asking === lines) {
    return (
      <Box gap="s">
        <Text size="small" tone="secondary">Why wasn't it OK? It goes to the Update Ard list with the task and its result.</Text>
        <WebView
          src="page/reason.html"
          height={96}
          onMessage={(message) => {
            const m = (message && typeof message === "object" ? message : {}) as { draft?: unknown; submit?: unknown };
            if (typeof m.draft === "string") reasonDraft = m.draft;
            if (typeof m.submit === "string") void sendReason(lines, m.submit);
          }}
        />
        <Box direction="row" gap="s">
          <Button title="Send to Update Ard" icon="wand.and.stars" variant="secondary" disabled={rating} loading={rating} onPress={() => void sendReason(lines, reasonDraft)} />
          <Button title="Cancel" variant="plain" disabled={rating} onPress={() => { asking = null; reasonDraft = ""; change({}); }} />
        </Box>
      </Box>
    );
  }
  return (
    <Box direction="row" align="center" gap="s" wrap>
      <Text size="small" tone="secondary">Was this result OK?</Text>
      <Button title="OK" icon="hand.thumbsup" variant="secondary" onPress={() => { ratedLines = lines; change({}); }} />
      <Button title="Not OK" icon="hand.thumbsdown" variant="secondary" onPress={() => { asking = lines; reasonDraft = ""; change({}); }} />
    </Box>
  );
}

const whenText = (at: number) => new Date(at).toLocaleString();

function History({ history }: { history: Finished[] }) {
  return (
    <Box background="raised" radius="m" padding="m" gap="m">
      {history.length === 0 ? <Text size="small" tone="tertiary">Finished tasks show up here.</Text> : null}
      {[...history].reverse().map((h) => (
        <Box key={`${h.at}`} gap="xs">
          <Text size="small" weight="medium" lines={3} selectable>{h.task}</Text>
          <Answer text={h.result} />
          <Text size="caption" tone="tertiary">{whenText(h.at)}</Text>
        </Box>
      ))}
      {history.length ? <Button title="Clear history" icon="trash" variant="plain" onPress={clearHistory} /> : null}
    </Box>
  );
}

function AgentPane({ windowId }: { windowId: string | undefined }) {
  const agent = useAgent();
  const waitingIndex = agent.confirming ? agent.lines.map((l) => l.kind).lastIndexOf("confirm") : -1;
  return (
    <Box grow gap="s">
      <Box scroll="end" gap="m" padding="s">
        {showHistory ? (
          <History history={agent.history} />
        ) : agent.lines.length === 0 ? (
          <EmptyState icon="cursorarrow" title="Give the Assistant a task" description="It works in the tab you are on after you allow it, can open and switch to other tabs, remembers finished tasks in History, asks before risky clicks, uploads, sign-in pages and unknown sites, and never types into password, card or code fields. Attach files (⌘A in a folder picks all) to have it upload them to a form, or paste images into the box to show it what you mean." />
        ) : (
          agent.lines.map((line, index) => <AgentRow key={`${index}`} line={line} waiting={index === waitingIndex} />)
        )}
        {agent.running && !agent.confirming ? <Text size="small" tone="tertiary">Working…</Text> : null}
        {!showHistory && !agent.running && agent.lines.some((l) => l.kind === "task") ? <Rating lines={agent.lines} /> : null}
      </Box>
      <Box direction="row" gap="s" paddingX="s" wrap>
        {agent.running ? <Button title="Stop" icon="stop.fill" tone="destructive" variant="secondary" onPress={stopAgent} /> : null}
        <Button title="New task" icon="square.and.pencil" variant="plain" disabled={agent.running || (agent.lines.length === 0 && agent.files.length === 0)} onPress={clearAgent} />
        <Button title={showHistory ? "Hide history" : `History (${agent.history.length})`} icon="clock" variant="plain" onPress={() => { showHistory = !showHistory; change({}); }} />
      </Box>
      <Box direction="row" align="center" gap="s" paddingX="s" wrap>
        <Button title={agent.files.length ? "Attach more" : "Attach files"} icon="paperclip" variant="secondary" disabled={agent.running || agent.attaching} onPress={() => void attachFiles()} />
        {agent.files.length ? <Button title="Remove" icon="xmark" variant="plain" disabled={agent.running} onPress={removeFiles} /> : null}
      </Box>
      {agent.files.length ? (
        <Box paddingX="s">
          <Text size="caption" tone="secondary" lines={3}>{`Attached: ${agent.files.map((f) => f.name).join(", ")}`}</Text>
        </Box>
      ) : null}
      <InputBox round={chat.round} placeholder={agent.asking ? "Your answer… (Enter runs, Shift+Enter for a new line)" : "What should it do in this tab? (Enter runs)"} onSubmit={(text, images) => startTask(text, windowId, images)} />
      <Box direction="row" justify="end" paddingX="s">
        <Button title="Run" variant="primary" disabled={agent.running} onPress={() => startTask(takeDraft(), windowId, takePictures())} />
      </Box>
    </Box>
  );
}

function ChatPanel(props: ViewProps) {
  const state = useChat();
  const agent = useAgent();
  const windowId = typeof props.context.windowId === "string" ? props.context.windowId : undefined;
  return (
    <Box grow gap="s">
      <ModeSwitch mode={state.mode} disabled={state.busy || agent.running} />
      {state.mode === "agent" ? <AgentPane windowId={windowId} /> : <ChatPane state={state} />}
    </Box>
  );
}

function ChatPane({ state }: { state: Chat }) {
  return (
    <Box grow gap="s">
      <Box scroll="end" gap="l" padding="s">
        {state.turns.length === 0 ? (
          <EmptyState icon="sparkles" title="Ask about this page" description="Answers come from your own proxy. The page you are on is sent along while “Use this page” is on. Paste or drop images into the box to ask about them." />
        ) : (
          state.turns.map((turn, index) => <Bubble key={`${index}`} turn={turn} />)
        )}
        {state.busy ? <Text size="small" tone="tertiary">Thinking…</Text> : null}
      </Box>
      <Box direction="row" gap="s" paddingX="s" wrap>
        <Button title="Summarize" icon="text.alignleft" variant="secondary" disabled={state.busy} onPress={() => send("Summarize this page: the main points first, then details worth knowing.", true)} />
        <Button title="Key points" icon="list.bullet" variant="secondary" disabled={state.busy} onPress={() => send("List the key points of this page as short bullets.", true)} />
        <Button title="New chat" icon="square.and.pencil" variant="plain" disabled={state.busy || state.turns.length === 0} onPress={newChat} />
      </Box>
      <InputBox round={state.round} placeholder="Ask anything… (Enter sends, Shift+Enter for a new line)" onSubmit={(text, images) => void send(text, state.usePage, images)} />
      <Box direction="row" align="center" justify="between" paddingX="s">
        <Button title={state.usePage ? "Using this page" : "Not using this page"} icon={state.usePage ? "checkmark.circle.fill" : "circle"} variant="plain" onPress={() => change({ usePage: !state.usePage })} />
        <Button title="Send" variant="primary" disabled={state.busy} onPress={() => send(takeDraft(), state.usePage, takePictures())} />
      </Box>
    </Box>
  );
}

void definePlugin({
  commands: {
    open: () => ardia.panels.open("chat"),
    summarize: async () => {
      await ardia.panels.open("chat");
      change({ mode: "chat" });
      await send("Summarize this page: the main points first, then details worth knowing.", true);
    },
    "new-chat": newChat,
  },
  views: { chat: ChatPanel },
});
