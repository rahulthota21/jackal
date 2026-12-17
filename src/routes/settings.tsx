import { createFileRoute } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

import { AppearanceSettings } from "@/components/appearance-settings";
import { AiProviders } from "@/components/ai-providers";
import { AutoBackupSettings, CreateBackup, RestoreBackup } from "@/components/backup-settings";
import { ExtensionSettings } from "@/components/extension-settings";
import { BookmarkletSettings, ImportSettings } from "@/components/import-settings";
import { TemplateSettings } from "@/components/template-menu";
import { LockSettings } from "@/components/lock-settings";
import { BriefSettings } from "@/components/morning-brief";
import { RelaySettings } from "@/components/relay-settings";
import { Section } from "@/components/settings-section";
import { StorageSettings } from "@/components/storage-settings";
import { ShortcutList } from "@/components/shortcut-sheet";
import { Button } from "@/components/ui/button";
import { exportEverything } from "@/lib/actions";
import { db, getSetting, setSetting } from "@/lib/db";
import { embedStatus, rebuildEmbeddings } from "@/lib/embed/engine";
import { useStore } from "@/lib/store";
import { useTheme, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings · Second Brain" },
      { name: "description", content: "Theme, AI providers, backup, storage and keyboard shortcuts." },
      { property: "og:title", content: "Settings · Second Brain" },
      { property: "og:description", content: "Theme, AI providers, backup, storage and keyboard shortcuts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function SettingsPage() {
  const [theme, setTheme] = useTheme();
  const [exporting, setExporting] = useState(false);
  const itemCount = useLiveQuery(
    () => db.items.filter((item) => item.deletedAt === null).count(),
    [],
  );
  const embed = useStore(embedStatus);
  const successSound = useLiveQuery(() => getSetting("successSound", false), []) ?? false;
  const autoEnrich = useLiveQuery(() => getSetting("autoEnrich", true), []) ?? true;
  const autoFacts = useLiveQuery(() => getSetting("autoFacts", true), []) ?? true;
  const factCount = useLiveQuery(() => db.facts.count(), []);

  // "Manage API keys" links here with #ai; the page renders after the browser's own jump.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

  const runExport = async () => {
    setExporting(true);
    await exportEverything();
    setExporting(false);
  };

  return (
    <div>
      <h1 className="text-title">Settings</h1>
      <div className="mt-4 flex flex-col gap-3">
        <Section title="Appearance" description="Choose how Second Brain looks on this device.">
          <div role="radiogroup" aria-label="Theme" className="flex flex-wrap gap-3">
            {THEMES.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                onClick={() => setTheme(value)}
                className={cn(
                  "pressable inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-2 rounded-full border bg-card px-4 text-caption",
                  theme === value
                    ? "border-2 border-ring px-[15px] font-semibold"
                    : "border-border",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <AppearanceSettings />
          <label className="mt-3 flex min-h-11 items-center gap-3 text-caption"><input type="checkbox" className="size-[18px] accent-primary" checked={successSound} onChange={e => void setSetting("successSound", e.target.checked)}/>Soft success chime (off by default)</label>
        </Section>

        <Section
          id="ai"
          title="AI providers"
          description="Bring your own free keys. Ask, auto-tagging and summaries use the first provider that answers."
        >
          <AiProviders />
          <RelaySettings />
          <label className="mt-3 flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-3 border-t border-border pt-4 text-body">
            <input
              type="checkbox"
              role="switch"
              className="size-[18px] shrink-0 accent-primary"
              checked={autoEnrich}
              onChange={(event) => void setSetting("autoEnrich", event.target.checked)}
            />
            <span>
              Tag new captures and summarize long ones automatically
              <span className="block text-caption text-muted-foreground">
                Uses one request per capture. Tags you add yourself are never replaced.
              </span>
            </span>
          </label>
          <label className="mt-3 flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-3 border-t border-border pt-4 text-body">
            <input
              type="checkbox"
              role="switch"
              className="size-[18px] shrink-0 accent-primary"
              checked={autoFacts}
              onChange={(event) => void setSetting("autoFacts", event.target.checked)}
            />
            <span>
              Collect facts from your notes in the background
              <span className="block text-caption text-muted-foreground">
                People, projects, places, amounts, dates and the like, so Ask can answer “how many” and “list all”. One request per new or changed
                note, a few at a time. {factCount ? `${factCount.toLocaleString()} facts collected so far.` : "None collected yet."}
              </span>
            </span>
          </label>
        </Section>

        <Section id="brief" title="Morning brief" description="A card on Home on the first open of each day: reminders, cards due, open tasks, yesterday's captures and On this day.">
          <BriefSettings />
        </Section>

        <Section
          title="Smart search"
          description="Finds items by meaning, not just matching words. It runs on this device; nothing is sent anywhere."
        >
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            <div>
              <dt className="text-fine text-muted-foreground">Search model</dt>
              <dd className="mt-1 text-body" data-testid="model-status">
                {embed.modelReady
                  ? "Ready"
                  : embed.phase === "loading"
                    ? `Downloading${embed.progress !== null ? ` ${Math.round(embed.progress * 100)}%` : "…"}`
                    : embed.phase === "unavailable"
                      ? "Couldn't be downloaded. It will try again when you're online."
                      : embed.indexed > 0
                        ? "Downloaded. Starts when you search or save."
                        : "Downloads the first time it's needed (about 25 MB, kept by the browser)"}
              </dd>
            </div>
            <div>
              <dt className="text-fine text-muted-foreground">Items indexed by meaning</dt>
              <dd className="mt-1 text-body" data-testid="indexed-count">
                {embed.indexed}
                {itemCount !== undefined ? ` of ${itemCount}` : ""}
              </dd>
            </div>
          </dl>
          <div className="mt-3">
            <Button variant="outline" disabled={embed.phase === "indexing" || embed.phase === "loading"} onClick={() => void rebuildEmbeddings()}>
              Rebuild the index
            </Button>
          </div>
        </Section>

        <Section
          id="backup"
          title="Backup & move"
          description="Everything lives only in this browser. A backup is your safety copy, and how you move to another device."
        >
          <div className="grid gap-5">
            <div>
              <h3 className="mb-2 text-body-strong">Create full backup</h3>
              <CreateBackup />
            </div>
            <div className="border-t border-border pt-4">
              <h3 className="mb-2 text-body-strong">Restore, or merge from another device</h3>
              <RestoreBackup />
            </div>
            <div className="border-t border-border pt-4" id="auto-backup">
              <h3 className="mb-2 text-body-strong">Automatic backup</h3>
              <AutoBackupSettings />
            </div>
          </div>
        </Section>

        <Section
          id="storage"
          title="Storage"
          description="Everything is saved in this browser, on this device. No account, no server."
        >
          <StorageSettings />
        </Section>

        <Section id="lock" title="App lock" description="Optional. Ask for a PIN or passphrase before the app opens.">
          <LockSettings />
        </Section>

        <Section
          title="Readable export"
          description="One zip with a Markdown file for every item, your original files and the data as JSON, to read or use in other apps. To restore into this app, use a full backup instead."
        >
          <Button onClick={() => void runExport()} disabled={exporting}>
            <Download aria-hidden />
            {exporting ? "Preparing…" : "Export everything"}
          </Button>
        </Section>

        <Section
          id="import"
          title="Import"
          description="Bring in notes and chats from other places. Nothing leaves this device."
        >
          <ImportSettings />
        </Section>

        <Section
          id="templates"
          title="Templates"
          description="Starting points for new notes. Pick one from the capture box or the command palette; save your own from any note's More menu."
        >
          <TemplateSettings />
        </Section>

        <Section
          id="extension"
          title="Browser extension"
          description="For Chrome and Edge: save the page you're on, with its article text and picture, or just the text you selected."
        >
          <ExtensionSettings />
        </Section>

        <Section id="bookmarklet" title="Bookmarklet" description="Save the page you're on from any browser tab.">
          <BookmarkletSettings />
        </Section>

        <Section
          title="Keyboard shortcuts"
          description="Press ? anywhere to see this list. Shortcuts pause while you are typing."
        >
          <ShortcutList />
        </Section>
      </div>
    </div>
  );
}
