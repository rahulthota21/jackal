import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { describeFailure, type ProviderStatus } from "@/lib/ai/chat";
import { neurons } from "@/lib/neurons";
import { useStore } from "@/lib/store";

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, "0")} s`;
  return `${s} s`;
}

function retryText(status: ProviderStatus, now: number): string {
  if (status.kind === "invalid") return "Needs a new key";
  if (status.kind === "offline") return "When you're back online";
  if (status.retryAt && status.retryAt > now) return `Ready in ${formatCountdown(status.retryAt - now)}`;
  return "Can be retried now";
}

/** "You're out of neurons." (spec §8): calm, centered, never shows raw errors. */
export function OutOfNeurons() {
  const state = useStore(neurons);
  const navigate = useNavigate();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!state) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state]);

  const close = () => neurons.set(null);
  const waits = (state?.statuses ?? [])
    .map((status) => status.retryAt)
    .filter((at): at is number => at !== null && at > now);
  const earliest = waits.length > 0 ? Math.min(...waits) : null;

  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>You're out of neurons.</DialogTitle>
          <DialogDescription className="text-body">
            Every AI provider is resting right now — free limits reached or unreachable. Your notes
            are safe, and search still works.
          </DialogDescription>
        </DialogHeader>

        <ul aria-label="Providers" className="overflow-hidden rounded-md border border-border">
          {(state?.statuses ?? []).map((status, index) => (
            <li
              key={status.id}
              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 ${index > 0 ? "border-t border-border" : ""}`}
            >
              <div className="min-w-0">
                <p className="truncate text-caption-strong">{status.name}</p>
                <p className="text-fine text-muted-foreground">{describeFailure(status.kind)}</p>
              </div>
              <p className="shrink-0 text-fine text-muted-foreground">{retryText(status, now)}</p>
            </li>
          ))}
        </ul>

        <p className="text-caption text-muted-foreground" aria-live="off">
          {earliest ? (
            <>
              Earliest retry in{" "}
              <span className="text-caption-strong text-foreground" data-testid="neurons-countdown">
                {formatCountdown(earliest - now)}
              </span>
            </>
          ) : (
            "You can retry whenever you like."
          )}
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => {
              const retry = state?.onRetry;
              close();
              retry?.();
            }}
          >
            Retry now
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              const show = state?.onShowNotes;
              close();
              if (show) show();
              else void navigate({ to: "/library" });
            }}
          >
            Show matching notes
          </Button>
        </div>
        <Link to="/settings" hash="ai" onClick={close} className="text-caption text-primary">
          Manage API keys
        </Link>
      </DialogContent>
    </Dialog>
  );
}
