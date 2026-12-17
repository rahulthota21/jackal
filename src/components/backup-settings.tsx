import { CountUp, SuccessMoment } from "@/components/success-moment";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, FolderOpen, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { ProgressLine, Toggle } from "@/components/progress-line";
import { Button } from "@/components/ui/button";
import {
  autoBackup,
  backupToFolderNow,
  chooseBackupFolder,
  noteBackupDone,
  setAutoBackupConfig,
  stopAutoBackup,
  type BackupInterval,
} from "@/lib/auto-backup";
import {
  backupFileName,
  BackupDamagedError,
  createBackup,
  NotEnoughSpaceError,
  openBackup,
  restoreBackup,
  type BackupProgress,
  type BackupResult,
  type OpenedBackup,
  type RestoreMode,
  type RestoreReport,
} from "@/lib/backup";
import { getSetting } from "@/lib/db";
import { deliverFile } from "@/lib/export";
import { formatBytes, formatDate, formatDateTime } from "@/lib/format";
import { TYPE_META } from "@/lib/item-meta";
import { pickZipFile } from "@/lib/save-file";
import { useStore } from "@/lib/store";

const MIN_PASSPHRASE = 8;

function progressLabel(progress: BackupProgress): string {
  switch (progress.phase) {
    case "data":
      return `Packing items: ${progress.done} of ${progress.total}`;
    case "files":
      return `Packing files: ${progress.done} of ${progress.total}`;
    case "check":
      return `Checking the backup: ${progress.done} of ${progress.total}`;
    case "write":
      return `Restoring: ${progress.done} of ${progress.total}`;
    case "verify":
      return `Verifying files: ${progress.done} of ${progress.total}`;
    default:
      return "Rebuilding the search index…";
  }
}

function PassphraseFields({
  value,
  confirm,
  onValue,
  onConfirm,
}: {
  value: string;
  confirm: string;
  onValue: (next: string) => void;
  onConfirm: (next: string) => void;
}) {
  const mismatch = confirm.length > 0 && confirm !== value;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1.5">
        <span className="text-fine text-muted-foreground">Passphrase ({MIN_PASSPHRASE} characters or more)</span>
        <input className="field" type="password" autoComplete="new-password" value={value} onChange={(e) => onValue(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-fine text-muted-foreground">Type it again</span>
        <input className="field" type="password" autoComplete="new-password" value={confirm} aria-invalid={mismatch} onChange={(e) => onConfirm(e.target.value)} />
      </label>
      <p className="text-caption text-muted-foreground sm:col-span-2" role="status">
        {mismatch ? "The two don't match yet. " : ""}
        The passphrase is never saved. Without it, what it protects can't be read again by anyone, including you.
      </p>
    </div>
  );
}

/** "Create full backup": one zip with everything, written piece by piece. */
export function CreateBackup() {
  const lastAt = useStore(autoBackup).lastAt;
  const [includeKeys, setIncludeKeys] = useState(false);
  const [protect, setProtect] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ result: BackupResult; savedAs: string | null } | null>(null);
  const [failed, setFailed] = useState(false);

  const needsPassphrase = includeKeys || protect;
  const passphraseOk = !needsPassphrase || (passphrase.length >= MIN_PASSPHRASE && passphrase === confirm);

  const run = async () => {
    // The file picker has to open straight from the click.
    const picked = await pickZipFile(backupFileName());
    if (picked.kind === "cancelled") return;
    setBusy(true);
    setDone(null);
    setFailed(false);
    const startedAt = performance.now();
    try {
      const result = await createBackup(
        { includeSecrets: includeKeys, protect, ...(needsPassphrase ? { passphrase } : {}), onProgress: setProgress },
        picked.kind === "file" ? picked.writable : null,
      );
      await noteBackupDone();
      setPassphrase("");
      setConfirm("");
      setDone({ result, savedAs: picked.kind === "file" ? picked.name : null });
      // A quick backup downloads by itself; a slow one waits for a click, or the browser may refuse it.
      if (result.blob && performance.now() - startedAt < 1500) void deliverFile(result.blob, result.fileName);
    } catch {
      if (picked.kind === "file") await picked.writable.abort().catch(() => undefined);
      setFailed(true);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const counts = done?.result.manifest.counts;
  return (
    <div className="grid gap-3">
      <p className="text-caption text-muted-foreground" data-testid="last-backup">
        Last backup: {lastAt ? formatDateTime(lastAt) : "none yet"}
      </p>
      <Toggle checked={includeKeys} onChange={setIncludeKeys} hint="Off by default. They are encrypted with a passphrase you type.">
        Include my AI keys and the relay address
      </Toggle>
      <Toggle checked={protect} onChange={setProtect} hint="Everything in the file is encrypted. You need the passphrase to restore it.">
        Protect the whole backup with a passphrase
      </Toggle>
      {needsPassphrase ? <PassphraseFields value={passphrase} confirm={confirm} onValue={setPassphrase} onConfirm={setConfirm} /> : null}
      <div>
        <Button disabled={busy || !passphraseOk} onClick={() => void run()}>
          <Download aria-hidden />
          {busy ? "Creating…" : "Create full backup"}
        </Button>
      </div>
      {progress ? <ProgressLine label={progressLabel(progress)} done={progress.done} total={progress.total} /> : null}
      {failed ? (
        <p className="text-caption text-muted-foreground" role="status">
          The backup didn't finish. Nothing in the app was changed. Check that there is enough free space where you are saving it, then try again.
        </p>
      ) : null}
      {done && counts ? (
        <div className="rounded-lg border border-border bg-surface-2 p-4" role="status" data-testid="backup-done">
          <SuccessMoment label="Backup complete" />
          <p className="mt-2 text-body-strong">{done.savedAs ? `Saved as ${done.savedAs}` : "Your backup is ready"}</p>
          <p className="mt-1 text-caption text-muted-foreground">
            <CountUp value={counts.items} delay={350} /> {counts.items === 1 ? "item" : "items"} · {counts.files} {counts.files === 1 ? "file" : "files"} ·{" "}
            {counts.collections} collections · {counts.flashcards} flashcards · {formatBytes(done.result.bytes)}
            {done.result.manifest.protected ? " · protected with your passphrase" : ""}
            {done.result.manifest.hasSecrets ? " · AI keys included, encrypted" : ""}
          </p>
          {done.result.blob ? (
            <Button variant="outline" size="sm" className="mt-3" onClick={() => done.result.blob && void deliverFile(done.result.blob, done.result.fileName)}>
              <Download aria-hidden />
              Save the file
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className="text-fine leading-normal text-muted-foreground">
        One .zip with every item, file, collection, task, flashcard, your review progress, digests and settings, plus a list
        with a checksum for each file. In Chrome and Edge it is written straight to the file you pick, so very large
        backups are fine. Other browsers build it first and then download it, which needs free memory for big libraries.
      </p>
    </div>
  );
}

type RestoreStep =
  | { name: "idle" }
  | { name: "passphrase"; file: File; wrong: boolean }
  | { name: "preview"; backup: OpenedBackup; file: File }
  | { name: "running"; mode: RestoreMode }
  | { name: "report"; report: RestoreReport }
  | { name: "problem"; message: string };

/** "Restore": preview first, then Replace everything or Merge, then a verification screen. */
export function RestoreBackup() {
  const [step, setStep] = useState<RestoreStep>({ name: "idle" });
  const [passphrase, setPassphrase] = useState("");
  const [mode, setMode] = useState<RestoreMode>("merge");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const open = async (file: File, secret?: string) => {
    setBusy(true);
    try {
      const result = await openBackup(file, secret || undefined);
      if (result.status === "ok") {
        setMode("merge");
        setTyped("");
        setStep({ name: "preview", backup: result.backup, file });
      } else if (result.status === "needs-passphrase") setStep({ name: "passphrase", file, wrong: false });
      else if (result.status === "wrong-passphrase") setStep({ name: "passphrase", file, wrong: true });
      else if (result.status === "older-export") {
        setStep({ name: "problem", message: "This is an export from an earlier version. It can be brought in under Import, further down this page." });
      } else setStep({ name: "problem", message: "This file isn't a Second Brain backup, or it is incomplete. Nothing was changed." });
    } catch {
      setStep({ name: "problem", message: "The file couldn't be read. Nothing was changed." });
    } finally {
      setBusy(false);
    }
  };

  const run = async (backup: OpenedBackup) => {
    setStep({ name: "running", mode });
    try {
      const report = await restoreBackup(backup, mode, setProgress);
      setStep({ name: "report", report });
    } catch (error) {
      setStep({
        name: "problem",
        message:
          error instanceof BackupDamagedError
            ? `This backup is damaged: ${error.paths.length} of its files ${error.paths.length === 1 ? "doesn't" : "don't"} match the checksums in its list. Nothing was changed.${
                mode === "replace" && error.paths.every((path) => path.startsWith("files/")) ? " Merge can still bring in everything that is intact." : ""
              }`
            : error instanceof NotEnoughSpaceError
              ? "This browser doesn't have enough space for the files in this backup. Nothing was changed."
              : "The restore stopped before it finished. Open Storage below to check free space, then restore the same backup again; doing it twice is safe.",
      });
    } finally {
      setProgress(null);
    }
  };

  const reset = () => {
    setStep({ name: "idle" });
    setPassphrase("");
    setTyped("");
  };

  const picker = (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".zip,application/zip"
        data-testid="restore-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            setPassphrase("");
            void open(file);
          }
        }}
      />
      <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
        <Upload aria-hidden />
        {busy ? "Reading…" : "Choose a backup file"}
      </Button>
    </>
  );

  if (step.name === "idle") {
    return (
      <div className="grid gap-3">
        <p className="text-caption text-muted-foreground">
          Pick a backup made here or on another device. You see what is inside before anything changes. To bring a phone
          and a computer together, back up one of them and restore that file on the other with Merge.
        </p>
        <div>{picker}</div>
      </div>
    );
  }

  if (step.name === "problem") {
    return (
      <div className="grid gap-3">
        <p className="text-body" role="status" data-testid="restore-problem">
          {step.message}
        </p>
        <div>{picker}</div>
      </div>
    );
  }

  if (step.name === "passphrase") {
    return (
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void open(step.file, passphrase);
        }}
      >
        <p className="text-body">This backup is protected. Enter its passphrase to see what is inside.</p>
        <label className="flex flex-col gap-1.5 sm:max-w-xs">
          <span className="text-fine text-muted-foreground">Backup passphrase</span>
          <input className="field" type="password" autoComplete="off" autoFocus value={passphrase} aria-invalid={step.wrong} onChange={(e) => setPassphrase(e.target.value)} />
        </label>
        {step.wrong ? (
          <p className="text-caption text-muted-foreground" role="status">
            That passphrase doesn't fit this backup. Please try again.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy || !passphrase}>
            {busy ? "Checking…" : "Open"}
          </Button>
          <Button type="button" variant="ghost" onClick={reset}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  if (step.name === "preview") {
    const { manifest, key } = step.backup;
    const { counts, dateRange } = manifest;
    const types = Object.entries(counts.byType).sort((a, b) => b[1] - a[1]);
    const keysLocked = manifest.hasSecrets && !key;
    return (
      <div className="grid gap-4" data-testid="restore-preview">
        <div>
          <p className="text-body-strong">{step.file.name}</p>
          <p className="text-caption text-muted-foreground">
            Made {formatDateTime(Date.parse(manifest.createdAt))} · app version {manifest.appVersion} · {formatBytes(step.file.size)}
            {manifest.protected ? " · protected" : ""}
          </p>
        </div>
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          <div>
            <dt className="text-fine text-muted-foreground">Items</dt>
            <dd className="mt-1 text-body">
              {counts.items}
              {types.length > 0 ? (
                <span className="block text-caption text-muted-foreground">
                  {types.map(([type, n]) => `${n} ${(TYPE_META as Record<string, { label: string } | undefined>)[type]?.label ?? type}`).join(" · ")}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-fine text-muted-foreground">Dates covered</dt>
            <dd className="mt-1 text-body">
              {dateRange.from !== null && dateRange.to !== null ? `${formatDate(dateRange.from)} to ${formatDate(dateRange.to)}` : "No items"}
            </dd>
          </div>
          <div>
            <dt className="text-fine text-muted-foreground">Files</dt>
            <dd className="mt-1 text-body">
              {counts.files} · {formatBytes(counts.fileBytes)}
            </dd>
          </div>
          <div>
            <dt className="text-fine text-muted-foreground">Also inside</dt>
            <dd className="mt-1 text-body">
              {counts.collections} collections · {counts.tasks} tasks · {counts.flashcards} flashcards
              {counts.trashed > 0 ? ` · ${counts.trashed} deleted` : ""}
              {manifest.hasSecrets ? " · AI keys" : ""}
            </dd>
          </div>
        </dl>

        {keysLocked ? (
          <form
            className="grid gap-2 rounded-lg border border-border bg-surface-2 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void open(step.file, passphrase);
            }}
          >
            <label className="flex flex-col gap-1.5 sm:max-w-xs">
              <span className="text-caption">This backup holds encrypted AI keys. Enter its passphrase to restore them too, or leave it empty to skip them.</span>
              <input className="field" type="password" autoComplete="off" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
            </label>
            <div>
              <Button type="submit" variant="secondary" size="sm" disabled={busy || !passphrase}>
                Unlock the keys
              </Button>
            </div>
          </form>
        ) : null}

        <div role="radiogroup" aria-label="How to restore" className="grid gap-2">
          {(
            [
              ["merge", "Merge", "Keeps what is here and adds the backup. Where both have the same item, the newest edit wins."],
              ["replace", "Replace everything", "Removes everything in this browser first, then puts back exactly what the backup holds."],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-start gap-3 text-body">
              <input type="radio" name="restore-mode" className="mt-1 size-4 shrink-0 accent-primary" checked={mode === value} onChange={() => setMode(value)} />
              <span>
                {label}
                <span className="block text-caption text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </div>
        {mode === "replace" ? (
          <label className="flex flex-col gap-1.5 sm:max-w-xs">
            <span className="text-caption">
              Everything now in this browser will be removed. Make a backup of it first if you may want it. Type REPLACE to go on.
            </span>
            <input className="field" autoComplete="off" spellCheck={false} aria-label="Type REPLACE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button disabled={mode === "replace" && typed !== "REPLACE"} onClick={() => void run(step.backup)}>
            {mode === "replace" ? "Replace everything" : "Merge into this device"}
          </Button>
          <Button variant="ghost" onClick={reset}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  if (step.name === "running") {
    return (
      <div className="grid gap-3">
        <p className="text-body">{step.mode === "replace" ? "Replacing everything with the backup." : "Merging the backup."} Keep this tab open.</p>
        {progress ? <ProgressLine label={progressLabel(progress)} done={progress.done} total={progress.total} /> : <p className="text-caption text-muted-foreground">Starting…</p>}
      </div>
    );
  }

  const { report } = step;
  const allFound = report.rows.every((row) => row.found === row.inBackup);
  const clean = allFound && report.files.mismatched === 0 && report.checks.damaged.length === 0;
  return (
    <div className="grid gap-4" data-testid="restore-report">
      <div>
        {clean ? <SuccessMoment label="Restore complete" /> : null}
        <p className="mt-2 text-body-strong">{clean ? "Restored and verified" : "Restored, with differences to look at"}</p>
        <p className="text-caption text-muted-foreground">
          {report.mode === "replace"
            ? `${report.items.added} items put back.`
            : `${report.items.added} added · ${report.items.updated} updated from the backup · ${report.items.kept} kept as they are here (same or newer).`}
          {report.providers !== null ? ` ${report.providers} AI ${report.providers === 1 ? "provider" : "providers"} restored.` : ""}
        </p>
      </div>
      <table className="w-full text-left text-caption">
        <thead>
          <tr className="text-fine text-muted-foreground">
            <th className="py-1 font-normal">&nbsp;</th>
            <th className="py-1 font-normal">In the backup</th>
            <th className="py-1 font-normal">Here now</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <tr key={row.label} className="border-t border-border">
              <th scope="row" className="py-1.5 font-normal">
                {row.label}
              </th>
              <td className="py-1.5">{row.inBackup}</td>
              <td className="py-1.5">
                <CountUp value={row.found} delay={350} />
                {row.found === row.inBackup ? " ✓" : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="grid gap-1 text-caption text-muted-foreground">
        <li>
          Checksums before restoring: {report.checks.matched} of {report.checks.total} parts of the backup matched.
        </li>
        <li>
          Checksums after restoring: {report.files.verified} of {report.files.written} files read back from this browser matched.
          {report.files.keptLocal > 0 ? ` ${report.files.keptLocal} files were already here and were left alone.` : ""}
          {report.files.skipped > 0 ? ` ${report.files.skipped} damaged files were left out.` : ""}
        </li>
        <li>Search by words is ready. Search by meaning is being rebuilt in the background; its progress shows at the top of the screen.</li>
      </ul>
      <div className="flex flex-wrap gap-3">
        {report.mode === "replace" ? (
          <Button onClick={() => window.location.reload()}>Reload the app</Button>
        ) : (
          <Button variant="outline" onClick={reset}>
            Done
          </Button>
        )}
      </div>
    </div>
  );
}

/** Auto-backup: a folder picked once (Chrome and Edge), or a reminder elsewhere. */
export function AutoBackupSettings() {
  const state = useStore(autoBackup);
  const snoozed = useLiveQuery(() => getSetting<number>("backupReminderSnoozedUntil", 0), []);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!state.ready) return <p className="text-caption text-muted-foreground">Checking…</p>;

  if (!state.supported) {
    return (
      <p className="text-body text-muted-foreground" data-testid="auto-backup-unsupported">
        This browser can't save into a folder by itself. Chrome and Edge on a computer can. Here, the app reminds you
        gently when {snoozed && snoozed > Date.now() ? "the reminder comes round again" : "7 days pass without a backup"}.
      </p>
    );
  }

  const choose = async () => {
    setBusy(true);
    setNote(null);
    const outcome = await chooseBackupFolder();
    setBusy(false);
    setNote(
      outcome === "ok"
        ? "Folder set, and the first backup is in it."
        : outcome === "blocked"
          ? "The browser didn't open the folder picker here. Open the app in its own tab or install it, then try again."
          : outcome === "failed"
            ? "The folder is set, but the first backup didn't finish. Check the folder has free space, then press Back up now."
            : null,
    );
  };

  return (
    <div className="grid gap-3">
      {state.folder ? (
        <>
          <p className="text-body" data-testid="auto-backup-folder">
            On. Backups go to the folder "{state.folder}" when you open the app.
            <span className="block text-caption text-muted-foreground">
              Last backup: {state.lastAt ? formatDateTime(state.lastAt) : "none yet"}
              {state.running ? " · backing up now…" : ""}
              {state.failed ? " · the last try didn't finish" : ""}
            </span>
          </p>
          {state.needsPermission ? (
            <p className="text-caption text-muted-foreground" role="status">
              A backup is due, and the browser wants you to allow the folder again. Press Back up now.
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-fine text-muted-foreground">How often</span>
              <select className="field" value={state.config.interval} onChange={(e) => void setAutoBackupConfig({ ...state.config, interval: e.target.value as BackupInterval })}>
                <option value="daily">Every day</option>
                <option value="weekly">Every week</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-fine text-muted-foreground">Keep the newest</span>
              <input
                className="field"
                type="number"
                min={1}
                max={60}
                value={state.config.keep}
                onChange={(e) => void setAutoBackupConfig({ ...state.config, keep: Number(e.target.value) || 1 })}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              variant="outline"
              disabled={busy || state.running}
              onClick={() => {
                setBusy(true);
                setNote(null);
                void backupToFolderNow()
                  .then((ok) => setNote(ok ? "Backed up." : "The backup didn't finish. Check that the folder still exists and has free space."))
                  .finally(() => setBusy(false));
              }}
            >
              Back up now
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => void choose()}>
              Change folder
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => void stopAutoBackup()}>
              Turn off
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-body text-muted-foreground">
            Off. Pick a folder once and a full backup is written there when you open the app, every day or every week.
            Only the newest few are kept. Until then, the app reminds you after 7 days without a backup.
          </p>
          <div>
            <Button variant="outline" disabled={busy} onClick={() => void choose()}>
              <FolderOpen aria-hidden />
              {busy ? "Working…" : "Choose a backup folder"}
            </Button>
          </div>
        </>
      )}
      {note ? (
        <p className="text-caption text-muted-foreground" role="status" data-testid="auto-backup-note">
          {note}
        </p>
      ) : null}
      <p className="text-fine leading-normal text-muted-foreground">
        Automatic backups are not protected by a passphrase and hold no AI keys, because the app never stores a passphrase.
        Use a folder that only you can open.
      </p>
    </div>
  );
}
