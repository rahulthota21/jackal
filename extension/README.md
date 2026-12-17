# Save to Second Brain (browser extension)

A small Chrome / Edge extension (Manifest V3) that saves the page you're on, or the text you
selected, into your own Second Brain.

**No servers.** The page is read inside its own tab, handed to your Second Brain tab, and stored
in that browser's own storage (IndexedDB). Nothing is uploaded anywhere.

## Install ("Load unpacked")

The extension isn't in the Chrome Web Store, so you load it from this folder:

1. Get the folder onto your computer: either download the zip from your app
   (**Settings → Browser extension → Download the extension**) and unzip it, or use this
   `extension/` folder from the repository.
2. Open `chrome://extensions` (in Edge: `edge://extensions`).
3. Turn on **Developer mode** (top right in Chrome, left side in Edge).
4. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
5. The options page opens. Paste **your app's address** (shown in the app under
   Settings → Browser extension, for example `https://your-app.lovable.app`) and press **Save**.
   The browser asks whether the extension may read and change that one site: choose **Allow**.
   That permission is what lets it hand pages to your app.
6. Optional: pin the extension to the toolbar (puzzle icon → pin).

To update it later, replace the folder's contents and press the reload arrow on the extension's
card in `chrome://extensions`.

## Use

- **Toolbar button** → *Save this page* or *Save selected text*. A checkmark confirms the save.
- **Right-click** a page → *Save page to Second Brain*; right-click selected text →
  *Save selection to Second Brain*. A ✓ appears on the toolbar icon for a moment.
- If Second Brain is open in a tab, the page goes straight there. If it isn't, the extension
  opens `<your app>/capture` in a new tab so the page can be stored, and leaves that tab open.
- Saved pages land in your **Inbox** as links, with the article text ready for reading mode,
  search, highlights and Ask.

## What is captured

| | |
| --- | --- |
| Address | the page's URL |
| Title, description, site name, author | from the page's own tags |
| Preview picture | the page's share image, read by the extension, shrunk to at most 1200 px and stored as a file in your app. Some sites don't allow other pages to read their images; those pages are saved without a picture. |
| Article text | the readable part of the page, found with [Mozilla Readability](https://github.com/mozilla/readability) and kept as plain text with headings, lists, quotes and code |
| Selection | with *Save selected text*, only the words you selected |

## Permissions, and why

- `activeTab`, `scripting`: read the page you asked to save, only when you click.
- `contextMenus`: the right-click entries.
- `storage`: remembers your app's address (in this browser only).
- Your app's address (asked for when you press Save in the options): find your Second Brain
  tab and hand the page to it. The extension asks for no other site.

## Good to know

- If the app is locked (App lock), unlock it first; a locked app can't accept pages.
- Browser pages (`chrome://…`), the extension store and local files can't be read by extensions.
- Saving a page that you had saved before as a bare link fills that link in instead of adding a second item.

## Files

- `manifest.json`: the extension's description and permissions
- `background.js`: right-click entries, finds or opens the app tab, hands the page over
- `extract.js`: reads the page (runs inside the page's tab)
- `vendor/Readability.js`: Mozilla Readability 0.6.0, Apache-2.0 (`vendor/LICENSE-Readability.md`)
- `popup.html`, `popup.js`: the toolbar popup
- `options.html`, `options.js`: where you enter your app's address
- `ui.css`: shared look

After changing anything here, run `bun run pack:extension` in the project root to rebuild the
zip the app offers for download.
