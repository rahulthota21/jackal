import { useNavigate } from "@tanstack/react-router";
import {
  BarChart3,
  BookOpen,
  Download,
  FolderTree,
  Home,
  Inbox,
  Keyboard,
  Library,
  Layers,
  ListTodo,
  HardDrive,
  Highlighter,
  LayoutTemplate,
  Trash2,
  Lock,
  MessageCircleQuestion,
  RefreshCw,
  Upload,
  Waypoints,
  Monitor,
  Moon,
  Plus,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useUi } from "@/components/ui-state";
import { exportEverything } from "@/lib/actions";
import { useLiveQuery } from "dexie-react-hooks";

import { db, type Item } from "@/lib/db";
import { searchHighlights, type HighlightWithItem } from "@/lib/highlights";
import { createFromTemplate, listTemplates } from "@/lib/templates";
import { TYPE_META } from "@/lib/item-meta";
import { ensureTodayJournal } from "@/lib/items";
import { lockNow, privacy } from "@/lib/privacy";
import { searchIds, searchVersion, subscribeSearch } from "@/lib/search";
import { setTheme } from "@/lib/theme";

interface Action {
  id: string;
  label: string;
  keywords: string;
  icon: LucideIcon;
  hint?: string;
  run: () => void;
}

/** Command palette (feature 26): search items, go anywhere, run any action. */
export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, setCaptureOpen, setShortcutsOpen } = useUi();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Item[]>([]);
  const navigate = useNavigate();
  const version = useSyncExternalStore(subscribeSearch, searchVersion, () => 0);

  useEffect(() => {
    if (!paletteOpen) setQuery("");
  }, [paletteOpen]);

  useEffect(() => {
    let cancelled = false;
    const ids = searchIds(query).slice(0, 8);
    if (ids.length === 0) {
      setResults([]);
      return;
    }
    void db.items.bulkGet(ids).then((rows) => {
      if (!cancelled) setResults(rows.filter((row): row is Item => !!row && row.deletedAt === null));
    });
    return () => {
      cancelled = true;
    };
  }, [query, version]);

  // Highlights whose words or comment match (feature 19).
  const [marks, setMarks] = useState<HighlightWithItem[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (query.trim().length < 2) {
      setMarks([]);
      return;
    }
    void searchHighlights(query, 5).then((rows) => {
      if (!cancelled) setMarks(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [query]);

  const templates = useLiveQuery(() => listTemplates(), []);

  const actions = useMemo<Action[]>(
    () => [
      { id: "capture", label: "New capture", keywords: "add create note quick", icon: Plus, hint: "C", run: () => setCaptureOpen(true) },
      ...(templates ?? []).map((template) => ({
        id: `template-${template.id}`,
        label: `New from template: ${template.name}`,
        keywords: "template new note create start",
        icon: LayoutTemplate,
        run: () => void createFromTemplate(template).then((item) => navigate({ to: "/item/$id", params: { id: item.id } })),
      })),
      { id: "highlights", label: "Go to Highlights", keywords: "highlight marked quotes comments", icon: Highlighter, run: () => void navigate({ to: "/highlights" }) },
      { id: "insights", label: "Go to Insights", keywords: "stats heatmap counts tags busiest recap", icon: BarChart3, run: () => void navigate({ to: "/insights" }) },
      { id: "trash", label: "Go to Trash", keywords: "deleted restore bin recover", icon: Trash2, run: () => void navigate({ to: "/trash" }) },
      { id: "home", label: "Go to Home", keywords: "start", icon: Home, hint: "G H", run: () => void navigate({ to: "/" }) },
      { id: "inbox", label: "Go to Inbox", keywords: "triage", icon: Inbox, hint: "G I", run: () => void navigate({ to: "/inbox" }) },
      { id: "ask", label: "Ask your brain", keywords: "question answer ai chat", icon: MessageCircleQuestion, hint: "G A", run: () => void navigate({ to: "/ask" }) },
      { id: "keys", label: "Manage AI providers and keys", keywords: "api key groq gemini openrouter nvidia", icon: Settings, run: () => void navigate({ to: "/settings", hash: "ai" }) },
      { id: "library", label: "Go to Library", keywords: "all items browse", icon: Library, hint: "G L", run: () => void navigate({ to: "/library" }) },
      { id: "collections", label: "Go to Collections", keywords: "folders organize", icon: FolderTree, hint: "G C", run: () => void navigate({ to: "/collections" }) },
      {
        id: "journal",
        label: "Open today's journal",
        keywords: "daily diary",
        icon: BookOpen,
        hint: "G J",
        run: () =>
          void ensureTodayJournal().then((item) =>
            navigate({ to: "/item/$id", params: { id: item.id } }),
          ),
      },
      { id: "tasks", label: "Go to Tasks", keywords: "todo checkbox to-do", icon: ListTodo, hint: "G T", run: () => void navigate({ to: "/tasks" }) },
      { id: "review", label: "Go to Review", keywords: "flashcards cards on this day digest study", icon: Layers, hint: "G R", run: () => void navigate({ to: "/review" }) },
      { id: "graph", label: "Go to Graph", keywords: "links connections map network", icon: Waypoints, hint: "G G", run: () => void navigate({ to: "/graph" }) },
      { id: "backup", label: "Back up or restore", keywords: "backup restore move device merge export zip", icon: RefreshCw, run: () => void navigate({ to: "/settings", hash: "backup" }) },
      { id: "storage", label: "Storage and space", keywords: "storage space permanent persist compress images largest", icon: HardDrive, run: () => void navigate({ to: "/settings", hash: "storage" }) },
      { id: "lock", label: "Lock the app", keywords: "pin passphrase privacy", icon: Lock, run: () => (privacy.get().lock === "none" ? void navigate({ to: "/settings", hash: "lock" }) : lockNow()) },
      { id: "import", label: "Import notes or chats", keywords: "obsidian notion markdown whatsapp telegram restore", icon: Upload, run: () => void navigate({ to: "/settings", hash: "import" }) },
      { id: "settings", label: "Go to Settings", keywords: "preferences", icon: Settings, hint: "G S", run: () => void navigate({ to: "/settings" }) },
      { id: "pinned", label: "Show pinned items", keywords: "pin", icon: Library, run: () => void navigate({ to: "/library", search: { show: "pinned" } }) },
      { id: "favorites", label: "Show favorites", keywords: "star favourite", icon: Library, run: () => void navigate({ to: "/library", search: { show: "favorites" } }) },
      { id: "archived", label: "Show archived items", keywords: "archive", icon: Library, run: () => void navigate({ to: "/library", search: { status: "archived" } }) },
      { id: "theme-light", label: "Use light theme", keywords: "appearance mode", icon: Sun, run: () => setTheme("light") },
      { id: "theme-dark", label: "Use dark theme", keywords: "appearance mode night", icon: Moon, run: () => setTheme("dark") },
      { id: "theme-system", label: "Match system theme", keywords: "appearance mode auto", icon: Monitor, run: () => setTheme("system") },
      { id: "export", label: "Export everything", keywords: "backup download zip", icon: Download, run: () => void exportEverything() },
      { id: "shortcuts", label: "Show keyboard shortcuts", keywords: "help keys", icon: Keyboard, hint: "?", run: () => setShortcutsOpen(true) },
    ],
    [navigate, setCaptureOpen, setShortcutsOpen, templates],
  );

  const q = query.trim().toLowerCase();
  const visibleActions = q
    ? actions.filter((action) => {
        // Every word typed must appear, in any order.
        const hay = `${action.label} ${action.keywords}`.toLowerCase();
        return q.split(/\s+/).every((word) => hay.includes(word));
      })
    : actions;

  const run = (fn: () => void) => {
    setPaletteOpen(false);
    fn();
  };

  return (
    <Dialog open={paletteOpen} onOpenChange={setPaletteOpen}>
      <DialogContent className="top-[16%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 [&>button]:hidden">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search your items, go to a screen or run an action.
        </DialogDescription>
        <Command shouldFilter={false} className="bg-card">
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Search or type a command…"
            className="h-[52px] text-body"
          />
          <CommandList className="max-h-[60dvh] p-2">
            <CommandEmpty className="py-10 text-center text-caption text-muted-foreground">
              Nothing matches that yet.
            </CommandEmpty>
            {results.length > 0 ? (
              <CommandGroup heading="Items">
                {results.map((item) => {
                  const Icon = TYPE_META[item.type].icon;
                  return (
                    <CommandItem
                      key={item.id}
                      value={`item-${item.id}`}
                      className="min-h-9 pointer-coarse:min-h-11 rounded-sm text-caption"
                      onSelect={() =>
                        run(() => void navigate({ to: "/item/$id", params: { id: item.id } }))
                      }
                    >
                      <Icon aria-hidden />
                      <span className="truncate">{item.title || "Untitled"}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ) : null}
            {marks.length > 0 ? (
              <CommandGroup heading="Highlights">
                {marks.map(({ highlight, item }) => (
                  <CommandItem
                    key={highlight.id}
                    value={`highlight-${highlight.id}`}
                    className="min-h-9 pointer-coarse:min-h-11 rounded-sm text-caption"
                    onSelect={() => run(() => void navigate({ to: "/read/$id", params: { id: item.id }, search: { h: highlight.id } }))}
                  >
                    <Highlighter aria-hidden />
                    <span className="truncate">{highlight.text}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {visibleActions.length > 0 ? (
              <CommandGroup heading="Actions">
                {visibleActions.map((action) => (
                  <CommandItem
                    key={action.id}
                    value={action.id}
                    className="min-h-9 pointer-coarse:min-h-11 rounded-sm text-caption"
                    onSelect={() => run(action.run)}
                  >
                    <action.icon aria-hidden />
                    <span>{action.label}</span>
                    {action.hint ? (
                      <CommandShortcut className="tracking-normal">
                        <kbd>{action.hint}</kbd>
                      </CommandShortcut>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
