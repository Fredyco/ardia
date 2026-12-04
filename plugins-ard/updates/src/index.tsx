import { ardia, definePlugin, Badge, Box, Button, Divider, EmptyState, Text, WebView, useEffect, useState, type ViewProps } from "@ardia/plugin-sdk";

const HELPER = "http://__ARD_WISH_HOST__";
const TOKEN = "__ARD_WISH_TOKEN__";

type Wish = { id: string; text: string; status: "waiting" | "working" | "done" | "failed"; note?: string; addedAt: number };
type Run = { id: number | null; status?: string; conclusion?: string | null; url?: string; finished: boolean; startedAt: number };
type BuildRun = { databaseId: number; status?: string; conclusion?: string | null; url?: string; createdAt?: string };
type State = {
  wishes: Wish[];
  run: Run | null;
  build: { latest: BuildRun | null; newest: BuildRun | null; installed: number | null } | null;
  update: boolean;
  installing: { startedAt: number } | null;
  installError: string | null;
  problems: string[];
};

let current: State | null = null;
let error = "";
let busy = false;
let round = 0;
let draft = "";

async function add(raw: string) {
  const text = raw.trim();
  draft = "";
  if (!text) return;
  round += 1;
  await act("/wishes/add", { text });
}
const watchers = new Set<() => void>();
const redrawAll = () => { for (const w of watchers) w(); };

async function call(path: string, body?: unknown): Promise<void> {
  try {
    const res = await ardia.net.fetch({
      url: `${HELPER}${path}`,
      method: body === undefined ? "GET" : "POST",
      headers: { "x-ard-token": TOKEN, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      timeoutMs: 60_000,
    });
    const data = res.json<State & { error?: string }>();
    if (!res.ok) { error = data.error ?? `Pembantu menjawab ${res.status}.`; return; }
    current = data; error = "";
  } catch (e) {
    error = `Pembantu update di Mac tidak menjawab (${e instanceof Error ? e.message : String(e)}). Jalankan: launchctl kickstart gui/$UID/dev.ard.wishes`;
  } finally { redrawAll(); }
}

async function act(path: string, body: unknown = {}) {
  if (busy) return;
  busy = true; redrawAll();
  await call(path, body);
  busy = false; redrawAll();
}

function useHelper(): State | null {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watcher = () => redraw((n) => n + 1);
    watchers.add(watcher);
    void call("/state");
    const clock = globalThis as { setInterval?: (f: () => void, ms: number) => unknown; clearInterval?: (t: unknown) => void };
    const timer = clock.setInterval?.(() => void call("/state"), 15_000);
    return () => { watchers.delete(watcher); clock.clearInterval?.(timer); };
  }, []);
  return current;
}

const LABEL: Record<Wish["status"], [string, "default" | "accent" | "success" | "destructive"]> = {
  waiting: ["Menunggu", "default"],
  working: ["Dikerjakan", "accent"],
  done: ["Selesai", "success"],
  failed: ["Gagal", "destructive"],
};

async function start(count: number) {
  const sure = await ardia.ui.confirm({
    title: `Kerjakan ${count} keinginan sekarang?`,
    message: "Claude menulis kodenya di GitHub, lalu GitHub membangun Ard versi baru. Biasanya 30-60 menit. Ard tidak ditutup; Anda memilih kapan memasang hasilnya.",
    confirmTitle: "Kerjakan",
  }).catch(() => false);
  if (sure) await act("/run");
}

async function install() {
  const sure = await ardia.ui.confirm({
    title: "Pasang versi baru sekarang?",
    message: "Ard akan tertutup sebentar lalu terbuka lagi dengan tab Anda. macOS akan meminta kata sandi login sekali untuk \"Ardia Safe Storage\".",
    confirmTitle: "Pasang",
  }).catch(() => false);
  if (sure) await act("/install");
}

async function remove(w: Wish) {
  const sure = await ardia.ui.confirm({ title: "Hapus keinginan ini?", message: w.text.slice(0, 200), confirmTitle: "Hapus", destructive: true }).catch(() => false);
  if (sure) await act("/wishes/remove", { id: w.id });
}

function runLine(s: State): string | null {
  const r = s.run;
  if (r && !r.finished) return r.status === "in_progress" ? "Claude sedang mengerjakan di GitHub…" : "Menunggu GitHub mulai…";
  const latest = s.build?.latest;
  if (latest && latest.status !== "completed") return "GitHub sedang membangun Ard versi baru…";
  if (s.installing) return "Memasang versi baru…";
  if (s.update) return "Versi baru siap dipasang.";
  return null;
}

function UpdatesPanel(_props: ViewProps) {
  const s = useHelper();
  const key = `wish-${round}`;
  const waiting = s?.wishes.filter((w) => w.status === "waiting" || w.status === "failed").length ?? 0;
  const running = Boolean(s?.run && !s.run.finished);
  const line = s ? runLine(s) : null;
  const link = s?.run && !s.run.finished ? s.run.url : s?.build?.latest?.status !== "completed" ? s?.build?.latest?.url : undefined;
  return (
    <Box grow gap="s">
      <Box paddingX="s" gap="s">
        <WebView
          key={key}
          src="page/wish.html"
          height={88}
          onMessage={(message) => {
            const m = (message && typeof message === "object" ? message : {}) as { draft?: unknown; submit?: unknown };
            if (typeof m.draft === "string") draft = m.draft;
            if (typeof m.submit === "string") void add(m.submit);
          }}
        />
        {error ? <Text size="caption" tone="destructive">{error}</Text> : null}
        {s?.installError ? <Text size="caption" tone="destructive">{s.installError}</Text> : null}
        {line ? (
          <Box direction="row" gap="s">
            <Text size="caption" tone="secondary">{line}</Text>
            {link ? <Button title="Lihat" variant="plain" onPress={() => void ardia.tabs.open(link)} /> : null}
          </Box>
        ) : null}
        <Box direction="row" gap="s">
          <Button title="Tambah" icon="plus" variant="secondary" disabled={busy} onPress={() => void add(draft)} />
          <Button title={waiting ? `Kerjakan (${waiting})` : "Kerjakan"} icon="hammer" variant="primary" disabled={!waiting || running || busy} loading={busy} onPress={() => start(waiting)} />
          {s?.update ? <Button title="Pasang versi baru" icon="arrow.down.circle" variant="secondary" disabled={busy || Boolean(s.installing)} onPress={install} /> : null}
          <Button title="Muat ulang" icon="arrow.clockwise" variant="plain" onPress={() => void call("/state")} />
          {s?.wishes.some((w) => w.status === "done") ? <Button title="Bersihkan yang selesai" variant="plain" onPress={() => act("/wishes/clear-done")} /> : null}
        </Box>
      </Box>
      <Divider />
      <Box scroll="start" gap="xs" padding="s">
        {!s || s.wishes.length === 0 ? (
          <EmptyState icon="wand.and.stars" title="Belum ada keinginan" description="Tulis fitur yang Anda mau di atas. Kumpulkan dulu, lalu tekan Kerjakan saat sudah siap." />
        ) : (
          s.wishes.map((w) => (
            <Box key={w.id} background="subtle" radius="m" paddingX="m" paddingY="s" gap="xxs">
              <Box direction="row" gap="s">
                <Badge tone={LABEL[w.status][1]}>{LABEL[w.status][0]}</Badge>
                <Box grow />
                {w.status !== "working" ? <Button title="Hapus" icon="trash" variant="plain" onPress={() => remove(w)} /> : null}
              </Box>
              <Text>{w.text}</Text>
              {w.note ? <Text size="caption" tone="tertiary">{w.note}</Text> : null}
            </Box>
          ))
        )}
      </Box>
    </Box>
  );
}

void definePlugin({
  commands: { open: () => ardia.panels.open("updates") },
  tools: {
    "add-wish": async (input: unknown) => {
      const raw = input && typeof input === "object" ? (input as { text?: unknown }).text : undefined;
      const text = typeof raw === "string" ? raw.trim().slice(0, 4000) : "";
      if (!text) throw new Error("Keinginannya kosong.");
      await call("/wishes/add", { text });
      if (error) throw new Error(error);
      return { ok: true };
    },
  },
  views: { updates: UpdatesPanel },
});
