# Contributing to Second Brain

Thanks for wanting to help. This is a small, personal, local-only app with an optional AI relay;
the rules below keep it that way.

## Ground rules

1. **It must stay free to run.** No paid service, no paid API, no dependency that needs a
   paid plan. If a feature can't be done on a free tier, it doesn't go in.
2. **Local-only.** Everything is stored in the browser (IndexedDB via Dexie, `src/lib/db.ts`).
   There is no account, no server and no sync, and every feature except AI has to work with
   no network. The app may only make AI provider calls (directly or through the user's own
   relay) and the one-time downloads of the search model and the OCR data. Don't add any
   other network request: no analytics, no remote fonts or images, no page fetching.
3. **No secrets and no personal data in the repository.** Never commit a `.env` file, an API
   key, a backup or export zip, or real notes. Test data must be made up.
4. **AI must degrade quietly.** Background AI fails silently; only something the user asked
   for may open the "out of neurons" popup. Search-only mode has to keep working.

## Getting started

```bash
bun install
bun run dev      # http://localhost:8080
bun run test     # unit tests (vitest)
bun run build
```

No environment variables are needed.

## Where things live

| Path | What |
| --- | --- |
| `src/lib/db.ts` | The Dexie schema |
| `src/lib/items.ts` | Every item write (`createItem` / `updateItem` / `deleteItem`) |
| `src/lib/ai/chat.ts` | Every AI call (`chat()` / `transcribe()`), with the fallback chain |
| `src/lib/embed/` | On-device embeddings, in a Web Worker only |
| `src/lib/ai/relay.ts`, `relay/worker.js` | The optional AI relay: the app side, and the one-file Cloudflare Worker |
| `src/lib/backup.ts`, `zip.ts`, `sha256.ts` | Full backup and restore, streamed zip reading and writing, checksums |
| `src/lib/auto-backup.ts`, `storage-tools.ts` | Automatic backups to a folder; largest items and image compression |
| `src/lib/privacy.ts`, `crypto.ts` | The app lock; encryption for protected backups |
| `src/lib/flashcards.ts`, `review.ts`, `digest.ts` | Review: SM-2, On this day, weekly digest |
| `src/routes/` | One file per screen (TanStack Router) |
| `src/styles.css` | Design tokens, type scale, motion |
| `src/test/` | Tests |

`AGENTS.md` lists the project rules in more detail; please read it before a larger change.

## Code style

- TypeScript is strict. Avoid `any` and non-null assertions outside tests.
- Style with the tokens and utilities in `src/styles.css`. One accent colour, no shadows, no
  gradients, no hard-coded colours in components.
- Animations use the keyframes in `src/styles.css`, move only `transform` and `opacity`, and
  must stop under `prefers-reduced-motion`.
- Every interactive element needs a visible focus state, an accessible name and a 44px target
  on touch screens. Check new screens at 375px wide and with the keyboard alone.
- A rule that decides what the app stores, computes or sends gets a small test.

## Pull requests

- One change per pull request, with a short description of what the user can now do.
- Run `bun run test` and `bun run build` first.
- `relay/worker.js` must stay one file with no dependencies that can be pasted into the
  Cloudflare dashboard, must never log, and may only forward `Authorization` and `Content-Type`.
  If you touch it, say so: people have to paste the new version themselves.
- If you change what a backup contains, keep older backups restorable and bump `BACKUP_FORMAT`.

## Reporting a problem

Open an issue with what you did, what you expected and what happened. Please remove anything
personal from screenshots and never paste a key.
