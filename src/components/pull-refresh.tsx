import { useRef, type ReactNode } from "react";
import { toast } from "sonner";
import { isRefreshPull } from "@/lib/gestures";
import { reindexAll } from "@/lib/items";

/** Touch-only pull to refresh local lists. No network call. */
export function PullRefresh({ children }: { children: ReactNode }) {
  const start = useRef<{ x: number; y: number; top: boolean } | null>(null);
  return <div data-testid="pull-refresh" onTouchStart={e => { const t = e.touches[0]; if (t) start.current = { x: t.clientX, y: t.clientY, top: window.scrollY <= 2 }; }} onTouchEnd={e => { const t = e.changedTouches[0]; const a = start.current; start.current = null; if (t && a && isRefreshPull(t.clientX - a.x, t.clientY - a.y, a.top)) void reindexAll().then(() => toast("Up to date", { description: "Your local lists are refreshed." })); }}>{children}</div>;
}
