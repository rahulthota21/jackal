import { FolderOpen, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { describeImport } from "@/lib/files";
import { filesToEntries, importEntries, zipToEntries, type ImportEntry } from "@/lib/import";

/** Import (features 9 and 44): notes, vaults, Notion exports, chat exports and this app's own backup. */
export function ImportSettings() {
  const [groupByDay, setGroupByDay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const run = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setStatus("Reading…");
    try {
      const entries: ImportEntry[] = [];
      for (const file of files) {
        if (/\.zip$/i.test(file.name)) entries.push(...(await zipToEntries(file)));
        else entries.push(...filesToEntries([file]));
      }
      if (entries.some((entry) => entry.path === "manifest.json") && entries.some((entry) => /^data\/|^manifest\.enc$/.test(entry.path))) {
        setStatus("That is a full backup. Bring it in with Restore, under Backup & move, further up this page.");
        return;
      }
      const result = await importEntries(entries, {
        groupByDay,
        onProgress: (done, total) => setStatus(`Importing ${done} of ${total}…`),
      });
      setStatus(
        result.created + result.skipped === 0
          ? "Nothing to import was found in there. Markdown notes, WhatsApp .txt exports and Telegram JSON exports are understood."
          : `Done. ${describeImport(result)}.`,
      );
    } catch {
      setStatus("That couldn't be read. Nothing was changed. If it is a zip, check that it opens on your device.");
    } finally {
      setBusy(false);
    }
  };

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    void run(files);
  };

  return (
    <div className="grid gap-4">
      <ul className="list-disc space-y-1 pl-5 text-caption text-muted-foreground">
        <li>Markdown files, a folder of them, or a zip. Folders become collections.</li>
        <li>An Obsidian vault: [[links]] and #tags are kept.</li>
        <li>A Notion export zip (Markdown &amp; CSV format). Page links are kept.</li>
        <li>A WhatsApp chat export (.txt or its zip) or a Telegram export (result.json).</li>
        <li>A Second Brain readable export zip. (A full backup goes through Restore, above.)</li>
      </ul>
      <label className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-3 text-body">
        <input
          type="checkbox"
          className="size-[18px] shrink-0 accent-primary"
          checked={groupByDay}
          onChange={(event) => setGroupByDay(event.target.checked)}
        />
        Group chat messages by day instead of one item per message
      </label>
      <input ref={fileInput} type="file" multiple hidden accept=".md,.markdown,.txt,.json,.zip" onChange={onPick} />
      <input ref={folderInput} type="file" multiple hidden onChange={onPick} {...({ webkitdirectory: "" } as object)} />
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy} onClick={() => fileInput.current?.click()}>
          <Upload aria-hidden />
          Choose files
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => folderInput.current?.click()}>
          <FolderOpen aria-hidden />
          Choose a folder
        </Button>
      </div>
      {status ? (
        <p className="text-caption text-muted-foreground" role="status">
          {status}
        </p>
      ) : null}
    </div>
  );
}

/** The bookmarklet (feature 10): a link the user drags to the bookmarks bar. */
export function BookmarkletSettings() {
  const link = useRef<HTMLAnchorElement>(null);
  const code = `javascript:(function(){var s=window.getSelection?String(window.getSelection()):'';window.open('${window.location.origin}/capture?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&selection='+encodeURIComponent(s.slice(0,4000)),'secondbrain','width=480,height=680');})();`;
  const [copied, setCopied] = useState(false);

  // Set directly on the element: React refuses to render javascript: addresses.
  useEffect(() => {
    link.current?.setAttribute("href", code);
  }, [code]);

  return (
    <div className="grid gap-4">
      <p className="text-body text-muted-foreground">
        Drag this button to your bookmarks bar. On any page, select some text if you like, then click the
        bookmark: a small window opens with the page ready to save.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <a
          ref={link}
          draggable
          onClick={(event) => event.preventDefault()}
          className="pressable inline-flex min-h-9 pointer-coarse:min-h-11 cursor-grab items-center rounded-full border border-primary px-[22px] text-body text-primary"
        >
          Save to Second Brain
        </a>
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            void navigator.clipboard.writeText(code).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? "Copied" : "Copy the code instead"}
        </Button>
      </div>
      <p className="text-caption text-muted-foreground">
        The bookmark saves into the app at {window.location.origin}, in this browser.
      </p>
    </div>
  );
}
