import { Loader } from "lucide-react";

import { embedStatus } from "@/lib/embed/engine";
import { useStore } from "@/lib/store";

/** The small progress indicator for background indexing (spec §12, Phase 2). */
export function EmbedStatus() {
  const status = useStore(embedStatus);
  if (status.phase === "idle" || status.phase === "unavailable" || status.total === 0) return null;

  const label =
    status.phase === "loading"
      ? status.progress !== null
        ? `Getting search model ${Math.round(status.progress * 100)}%`
        : "Starting search model"
      : `Indexing ${Math.min(status.done + 1, status.total)} of ${status.total}`;

  return (
    <p
      role="status"
      className="hidden shrink-0 items-center gap-1.5 text-fine text-muted-foreground sm:flex"
      data-testid="embed-status"
    >
      <Loader className="size-3.5 motion-safe:animate-spin" aria-hidden />
      {label}
    </p>
  );
}
