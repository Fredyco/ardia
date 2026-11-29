# Ard

A personal fork of [Ardia](https://github.com/ardia-browser/ardia), the open-source browser that puts an Arc-style
sidebar on real Chromium. I use it as my own daily browser on one Mac. It is not a product, there are no downloads
here, and it is not affiliated with or endorsed by the Ardia project.

All the hard work is Ardia's: the engine integration, the shell, the importer, the plugin system. Their original
README is kept as [README.upstream.md](README.upstream.md). The app is licensed under GPL-3.0, like Ardia
([LICENSE](LICENSE), [NOTICE](NOTICE)); everything changed here is published in this repository under the same licence.

## Why "Ard"

I like the way Arc works, and my name is Dyco. Arc with a "d": Ard.

Based on Ardia **v0.2.49** (Chromium 158). Work happens on the [`ard`](../../tree/ard) branch; `main` mirrors upstream.

## What this fork changes

**Identity**
- Called "Ard", with its own icon, bundle identifier and data folder, so it lives beside an official Ardia install.
- Wording in the app says Ard instead of Ardia. Identifiers, file formats and the `ardia` command keep their names.

**Nothing phones home**
- No daily ping, telemetry, remote switches file or report upload to the upstream project's server
  (gates in `state/telemetry/transport.ts`, `platform/killSwitches.ts`, `state/report/actions.ts`).
- Sparkle updates are off; builds are installed by a local script.

**Ad blocking, heavier by default**
- uBlock Origin ships with 22 more lists switched on from the first launch: AdGuard ads, URL tracking protection,
  cookie notices, pop-up overlays, widgets, social and AI widgets, annoyances, LAN protection, phishing, Dan Pollock's
  hosts file and ABPindo. They stay on when uBlock refreshes its list catalogue (`packages/ardiacore/scripts/ubo.sh`).
- Notification permission requests are blocked by default.

**Lighter defaults**
- Memory Saver on "maximum", idle profiles unloaded after 15 minutes, inactive tabs cleaned up after 12 hours,
  video upscaling off, sleeping tabs dimmed in the sidebar.

**Keys and commands**
- ⌘D pins the tab (Arc's habit); Add to Bookmarks moves to ⌃⌥⌘D.
- ⌘E toggles the Assistant panel; Use Selection for Find moves to ⌥⌘E.

**Assistant and Notes (plugins, in [`plugins-ard/`](plugins-ard))**
- `assistant`: a chat panel on the right of the page, in the spirit of Dia. It answers through a model endpoint
  you run yourself (Anthropic- or OpenAI-style) and can read the page you are on. In chat the model has no tools.
  The Assistant can also carry out a task in the current tab after you allow it, asking before risky clicks,
  sign-in pages and unknown sites, and never typing into password, card or code fields.
- `notes`: plain notes in a side panel, kept on the Mac.
- To make these possible the plugin system gained three small things: `Box` can scroll (`scroll="start" | "end"`),
  the `pageControl` permission (`ardia.page.begin`, `snapshot`, `act`, `end`) lets a plugin operate one tab you
  allow for one task, with the limits enforced by the browser, and
  the setting `pluginOwnEndpoints` lets the owner list servers of his own (IPv4:port) that a plugin may reach over
  plain http on a private address. A plugin cannot set that list itself, loopback and link-local addresses never
  qualify, and the plugin must still name the host in its manifest. This relaxes upstream's plugin fetch policy on
  purpose; do not copy it without understanding that.

**Site controls and downloads**
- The site controls popover leads with Share, Copy link, Copy Picture of Page and Developer Tools, and has a row to
  hide an element on the page. Find on Page sits in its "…" menu.
- The downloads button shows a progress ring while something downloads, and a notice appears when a download
  finishes or fails.

**From other browsers' ideas**
- Copy Picture of Page (⇧⌘2, and a tile in the site controls) puts the visible part of the page on the clipboard as
  an image.
- Style This Site: a row in the site controls opens a small editor for CSS that is added to every page of that site.
- "Page not working?": reload a site three times within 20 seconds while its ads are blocked, and a notice offers to
  allow ads on that site.
- One undo for the window: with "⌘Z reopens closed tabs" on, ⌘Z outside a text field takes back the last sidebar
  change in that window (close, pin or unpin, move, group or ungroup, rename, clear). The same thing is the
  command Undo Last Sidebar Change, which has no key of its own.
- Snippets: text saved under `snippets` in `config.json` is listed in the command bar after a `;`, and Return
  copies it.
- RSS / Atom Feed is a kind of live folder: give it an https feed address and it lists the newest 20 entries.

**Building without the upstream project's infrastructure**
- One workflow (`.github/workflows/ard-build.yml`) builds an unsigned Mac app on a GitHub-hosted runner. The app is
  then signed on the Mac with a local certificate; a certificate-signed build uses the macOS Keychain, an ad-hoc
  one keeps Chromium's mock keychain as upstream does.
- The prebuilt engine this version needs is mirrored in this repository's releases, and
  `packages/ardiacore/scripts/fetch-engine.sh` falls back to that mirror. `engine/` itself is unchanged.
- A redirected import (`importSourceDir`) can name its own key (`importSecret`), which is how data from my previous
  home-made browser was brought in through the Arc importer.

## Where the ideas come from

- **[Ardia](https://github.com/ardia-browser/ardia)** is the base: every line of the browser that is not listed above
  is theirs.
- **[Arc](https://arc.net)** is the habit this browser is shaped around: spaces, pinned tabs, ⌘D, the Clear button,
  per-space colours. No Arc code, artwork or name is used.
- **[Yab](https://github.com/yetanotherbrowser/yab)** and **[Zen](https://github.com/zen-browser/desktop)** were read
  closely when choosing a base, and I keep watching them for ideas. Six have landed so far: Copy Picture of Page,
  the "Page not working?" offer, the window's one undo and the command bar's snippets follow ideas seen in Yab;
  Style This Site follows the idea of Zen's and Arc's "boosts", and the RSS / Atom live folder follows Zen's live
  folders. All six are re-implementations written for this code base; no code from Yab, Zen or Arc is in this
  repository.
- The Assistant panel follows the idea of Dia's side panel. Its agent mode follows the idea of Yab's and Dia's page
  agents and the design of my earlier home-made browser.

## What it does not have

- Touch ID and iCloud Keychain passkeys: those need an Apple Developer team signature. Passkeys on a phone work.
- Engine updates of its own. The Chromium engine is the one Ardia built; security updates arrive when I move the
  fork to a newer Ardia release.
- Support. Issues and pull requests are not monitored. If you want this browser, use
  [Ardia](https://github.com/ardia-browser/ardia) itself.
