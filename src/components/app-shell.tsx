import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BarChart3,
  BookOpen,
  Command as CommandIcon,
  FolderTree,
  HardDrive,
  Highlighter,
  Home,
  Inbox,
  Layers,
  Library,
  ListTodo,
  MessageCircleQuestion,
  Plus,
  Search,
  Settings,
  Trash2,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { toast } from "sonner";

import { PullRefresh } from "@/components/pull-refresh";
import { BackupReminder } from "@/components/backup-reminder";
import { CaptureDialog } from "@/components/capture-dialog";
import { CommandPalette } from "@/components/command-palette";
import { DuplicateDialog } from "@/components/duplicate-dialog";
import { EmbedStatus } from "@/components/embed-status";
import { OutOfNeurons } from "@/components/out-of-neurons";
import { SidebarViews } from "@/components/saved-views";
import { ShortcutSheet } from "@/components/shortcut-sheet";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { useUi } from "@/components/ui-state";
import { dialogOpen, isTyping } from "@/hooks/use-hotkeys";
import { applyAppearance, getAppearance } from "@/lib/appearance";
import { initAutoBackup } from "@/lib/auto-backup";
import { db } from "@/lib/db";
import { duplicatePrompt, mergeItems } from "@/lib/duplicates";
import { initEmbeddings } from "@/lib/embed/engine";
import { initEnrichment } from "@/lib/enrich";
import { onItemEvent } from "@/lib/events";
import { maybeWriteDigest } from "@/lib/digest";
import { briefSummary, takeBriefToAnnounce } from "@/lib/brief";
import { initExtensionBridge } from "@/lib/clip";
import { initFacts } from "@/lib/facts";
import { maybeWriteRecap } from "@/lib/insights";
import { deleteItem, emptyExpiredTrash, ensureTodayJournal, requestPersistenceOnce } from "@/lib/items";
import { describeDue, notify, takeUnannounced } from "@/lib/reminders";
import { cleanSearch, type LibrarySearch } from "@/lib/library-search";
import { registerOfflineSupport } from "@/lib/pwa";
import { initLinking } from "@/lib/links";
import { initProcessing } from "@/lib/process";
import { initSearch } from "@/lib/search";
import { cn } from "@/lib/utils";

type NavTo = "/" | "/ask" | "/inbox" | "/library" | "/collections" | "/tasks" | "/review" | "/graph" | "/highlights" | "/insights" | "/trash" | "/settings";

const NAV: { to: NavTo; label: string; icon: LucideIcon }[] = [
  { to: "/", label: "Home", icon: Home },
  { to: "/ask", label: "Ask", icon: MessageCircleQuestion },
  { to: "/inbox", label: "Inbox", icon: Inbox },
  { to: "/library", label: "Library", icon: Library },
  { to: "/collections", label: "Collections", icon: FolderTree },
  { to: "/tasks", label: "Tasks", icon: ListTodo },
  { to: "/review", label: "Review", icon: Layers },
  { to: "/graph", label: "Graph", icon: Waypoints },
  { to: "/highlights", label: "Highlights", icon: Highlighter },
  { to: "/insights", label: "Insights", icon: BarChart3 },
  { to: "/settings", label: "Settings", icon: Settings },
];

function useInboxCount(): number {
  return (
    useLiveQuery(
      () =>
        db.items
          .where("status")
          .equals("inbox")
          .filter((item) => item.deletedAt === null)
          .count(),
      [],
    ) ?? 0
  );
}

function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" className="size-6 shrink-0" aria-hidden>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <circle cx="16" cy="16" r="7" fill="none" stroke="white" strokeWidth="2.5" />
      <circle cx="16" cy="16" r="2.5" fill="white" />
    </svg>
  );
}

function Sidebar({ inboxCount, onJournal }: { inboxCount: number; onJournal: () => void }) {
  const itemClass =
    "pressable flex min-h-9 pointer-coarse:min-h-11 items-center gap-3 rounded-sm px-2.5 text-caption text-foreground transition-colors hover:bg-accent active:scale-[0.98]";
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-52 flex-col overflow-y-auto border-r border-border px-2.5 py-3 md:flex">
      <Link to="/" className="flex min-h-9 pointer-coarse:min-h-11 items-center gap-3 rounded-sm px-3">
        <BrandMark />
        <span className="text-body-strong">Second Brain</span>
      </Link>
      <nav aria-label="Main" className="stagger mt-3 flex flex-col gap-0.5">
        {NAV.slice(0, 10).map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            activeOptions={{ exact: to === "/" }}
            activeProps={{ className: "bg-accent font-semibold", "aria-current": "page" }}
            className={itemClass}
          >
            <Icon className="size-4" aria-hidden />
            <span className="flex-1">{label}</span>
            {to === "/inbox" && inboxCount > 0 ? (
              <span className="text-fine text-muted-foreground" aria-label={`${inboxCount} in Inbox`}>
                {inboxCount}
              </span>
            ) : null}
          </Link>
        ))}
        <button type="button" onClick={onJournal} className={cn(itemClass, "text-left")}>
          <BookOpen className="size-4" aria-hidden />
          <span className="flex-1">Today's journal</span>
        </button>
      </nav>
      <SidebarViews itemClass={itemClass} />
      <div className="mt-auto flex flex-col gap-0.5 pt-3">
        <Link to="/trash" activeProps={{ className: "bg-accent font-semibold", "aria-current": "page" }} className={itemClass}>
          <Trash2 className="size-4" aria-hidden />
          Trash
        </Link>
        <Link
          to="/settings"
          activeProps={{ className: "bg-accent font-semibold", "aria-current": "page" }}
          className={itemClass}
        >
          <Settings className="size-4" aria-hidden />
          Settings
        </Link>
        <p className="flex items-center gap-2 px-3 py-2 text-fine text-muted-foreground">
          <HardDrive className="size-3.5 shrink-0" aria-hidden />
          Stored on this device only
        </p>
      </div>
    </aside>
  );
}

function TabBar({ inboxCount, onCapture }: { inboxCount: number; onCapture: () => void }) {
  const tabClass =
    "pressable flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[10px] leading-none tracking-normal text-muted-foreground";
  const tabs = [NAV[0], NAV[3], null, NAV[1], NAV[2]];
  return (
    <nav
      aria-label="Main"
      className="frosted fixed inset-x-0 bottom-0 z-40 flex items-center border-t border-border px-2 pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((tab) =>
        tab ? (
          <Link
            key={tab.to}
            to={tab.to}
            activeOptions={{ exact: tab.to === "/" }}
            activeProps={{ className: "text-primary", "aria-current": "page" }}
            className={tabClass}
          >
            <span className="relative">
              <tab.icon className="size-[22px]" aria-hidden />
              {tab.to === "/inbox" && inboxCount > 0 ? (
                <span className="absolute -top-1 -right-2.5 min-w-4 rounded-full bg-primary px-1 py-0.5 text-center text-[10px] leading-none text-primary-foreground">
                  {inboxCount > 99 ? "99+" : inboxCount}
                </span>
              ) : null}
            </span>
            {tab.label}
          </Link>
        ) : (
          <div key="capture" className="flex flex-1 justify-center">
            <button
              type="button"
              aria-label="Quick capture"
              onClick={onCapture}
              className="pressable inline-flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground"
            >
              <Plus className="size-[22px]" aria-hidden />
            </button>
          </div>
        ),
      )}
    </nav>
  );
}

function TopBar({ searchRef }: { searchRef: React.RefObject<HTMLInputElement | null> }) {
  const { setCaptureOpen, setPaletteOpen } = useUi();
  const navigate = useNavigate();
  const location = useRouterState({ select: (state) => state.location });
  const onLibrary = location.pathname === "/library";
  const current: LibrarySearch = onLibrary ? (location.search as LibrarySearch) : {};

  return (
    <header className="frosted sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-border px-3 md:px-5">
      <div className="relative min-w-0 flex-1 md:max-w-xl">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          ref={searchRef}
          type="search"
          aria-label="Search your brain"
          placeholder="Search"
          value={current.q ?? ""}
          className="field-pill h-9 min-h-0 w-full py-0 pl-9 pointer-coarse:h-10"
          onChange={(event) =>
            void navigate({
              to: "/library",
              search: cleanSearch({ ...current, q: event.target.value }),
              replace: onLibrary,
            })
          }
        />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-2">
        <EmbedStatus />
        <Button asChild variant="ghost" size="icon" className="md:hidden">
          <Link to="/settings" aria-label="Settings">
            <Settings aria-hidden />
          </Link>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Open command palette"
          onClick={() => setPaletteOpen(true)}
        >
          <CommandIcon aria-hidden />
        </Button>
        <Button className="hidden md:inline-flex" onClick={() => setCaptureOpen(true)}>
          <Plus aria-hidden />
          Capture
        </Button>
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { setCaptureOpen, setPaletteOpen, setShortcutsOpen } = useUi();
  const navigate = useNavigate();
  const inboxCount = useInboxCount();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchRef = useRef<HTMLInputElement>(null);
  const pendingGo = useRef(0);

  const openJournal = () =>
    void ensureTodayJournal()
      .then((item) => navigate({ to: "/item/$id", params: { id: item.id } }))
      .catch(() =>
        toast("Today's journal isn't available", {
          description: "Your browser didn't allow saving just now. Please try again.",
        }),
      );
  const openJournalRef = useRef(openJournal);
  openJournalRef.current = openJournal;

  // First-run work: none of it blocks the screen.
  useEffect(() => {
    void getAppearance().then(applyAppearance).catch(() => undefined);
    void initSearch();
    // Trash (feature 16): what has waited 30 days is removed for good.
    void emptyExpiredTrash().catch(() => undefined);
    // Pages handed over by the browser extension (feature 23).
    const stopBridge = initExtensionBridge((result) =>
      toast(result.merged ? "Article added to your saved link" : "Saved from your browser", {
        description: result.title,
        action: { label: "Open", onClick: () => void navigate({ to: "/item/$id", params: { id: result.id } }) },
      }),
    );
    // Reminders (feature 20): ring once when their time comes, while the app is open.
    const ring = () =>
      void takeUnannounced()
        .then((due) => {
          for (const { reminder, item } of due) {
            const open = () => void navigate({ to: "/item/$id", params: { id: item.id } });
            toast("Reminder", {
              description: `${item.title || "Untitled"} · ${describeDue(reminder.dueAt).toLowerCase()}`,
              duration: 20_000,
              action: { label: "Open", onClick: open },
            });
            notify("Reminder", item.title || "Untitled", open);
          }
        })
        .then(() => takeBriefToAnnounce())
        .then((brief) => {
          // Morning brief (feature 9) at the time chosen in Settings, once a day, while the app is open.
          if (!brief) return;
          const summary = briefSummary(brief);
          if (!notify("Your morning brief", summary, () => void navigate({ to: "/" }))) {
            toast("Your morning brief", { description: summary, duration: 15_000, action: { label: "Open", onClick: () => void navigate({ to: "/" }) } });
          }
        })
        .catch(() => undefined);
    const reminderStart = setTimeout(ring, 2500);
    const reminderTimer = setInterval(ring, 30_000);
    void ensureTodayJournal().catch(() => undefined);
    void requestPersistenceOnce().catch(() => undefined);
    void initEmbeddings().catch(() => undefined);
    initEnrichment();
    initLinking();
    initProcessing();
    initFacts();
    // After startup has settled: write the automatic backup when one is due.
    const backupTimer = setTimeout(() => void initAutoBackup().catch(() => undefined), 3000);
    // A fresh capture that means the same as an older item (feature 19, found after embedding).
    const stopDuplicates = onItemEvent("duplicate", ({ newId, existingId }) => {
      void db.items.get(existingId).then((existing) => {
        if (!existing || existing.deletedAt !== null || duplicatePrompt.get()) return;
        duplicatePrompt.set({
          existing,
          onKeepBoth: () => undefined,
          onMerge: () => void mergeItems(existingId, newId),
          onCancel: () => void deleteItem(newId),
        });
      });
    });
    // Weekly digest (feature 38): after the first open of a new week, once startup has settled.
    const digestTimer = setTimeout(() => {
      void maybeWriteDigest().then((digest) => {
        if (!digest) return;
        toast("Your weekly digest is ready", {
          description: digest.title,
          action: { label: "Open", onClick: () => void navigate({ to: "/item/$id", params: { id: digest.id } }) },
        });
      });
      // Monthly recap (feature 22): on the first open of a new month.
      void maybeWriteRecap().then((recap) => {
        if (!recap) return;
        toast("Your monthly recap is ready", {
          description: recap.title,
          action: { label: "Open", onClick: () => void navigate({ to: "/item/$id", params: { id: recap.id } }) },
        });
      });
    }, 4000);
    void registerOfflineSupport(() =>
      toast("Update available", {
        description: "A newer version is ready.",
        duration: Infinity,
        action: { label: "Reload", onClick: () => window.location.reload() },
      }),
    );
    return () => {
      clearTimeout(digestTimer);
      clearTimeout(reminderStart);
      clearInterval(reminderTimer);
      stopBridge();
      clearTimeout(backupTimer);
      stopDuplicates();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global shortcuts (feature 50). Runs in the capture phase so screens see handled keys as done.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (mod && event.shiftKey && event.code === "Space") {
        event.preventDefault();
        setCaptureOpen(true);
        return;
      }
      // An open link suggestion list handles Escape itself.
      if (event.key === "Escape" && (event.target as HTMLElement).dataset?.["suggesting"]) return;
      if (event.key === "Escape" && isTyping(event.target) && !dialogOpen()) {
        (event.target as HTMLElement).blur();
        event.preventDefault();
        return;
      }
      if (mod || event.altKey || isTyping(event.target) || dialogOpen()) return;

      const key = event.key.toLowerCase();
      if (Date.now() - pendingGo.current < 1200) {
        pendingGo.current = 0;
        const routes: Record<string, NavTo> = {
          h: "/",
          a: "/ask",
          i: "/inbox",
          l: "/library",
          c: "/collections",
          t: "/tasks",
          r: "/review",
          g: "/graph",
          s: "/settings",
        };
        const to = routes[key];
        if (to) {
          event.preventDefault();
          void navigate({ to });
          return;
        }
        if (key === "j") {
          event.preventDefault();
          openJournalRef.current();
          return;
        }
      }
      if (key === "g") {
        pendingGo.current = Date.now();
        event.preventDefault();
      } else if (key === "c") {
        event.preventDefault();
        setCaptureOpen(true);
      } else if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [navigate, setCaptureOpen, setPaletteOpen, setShortcutsOpen]);

  return (
    <div className="min-h-dvh md:pl-52">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Skip to content
      </a>
      <Sidebar inboxCount={inboxCount} onJournal={openJournal} />
      <TopBar searchRef={searchRef} />
      <main
        id="main"
        className="mx-auto w-full max-w-[920px] px-4 pt-5 pb-28 md:px-6 md:pt-6 md:pb-14"
      >
        <BackupReminder />
        {/* Each screen eases in; the key restarts it on navigation. */}
        <div key={pathname} className="animate-rise">
          <PullRefresh>{children}</PullRefresh>
        </div>
      </main>
      <TabBar inboxCount={inboxCount} onCapture={() => setCaptureOpen(true)} />
      <CaptureDialog />
      <CommandPalette />
      <OutOfNeurons />
      <DuplicateDialog />
      <ShortcutSheet />
      <Toaster position="bottom-center" offset={24} mobileOffset={88} />
    </div>
  );
}
