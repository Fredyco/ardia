import { ardia, definePlugin, Box, Button, EmptyState, Form, Text, useEffect, useState, type ViewProps } from "@ardia/plugin-sdk";

type Note = { id: string; title: string; text: string; updatedAt: number };
type Book = { notes: Note[]; open: string | null; round: number; loaded: boolean };

let book: Book = { notes: [], open: null, round: 0, loaded: false };
const watchers = new Set<() => void>();
const change = (next: Partial<Book>) => {
  book = { ...book, ...next };
  for (const watcher of watchers) watcher();
};
const save = () => ardia.storage.set("notes", book.notes);

async function load() {
  if (book.loaded) return;
  const stored = (await ardia.storage.get<Note[]>("notes").catch(() => undefined)) ?? [];
  change({ notes: Array.isArray(stored) ? stored : [], loaded: true });
}

function useBook(): Book {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watcher = () => redraw((n) => n + 1);
    watchers.add(watcher);
    void load();
    return () => void watchers.delete(watcher);
  }, []);
  return book;
}

async function newNote() {
  await load();
  const note: Note = { id: `${Date.now()}`, title: "", text: "", updatedAt: Date.now() };
  change({ notes: [note, ...book.notes], open: note.id, round: book.round + 1 });
  await save();
}

async function keep(id: string, title: string, text: string) {
  change({ notes: book.notes.map((n) => (n.id === id ? { ...n, title: title.trim(), text, updatedAt: Date.now() } : n)) });
  await save();
  await ardia.ui.toast("Saved");
}

async function remove(id: string) {
  const sure = await ardia.ui.confirm({ title: "Delete this note?", confirmTitle: "Delete", destructive: true }).catch(() => false);
  if (!sure) return;
  change({ notes: book.notes.filter((n) => n.id !== id), open: null, round: book.round + 1 });
  await save();
}

const nameOf = (note: Note) => note.title || note.text.split("\n")[0]?.slice(0, 40) || "Untitled";

function NotesPanel(_props: ViewProps) {
  const state = useBook();
  const open = state.notes.find((n) => n.id === state.open) ?? null;
  if (open) {
    const key = `${open.id}-${state.round}`;
    return (
      <Box grow gap="s">
        <Box direction="row" gap="s" paddingX="s">
          <Button title="All notes" icon="chevron.left" variant="plain" onPress={() => change({ open: null })} />
          <Button title="Delete" icon="trash" variant="plain" tone="destructive" onPress={() => remove(open.id)} />
        </Box>
        <Form submitTitle="Save" onSubmit={(values) => keep(open.id, String(values[`title-${key}`] ?? ""), String(values[`text-${key}`] ?? ""))}>
          <Form.TextField id={`title-${key}`} placeholder="Title" defaultValue={open.title} />
          <Form.TextField id={`text-${key}`} placeholder="Write here…" defaultValue={open.text} multiline autoFocus />
        </Form>
      </Box>
    );
  }
  return (
    <Box grow gap="s">
      <Box direction="row" gap="s" paddingX="s">
        <Button title="New note" icon="square.and.pencil" variant="secondary" onPress={newNote} />
      </Box>
      <Box scroll="start" gap="xs" padding="s">
        {state.notes.length === 0 ? (
          <EmptyState icon="note.text" title="No notes yet" description="Notes stay on this Mac, in this plugin's own storage." />
        ) : (
          state.notes.map((note) => (
            <Box key={note.id} background="subtle" radius="m" paddingX="m" paddingY="s" gap="xxs" onPress={() => change({ open: note.id, round: state.round + 1 })}>
              <Text weight="medium" lines={1}>{nameOf(note)}</Text>
              <Text size="caption" tone="tertiary" lines={2}>{note.text.slice(0, 160)}</Text>
            </Box>
          ))
        )}
      </Box>
    </Box>
  );
}

void definePlugin({
  commands: {
    open: () => ardia.panels.open("notes"),
    new: async () => {
      await ardia.panels.open("notes");
      await newNote();
    },
  },
  views: { notes: NotesPanel },
});
