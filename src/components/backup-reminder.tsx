import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { autoBackup, backupToFolderNow, reminderDays, snoozeReminder } from "@/lib/auto-backup";
import { useStore } from "@/lib/store";

/** A quiet line above the page: a backup is overdue, or the backup folder needs allowing again. */
export function BackupReminder() {
  const state = useStore(autoBackup);
  const days = useLiveQuery(() => reminderDays(), [state.lastAt, state.folder]);
  const [busy, setBusy] = useState(false);

  if (state.needsPermission && state.folder) {
    return (
      <div className="surface-card mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3" role="status" data-testid="backup-permission">
        <p className="text-caption">A backup is due. The browser needs your OK to write to "{state.folder}" again.</p>
        <Button size="sm" disabled={busy} onClick={() => (setBusy(true), void backupToFolderNow().finally(() => setBusy(false)))}>
          {busy ? "Backing up…" : "Allow and back up"}
        </Button>
      </div>
    );
  }
  if (!days) return null;
  return (
    <div className="surface-card mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3" role="status" data-testid="backup-reminder">
      <p className="text-caption">
        It has been {days} days without a backup. Everything lives only in this browser, so a copy is worth a minute.
      </p>
      <div className="flex shrink-0 gap-1">
        <Button asChild size="sm">
          <Link to="/settings" hash="backup">
            Back up
          </Link>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void snoozeReminder()}>
          Later
        </Button>
      </div>
    </div>
  );
}
