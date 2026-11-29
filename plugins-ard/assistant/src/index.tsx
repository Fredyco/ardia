import { ardia, definePlugin, Box, Button, EmptyState, Form, Markdown, Text, useEffect, useState, type ViewProps } from "@ardia/plugin-sdk";
import { agentState, answerConfirm, clearAgent, runAgent, stopAgent, watchAgent, type AgentLine, type AgentState } from "./agent";
import { ask, type Page, type Turn } from "./model";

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

async function send(question: string, withPage: boolean) {
  const text = question.trim();
  if (!text || chat.busy) return;
  // The page is read first, while this press still counts as the user's own action on that tab.
  const page = withPage ? await readPage() : null;
  const asked: Shown = { role: "user", content: text, about: page ? page.title || page.url : undefined };
  change({ turns: [...chat.turns, asked], busy: true, round: chat.round + 1 });
  try {
    const answer = await ask(chat.turns.filter((t) => !t.failed), page);
    change({ turns: [...chat.turns, { role: "assistant", content: answer }], busy: false });
  } catch (error) {
    change({ turns: [...chat.turns, { role: "assistant", content: error instanceof Error ? error.message : String(error), failed: true }], busy: false });
  }
}

const newChat = () => change({ turns: [], busy: false, round: chat.round + 1 });

function Bubble({ turn }: { turn: Shown }) {
  if (turn.role === "user") {
    return (
      <Box align="end" gap="xs">
        <Box background="subtle" radius="m" paddingX="m" paddingY="s">
          <Text selectable>{turn.content}</Text>
        </Box>
        {turn.about ? <Text size="caption" tone="tertiary" lines={1}>{`with: ${turn.about}`}</Text> : null}
      </Box>
    );
  }
  if (turn.failed) return <Text tone="destructive" selectable>{turn.content}</Text>;
  return <Markdown markdown={turn.content} />;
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
      return <Markdown markdown={line.text} />;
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

function AgentPane({ windowId }: { windowId: string | undefined }) {
  const agent = useAgent();
  const waitingIndex = agent.confirming ? agent.lines.map((l) => l.kind).lastIndexOf("confirm") : -1;
  return (
    <Box grow gap="s">
      <Box scroll="end" gap="m" padding="s">
        {agent.lines.length === 0 ? (
          <EmptyState icon="cursorarrow" title="Give the Assistant a task" description="It works in the tab you are on after you allow it, asks before risky clicks, sign-in pages and unknown sites, and never types into password, card or code fields." />
        ) : (
          agent.lines.map((line, index) => <AgentRow key={`${index}`} line={line} waiting={index === waitingIndex} />)
        )}
        {agent.running && !agent.confirming ? <Text size="small" tone="tertiary">Working…</Text> : null}
      </Box>
      <Box direction="row" gap="s" paddingX="s" wrap>
        {agent.running ? <Button title="Stop" icon="stop.fill" tone="destructive" variant="secondary" onPress={stopAgent} /> : null}
        <Button title="Clear" icon="square.and.pencil" variant="plain" disabled={agent.running || agent.lines.length === 0} onPress={clearAgent} />
      </Box>
      <Form submitTitle="Run" isLoading={agent.running} onSubmit={(values) => {
          const task = String(values[`t${chat.round}`] ?? "");
          if (!task.trim() || agent.running) return;
          change({ round: chat.round + 1 });
          return runAgent(task, windowId);
        }}>
        <Form.TextField id={`t${chat.round}`} placeholder={agent.asking ? "Your answer…" : "What should it do in this tab?"} multiline autoFocus />
      </Form>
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
          <EmptyState icon="sparkles" title="Ask about this page" description="Answers come from your own proxy. The page you are on is sent along while “Use this page” is on." />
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
      <Form submitTitle="Send" isLoading={state.busy} onSubmit={(values) => send(String(values[`q${state.round}`] ?? ""), values.usePage !== false)}>
        <Form.TextField id={`q${state.round}`} placeholder="Ask anything…" multiline autoFocus />
        <Form.Toggle id="usePage" label="Use this page" defaultValue={state.usePage} onChange={(value) => change({ usePage: value })} />
      </Form>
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
