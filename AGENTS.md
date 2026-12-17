<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Local-only: IndexedDB (Dexie, `src/lib/db.ts`) is the only store. No account, no server, no sync; every feature except AI must work with no network. Why: the user's decision (Dec 2026), replacing the spec's optional cloud.
- Allowed network requests: AI provider calls (direct or via the relay) and the one-time search-model and OCR downloads. Add no other request (no page fetching, analytics, remote fonts or images) and no backend, Supabase or Lovable Cloud.
- All item writes go through `src/lib/items.ts` (`createItem`/`updateItem`/`deleteItem`; `bulkApplyItems` + `reindexAll` for restores). Why: keeps `contentHash`, `updatedAt` and the search index in step.
- The whole UI renders client-side inside `<ClientOnly>` in `__root.tsx`; routes use Dexie `useLiveQuery`, not loaders. Why: data exists only in the browser.
- Routing is TanStack Router (the platform's fixed router), not React Router as the spec names. Why: platform constraint.
- Styling uses only the tokens and utilities in `src/styles.css` (`surface-card`, `field-pill`, `text-*`, `pressable`, `frosted`). One accent (`primary`), no shadows, no gradients, no second color. Why: spec §5.
- Fonts are bundled via `@fontsource-variable/*`, loaded only when chosen by `src/lib/appearance.ts` (FontFace); colors, typography and motion stay in `src/styles.css`. Why: offline, no unused font downloads.
- Motion uses the keyframes/utilities in `src/styles.css` with fill-mode `backwards`, and stops under `prefers-reduced-motion`.
- Dexie live queries are read-only: code that also writes (e.g. `rediscover()`) runs from an effect.
- The service worker is registered only in `src/lib/pwa.ts`. Why: it must never run in dev or preview.
- Zero-cost rule: add no paid service or paid API. Secrets never go in the repo or in `VITE_*` variables.
- Every AI call goes through `chat()` or `transcribe()` in `src/lib/ai/chat.ts`, and every provider request through `providerFetch` in `src/lib/ai/relay.ts` (direct first, relay on a blocked call, remembered per provider as `viaRelay`). Why: one place for the fallback chain, cooldowns, usage counting and the relay retry. Background AI must fail silently; only user-initiated calls open the "out of neurons" popup.
- `relay/worker.js` stays one dependency-free file pasteable into the Cloudflare dashboard: forwards only to `ALLOWED_HOSTS` for `ALLOWED_ORIGIN`, passes only `Authorization` and `Content-Type`, never logs or stores, marks its own refusals with `X-Relay-Error`. Its default host list must cover every preset in `presets.ts` (a test checks this).
- Embeddings run only in `src/lib/embed/embed.worker.ts`, driven by `src/lib/embed/engine.ts`; never import `@huggingface/transformers` anywhere else. Why: keeps the model out of the main and server bundles.
- Start background work that touches the database from inside a Dexie callback with `Dexie.ignoreTransaction`. Why: otherwise it inherits a finished transaction and fails.
- Slow work after a capture (OCR, PDF text, transcription) runs in `src/lib/process.ts`: the item is saved first with a `sourceMeta.pending` mark that the queue clears. Links are saved as they are (URL, domain, pasted title); nothing is fetched. Why: saving must never wait, and no server exists.
- The `links` and `tasks` tables are derived from item text by `src/lib/links.ts` and are never edited directly; ticking a task rewrites the line in the item. Why: one source of truth.
- Full backup and restore live in `src/lib/backup.ts`, on `zip.ts` (streamed writing, random-access reading) and `sha256.ts`; never load a whole backup or all files into memory. Restore checks every checksum before writing anything. Embeddings are never backed up. Bump `BACKUP_FORMAT` on a layout change and keep older ones readable.
- AI keys and the relay address enter a backup only on request and only encrypted (`crypto.ts`: AES-GCM, PBKDF2 310,000). Passphrases and the lock PIN are never stored. Settings that must not travel are listed in `DEVICE_ONLY_SETTINGS` in `export.ts`.
- The app lock lives in `src/lib/privacy.ts`; automatic backups in `src/lib/auto-backup.ts` (File System Access API, never passphrase-protected).

- The MV3 extension is self-contained under `extension/`, with vendored Mozilla Readability; the app accepts its validated payload only through `src/lib/clip.ts` and never fetches a page itself. Why: local-only capture without a server.
- Facts are derived by `src/lib/facts.ts` through `chat()`, keyed by contentHash; they are re-extracted after a restore, not backed up. Why: no stale facts and no per-keystroke requests.
- Local AI providers are always last and never use the relay. Why: localhost belongs to the device, not the remote relay.
