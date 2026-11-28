import { ardia, definePlugin, Box, Button, EmptyState, Form, Markdown, Text, useEffect, useState, type ViewProps } from "@ardia/plugin-sdk";
import { ask, type Page, type Turn } from "./model";

type Shown = Turn & { failed?: boolean; about?: string };
type Chat = { turns: Shown[]; busy: boolean; round: number; usePage: boolean };

// One conversation for the app, kept here so that hiding the panel or opening it in another window keeps it.
let chat: Chat = { turns: [], busy: false, round: 0, usePage: true };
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

function ChatPanel(_props: ViewProps) {
  const state = useChat();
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
      await send("Summarize this page: the main points first, then details worth knowing.", true);
    },
    "new-chat": newChat,
  },
  views: { chat: ChatPanel },
});
