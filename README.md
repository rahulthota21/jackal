# Second Brain

A personal, single-user, **local-only** "second brain". Throw notes, links, PDFs, images, voice
memos, code and chat exports into one box; ask a question months later and get an answer that
cites your own items. Everything is stored in your browser (IndexedDB), on your device. There
is no account, no server, no sync and no cost. Backups are files you keep yourself.

The only things that ever use the network:

- **AI provider calls**, with your own free keys: straight from the browser, or through your own
  optional **AI relay** for providers that refuse calls from a web page.
- **Two one-time downloads**: the small search model and the OCR language data, which the
  browser then keeps.

Everything except AI works with no connection at all.

> Status: all five phases are built, and the app is now local-only: the earlier optional
> Supabase cloud (sign-in, sync, Telegram bot, link fetching, AI proxy) has been removed.

## Everyday tools, smarter brain and polish (17 Dec 2026)

- **Trash** in the sidebar: deleted items stay 30 days, then are removed on the next open. Restore or Delete forever; emptying asks first. Files, highlights, reminders and versions go with the item.
- **Version history**: Item → More → Version history. Keeps 20 earlier texts, sampled every five minutes while typing, with compare and restore; restoring keeps the replaced text too.
- **Templates**: Meeting, Project, Book, Idea and Daily journal from the capture box's template button or the command palette. Any note → More → Save as template. Manage saved templates in Settings.
- **Saved views**: Library → set a search/filter → Save view. Sidebar and Library chips show live counts.
- **Highlights and reading**: any text item → Read. Select words → Highlight or With comment. Highlights screen searches words/comments and jumps back to the spot. PDFs use their extracted text (scans without text can't be highlighted). Reading mode has a time estimate, progress and continue where you left off.
- **Reminders**: any item → Remind me. Due ones appear on Home and the morning brief; a browser notification can ring while the app is open. A closed app cannot be woken without a server.
- **Browser extension**: Settings → Browser extension → Download. The included README explains Load unpacked in Chrome/Edge. Reads the page in its own tab with Mozilla Readability, then hands it into the open app (or opens /capture). No server. Preview images that a site won't share are omitted.
- **Facts**: people/projects/places/organizations/amounts/dates/events/skills are validated from AI JSON after the text settles. Counting/listing questions use deduplicated facts from across your notes. Settings can turn collection off. At most 60 pending items are processed per session to protect free limits; facts are re-extracted after a restore. Counting uses up to 150 distinct facts and 14 cited passages per question.
- **Ask**: follows the last four answered pairs, shows the standalone rewrite under a follow-up, hold the mic to speak (Groq) then edit before sending, Ask about this item, Save answer as note with [[source links]].
- **Graph**: solid links, thin shared tags, optional dashed similarity suggestions (>0.8, max 3 each), people/projects, filters and find-and-center. Collection shades stay within the one accent. A two-step local graph appears on connected item pages. Up to 5,000 connected items; suggested similarity uses the first passage of the 2,000 newest embedded items and yields during calculation. Large graphs disable individual node dragging and hide thin tag lines far out.
- **Morning brief**: dismissible daily Home card, optional notification time in Settings (app must be running).
- **Insights**: 12-month capture heatmap, types, tags, weekdays and busiest dates. First open of a new month writes a deterministic recap of the prior month, without spending an AI request.
- **AI providers**: Ollama on http://localhost:11434/v1 needs no key, is always last and never relayed. Settings explains small models and OLLAMA_ORIGINS. Add any OpenAI-compatible provider with name/address/key/model/free-key link.
- **Appearance**: Inter default; Geist/Plus Jakarta Sans choices; Source Serif 4/Literata reading fonts; JetBrains Mono code; S/M/L 15/17/19px. Only chosen bundled fonts load. Success marks, counters, haptic/optional synthesized chime, View Transitions, loading shapes, richer PDF/image/code/voice cards, phone bottom-sheet capture, swipe-to-archive with undo and local pull refresh.

### Checks and size

165 tests passed. Browser checks cover everyday tools, the actual unpacked extension (test origins granted), smarter Ask with mocked Groq, a 5,000-item graph, fonts, cached PDF thumbnail, phone gestures and 12 screens with no axe WCAG A/AA violations. A 5,000-item graph measured 30–48 fps in headless Chromium against a roughly 31 fps baseline; real hardware varies.

The polish adds **15,789 bytes raw / 6,391 bytes gzip** to all client JavaScript compared with the state immediately before the polish (2,712,734 / 856,002 → 2,728,523 / 862,393). This is the full client JS total, not the first-page download; PDF/OCR/search/drawing are split and loaded as needed. No animation library added.

Not exercised on real hardware: notifications, vibration/chime speakers, real phone touch, published offline installation and an actual Ollama daemon. AI replies were mocked. Font alternatives are Latin subsets; unsupported characters use the system fallback. Link icons are local domain initials rather than fetched favicons, to honor the no-network rule. Monthly recap uses local counts, not AI prose.

_Screenshots: coming soon._

## What works today

**Capture and organize (Phase 1)**
- Quick capture from anywhere (`Ctrl/Cmd+Shift+Space`, or `C` when not typing); Enter saves.
- Smart paste: links, code, chat logs, images and plain text are recognised automatically.
- Code snippets with highlighting, a daily journal, tags, nested collections, pin and favorite.
- Instant keyword search with filters, a command palette (`Ctrl/Cmd+K`), a keyboard-driven Inbox.
- A readable export (Markdown + files), light/dark/system themes, installable and usable offline once published.

**AI engine and Ask (Phase 2)**
- **Ask**: a question in plain language, answered only from your own items, with `[1]` `[2]`
  citations that open the exact passage. Answers stream in and are cached.
- **Hybrid search**: keyword results fused with meaning-based results from a small model that
  runs on your device (Xenova/all-MiniLM-L6-v2, in a Web Worker).
- **Time-aware questions**, a **provider fallback chain** with your own free keys (Groq, Google
  Gemini, NVIDIA NIM, OpenRouter free models, or any OpenAI-compatible address), **search-only
  mode**, an optional **AI relay**, and a calm "out of neurons" popup when every provider is resting.
- Auto-tagging, summaries for long items, TL;DR, related items and duplicate detection.

**Rich capture and linking (Phase 3)**
- **Files**: attach, drop or paste a PDF (text extracted per page), an image (text read by OCR),
  or any other file. **Voice memos**: record in the app; transcribed with your Groq key.
  The item is saved first; the text arrives when it is ready.
- **Links** are saved as they are: the address, its domain and any title that came with the
  paste or the bookmarklet. Nothing is fetched from the web (a browser extension will add
  article text later).
- **Share into the app** from any phone app (installed app), and a **bookmarklet** for desktop.
- **Import**: Markdown files, folders or zips; Obsidian vaults (`[[links]]` and `#tags` kept);
  Notion export zips; WhatsApp `.txt` exports; Telegram JSON exports; Second Brain readable exports.
- **`[[Wiki links]]`** with suggestions as you type, backlinks on every item, a **Graph**
  screen, and a **Tasks** screen that gathers every `- [ ]` line; ticking there updates the note.

**Backup, storage and privacy**
- **Backup & move** (Settings): one zip with every item, file, collection, task, flashcard,
  your review progress, digests and settings, plus a manifest with the app version, date,
  counts and a SHA-256 checksum for every file inside. Optional passphrase protection
  (AES-GCM, key from PBKDF2 with 310,000 rounds), and optionally your AI keys and relay
  address, always encrypted.
- **Restore** shows what is inside first, then either **Replace everything** (you type REPLACE)
  or **Merge** (same item on both sides → the newest edit wins; new items are added). It ends
  with a verification screen comparing counts and checksums. This is also how you **move to or
  merge from another device**: back up on the phone, restore with Merge on the computer.
- **Automatic backup** (Chrome and Edge): pick a folder once; a backup is written when you open
  the app and the last one is older than a day or a week; the newest 7 are kept. Other browsers
  get a gentle reminder after 7 days without a backup.
- **Storage** (Settings): space used and available, whether the browser will keep your data
  permanently, the 20 largest items, and a tool that shrinks saved pictures to WebP.
- **App lock**: a PIN or passphrase on open and after a pause.

**Review and polish (Phase 5)**

- **Review** screen (`G R`): flashcards, On this day and the weekly digest in one place.
- **Flashcards**: open any note and choose *Make cards with AI*, or write cards by hand (on the
  note, or with *New card* on the Review screen). Scheduling is SM-2: *Again* brings a card back
  in ten minutes, *Hard / Good / Easy* space it out by days, then weeks. Keyboard: `Enter` starts,
  `Space` shows the answer, `1`–`4` grade. A streak counts the days in a row you reviewed.
- **On this day**: what you saved on this date in earlier months and years, plus one older item
  to rediscover each day. Also shown on Home once there is something to show.
- **Weekly digest**: the first time you open the app after a week (Monday–Sunday) ends, last
  week's captures are written up as a note tagged `#digest`: themes, open tasks, notable links.
  With an AI provider the themes are written by AI; without one they come from your tags.
- Flashcards and review progress are part of every full backup.
- The interface uses Geist (bundled, so it works offline), a compact layout and short
  animations, all of which switch off when your system asks for reduced motion.

## Set up AI (free, optional)

1. Open **Settings → AI providers** and add a provider, for example Groq.
2. Follow **Get a free key**, paste the key, press **Load models** and pick a model.
3. Press **Test**. Add a second provider so there is something to fall back to.

Keys are stored only in your browser. They are never committed or logged. A backup contains
them only if you tick **Include my AI keys**, and then encrypted with your passphrase.
Voice memos are transcribed with a Groq provider (model `whisper-large-v3-turbo`).

### Testing the fallback chain with one invalid key

1. Add two providers. Give the **first** one a wrong key (type a few random characters) but
   still pick a model for it — load the models with the real key first, then change the key.
2. Ask a question. The answer arrives from the second provider ("Answered by …").
3. In Settings the first provider now says **Invalid key** and is skipped until you edit it.
4. To see "You're out of neurons", make the second key wrong too and ask again.

## AI relay (free, optional)

Some providers (NVIDIA NIM, for one) refuse calls made straight from a web page. The relay is a
tiny Cloudflare Worker of your own that passes those calls on. It is one file,
[`relay/worker.js`](./relay/worker.js), with no dependencies, and it fits the free Workers plan.

How the app uses it: every provider is tried **directly first**. If the browser blocks that call
and a relay address is set, the call is retried through the relay, and the app remembers that
this provider needs it, so later calls go straight through the relay. The provider list shows
**Direct** or **Via relay** for each one.

What the relay does and doesn't do: it forwards a request for
`https://<your relay>/<host>/<path>` to `https://<host>/<path>`, only for hosts on its list and
only for requests coming from your app's address. It passes on the `Authorization` and
`Content-Type` headers and nothing else, streams answers back as they arrive, and never logs or
stores keys, requests or responses.

### Set it up (Cloudflare dashboard only, about five minutes)

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com) (a free account is enough) and
   open **Workers & Pages**.
2. **Create** → **Create Worker** → choose the "Hello World" starter, give it a name such as
   `second-brain-relay`, and press **Deploy**.
3. Press **Edit code**. Select everything in the editor, delete it, and paste the whole content
   of `relay/worker.js`. Press **Deploy**.
4. Go back to the Worker's page → **Settings** → **Variables and Secrets** → **Add**:
   - `ALLOWED_ORIGIN` (type: Text) = your app's address, exactly as it appears in the browser,
     without a trailing slash. For example `https://my-brain.lovable.app`. To allow more than
     one address (say, the published app and `http://localhost:8080`), separate them with commas.
   - `ALLOWED_HOSTS` (type: Text) = the provider hosts the relay may reach, separated by commas.
     The default list, which covers every provider preset in the app, is:
     ```
     api.groq.com,generativelanguage.googleapis.com,integrate.api.nvidia.com,openrouter.ai
     ```
     If you leave `ALLOWED_HOSTS` out, exactly this list is used.
5. Press **Deploy** so the variables take effect.
6. Copy the Worker's address (it looks like `https://second-brain-relay.<your-name>.workers.dev`)
   into the app: **Settings → AI providers → AI relay address**, then press **Test**. It should
   say *Working* and list the allowed hosts.

Until `ALLOWED_ORIGIN` is set, the relay refuses everything.

### Adding a custom provider's host

If you added a **Custom** provider in the app, take the host from its address (for
`https://llm.example.com/v1` the host is `llm.example.com`) and add it to `ALLOWED_HOSTS`:

```
api.groq.com,generativelanguage.googleapis.com,integrate.api.nvidia.com,openrouter.ai,llm.example.com
```

Save, **Deploy**, and press **Test** in the app again; the new host appears in the list. If a
provider's status reads *The relay refused this provider*, its host is missing from this list.

### If Test doesn't work

- *No answer the browser may read*: `ALLOWED_ORIGIN` doesn't match the app's address exactly
  (check `https`, no trailing slash, no path), or the relay address is mistyped.
- *Something answered, but it isn't the relay*: the Worker still runs the starter code; paste
  `relay/worker.js` again and deploy.

## Backups, restoring and moving between devices

Everything lives only in your browser, so a backup is the one thing that protects it.

- **Create full backup** (Settings → Backup & move). In Chrome and Edge you pick where the file
  goes and it is written there piece by piece, so even multi-gigabyte backups don't have to fit
  in memory. Other browsers build the file first and then download it.
- **Passphrase** (optional): protects the whole backup. **Include my AI keys** (optional, off by
  default): adds your keys and the relay address, encrypted with the passphrase. The passphrase
  is never stored; if it is lost, what it protects cannot be read again.
- **Restore**: choose the file, look at the preview, then pick **Merge** or **Replace
  everything**. A backup is checked against its checksums before anything is changed; a damaged
  backup never replaces good data. Afterwards the app shows what it found and rebuilds search.
- **Move or merge devices**: create a backup on one device, get the file to the other one any
  way you like, and restore it there with **Merge**.
- **Automatic backup**: Settings → Backup & move → *Choose a backup folder* (Chrome and Edge).
  Automatic backups are not passphrase-protected and hold no AI keys, because the app never
  stores a passphrase; use a folder only you can open. The browser may ask you to allow the
  folder again after a restart; the app shows a button for that.

What a backup zip contains:

```
manifest.json          app version, date, counts, SHA-256 of every entry
data/items-0001.json   items, 1,000 per file
data/collections.json  tasks.json, links.json, flashcards.json, settings.json, files.json
files/<id>             your original files
secrets.enc            only if you asked: AI keys and relay address, encrypted
```

Search-by-meaning data is left out and rebuilt after a restore. The app lock is never part of
a backup.

## The app lock

The app lock keeps people who pick up your unlocked device out of the app. It does not encrypt
the data in the browser; your device's own lock and disk encryption do that.

## Sharing, the bookmarklet and importing

- **Share from a phone**: install the published app (browser menu → Install / Add to Home
  Screen). "Second Brain" then appears in the share sheet of other apps, WhatsApp included.
- **Bookmarklet**: **Settings → Bookmarklet**, drag the button to your bookmarks bar.
- **Import**: **Settings → Import**. For WhatsApp use *Export chat → Without media*. Sample
  export lines for both date orders are in `src/test/fixtures/whatsapp-samples.ts`.

## Run it locally

```bash
bun install
bun run dev      # http://localhost:8080
bun run test     # unit tests
bun run build
```

No environment variables are needed.

## Your data

- Items and files live in your browser's storage on this device, and nowhere else.
- What leaves the device, and when: a question you ask is sent, with the few matching passages,
  to the AI provider you configured (directly, or through your own relay); auto-tagging and
  summaries do the same for a new capture if you leave them on; a voice memo is sent to Groq for
  transcription. Nothing else is sent anywhere.
- OCR and PDF reading happen on your device. The OCR language data and the search model are
  downloaded once from public CDNs and then kept by the browser.
- Nothing personal belongs in this repository: `.env*` files are git-ignored, and API keys
  are entered in Settings and stored only in the browser.
- A browser can clear site data when storage isn't permanent (Settings → Storage shows this).
  Back up regularly, or turn on automatic backup.

## Offline and installing

Offline support uses a service worker that is registered only on the published site
(never in development or preview). Open the published app once while online, then it opens
without a connection. Add `?sw=off` to the URL to switch the worker off.

## Stack

React + TypeScript + Vite + Tailwind CSS on TanStack Start (TanStack Router), Dexie (IndexedDB),
MiniSearch, Transformers.js, pdf.js, tesseract.js, chrono-node, highlight.js, JSZip, client-zip,
cmdk, react-force-graph-2d, lucide-react and vite-plugin-pwa. No backend. The optional AI relay
is a single Cloudflare Worker file.

## License

MIT — see [LICENSE](./LICENSE). Contributions are welcome: see [CONTRIBUTING.md](./CONTRIBUTING.md).
