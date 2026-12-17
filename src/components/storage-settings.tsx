import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { ProgressLine, Toggle } from "@/components/progress-line";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/db";
import { deliverFile } from "@/lib/export";
import { formatBytes } from "@/lib/format";
import { TYPE_META } from "@/lib/item-meta";
import { pickZipFile, streamToBlob } from "@/lib/save-file";
import { compressibleImages, compressImages, largestItems, originalsZip, type CompressResult, type SizedItem } from "@/lib/storage-tools";

interface StorageInfo {
  supported: boolean;
  persisted: boolean;
  usage: number | null;
  quota: number | null;
}

function useStorageInfo(): [StorageInfo | null, () => Promise<void>, () => Promise<void>] {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const refresh = useCallback(async () => {
    const storage = navigator.storage;
    if (!storage?.persisted) {
      setInfo({ supported: false, persisted: false, usage: null, quota: null });
      return;
    }
    const [persisted, estimate] = await Promise.all([storage.persisted(), storage.estimate ? storage.estimate() : Promise.resolve(null)]);
    setInfo({ supported: true, persisted, usage: estimate?.usage ?? null, quota: estimate?.quota ?? null });
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const request = useCallback(async () => {
    try {
      await navigator.storage.persist();
    } finally {
      await refresh();
    }
  }, [refresh]);
  return [info, request, refresh];
}

type CompressStep =
  | { name: "idle" }
  | { name: "zipping" }
  /** The zip of originals has been handed over; nothing is replaced until the user confirms. */
  | { name: "confirm"; blob: Blob | null; fileName: string; savedAs: string | null }
  | { name: "running"; done: number; total: number }
  | { name: "done"; result: CompressResult; freed: number | null }
  | { name: "failed"; message: string };

function CompressImages({ onDone }: { onDone: () => Promise<void> }) {
  const [keepOriginals, setKeepOriginals] = useState(true);
  const [step, setStep] = useState<CompressStep>({ name: "idle" });
  const candidates = useLiveQuery(() => compressibleImages(), [step.name]);

  const compress = async () => {
    setStep({ name: "running", done: 0, total: candidates?.count ?? 0 });
    try {
      const before = (await navigator.storage?.estimate?.().catch(() => null))?.usage ?? null;
      const result = await compressImages((done, total) => setStep({ name: "running", done, total }));
      const after = (await navigator.storage?.estimate?.().catch(() => null))?.usage ?? null;
      await onDone();
      setStep({ name: "done", result, freed: before !== null && after !== null && before > after ? before - after : null });
    } catch {
      setStep({ name: "failed", message: "Compressing stopped before it finished. Pictures already done stay compressed; the rest are untouched." });
    }
  };

  const start = async () => {
    if (!keepOriginals) return compress();
    const fileName = `second-brain-original-images-${new Date().toISOString().slice(0, 10)}.zip`;
    // The file picker has to open straight from the click.
    const picked = await pickZipFile(fileName);
    if (picked.kind === "cancelled") return;
    setStep({ name: "zipping" });
    try {
      if (picked.kind === "file") {
        await originalsZip().pipeTo(picked.writable);
        setStep({ name: "confirm", blob: null, fileName, savedAs: picked.name });
      } else {
        const blob = await streamToBlob(originalsZip());
        void deliverFile(blob, fileName);
        setStep({ name: "confirm", blob, fileName, savedAs: null });
      }
    } catch {
      if (picked.kind === "file") await picked.writable.abort().catch(() => undefined);
      setStep({ name: "failed", message: "The zip of originals couldn't be saved, so nothing was changed. Check free space where you save it, then try again." });
    }
  };

  const none = candidates !== undefined && candidates.count === 0;
  return (
    <div className="grid gap-3 border-t border-border pt-4" data-testid="compress-images">
      <div>
        <h3 className="text-body-strong">Compress images</h3>
        <p className="mt-1 text-caption text-muted-foreground">
          Replaces saved PNG and JPEG pictures with WebP at 85% quality, which looks the same at normal size and is usually
          much smaller. A picture is only replaced when that really saves space.
          {candidates ? ` ${candidates.count} ${candidates.count === 1 ? "picture" : "pictures"} can be checked (${formatBytes(candidates.bytes)}).` : ""}
        </p>
      </div>

      {step.name === "idle" || step.name === "failed" || step.name === "done" ? (
        <>
          {step.name === "done" ? (
            <p className="rounded-lg border border-border bg-surface-2 p-4 text-body" role="status" data-testid="compress-result">
              {step.result.replaced > 0
                ? `Freed ${formatBytes(step.result.freedBytes)}. ${step.result.replaced} ${step.result.replaced === 1 ? "picture is" : "pictures are"} now smaller`
                : "No space was freed: none of the pictures got smaller"}
              {step.result.unchanged > 0 ? `; ${step.result.unchanged} left as ${step.result.unchanged === 1 ? "it was" : "they were"}.` : "."}
              {step.freed !== null ? (
                <span className="block text-caption text-muted-foreground">The browser now reports {formatBytes(step.freed)} less in use. It can take a moment to hand all of it back.</span>
              ) : null}
            </p>
          ) : null}
          {step.name === "failed" ? (
            <p className="text-caption text-muted-foreground" role="status">
              {step.message}
            </p>
          ) : null}
          <Toggle
            checked={keepOriginals}
            onChange={setKeepOriginals}
            hint="They are downloaded as a zip first. Nothing is replaced until you confirm you have that zip."
          >
            Keep the originals
          </Toggle>
          {!keepOriginals ? (
            <p className="text-caption text-muted-foreground">Without this, the original pictures are replaced for good as soon as you press the button.</p>
          ) : null}
          <div>
            <Button variant="outline" disabled={none || candidates === undefined} onClick={() => void start()}>
              {none ? "Nothing to compress" : keepOriginals ? "Download originals, then compress" : "Compress images"}
            </Button>
          </div>
        </>
      ) : null}

      {step.name === "zipping" ? <p className="text-caption text-muted-foreground" role="status">Putting the originals into a zip…</p> : null}

      {step.name === "confirm" ? (
        <div className="grid gap-3 rounded-lg border border-border bg-surface-2 p-4" data-testid="compress-confirm">
          <p className="text-body">
            {step.savedAs ? `The originals were saved as ${step.savedAs}.` : `The originals are in ${step.fileName}, in your downloads.`} Check
            that the zip is there and opens. Nothing has been changed in the app yet.
          </p>
          {step.blob ? (
            <div>
              <Button variant="ghost" size="sm" className="-ml-3" onClick={() => step.blob && void deliverFile(step.blob, step.fileName)}>
                <Download aria-hidden />
                Download the zip again
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => void compress()}>I've saved the zip. Compress now</Button>
            <Button variant="ghost" onClick={() => setStep({ name: "idle" })}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {step.name === "running" ? <ProgressLine label={`Compressing ${step.done} of ${step.total}`} done={step.done} total={step.total} /> : null}
    </div>
  );
}

/** Settings → Storage. */
export function StorageSettings() {
  const [storage, requestPersist, refresh] = useStorageInfo();
  const [asked, setAsked] = useState(false);
  const itemCount = useLiveQuery(() => db.items.filter((item) => item.deletedAt === null).count(), []);
  const fileCount = useLiveQuery(() => db.files.count(), []);
  const [largest, setLargest] = useState<SizedItem[] | null>(null);
  const [showLargest, setShowLargest] = useState(false);

  useEffect(() => {
    if (showLargest) void largestItems(20).then(setLargest);
  }, [showLargest, storage?.usage]);

  const share = storage?.usage != null && storage.quota ? Math.min(1, storage.usage / storage.quota) : null;
  return (
    <div className="grid gap-4">
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        <div>
          <dt className="text-fine text-muted-foreground">Space used</dt>
          <dd className="mt-1 text-body" data-testid="storage-used">
            {storage?.usage != null
              ? `${formatBytes(storage.usage)}${storage.quota ? ` of ${formatBytes(storage.quota)} available to this app` : ""}`
              : "Not reported by this browser"}
            {share !== null ? (
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-accent" role="meter" aria-label="Share of available space used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
                <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(share * 100, 1)}%` }} />
              </span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-fine text-muted-foreground">Saved here</dt>
          <dd className="mt-1 text-body">
            {itemCount ?? " "} {itemCount === 1 ? "item" : "items"} · {fileCount ?? " "} {fileCount === 1 ? "file" : "files"}
          </dd>
        </div>
      </dl>

      <div className="border-t border-border pt-4" data-testid="persist-status">
        <h3 className="text-body-strong">Permanent storage</h3>
        {storage === null ? (
          <p className="mt-1 text-caption text-muted-foreground">Checking…</p>
        ) : !storage.supported ? (
          <p className="mt-1 text-body">This browser can't say whether it will keep your data. Back up regularly.</p>
        ) : storage.persisted ? (
          <p className="mt-1 flex items-center gap-2 text-body">
            <ShieldCheck className="size-[18px] shrink-0 text-primary" aria-hidden />
            On. The browser won't clear your data by itself.
          </p>
        ) : (
          <>
            <p className="mt-1 rounded-lg border-2 border-ring p-3 text-body" role="alert">
              Not permanent yet. If this device runs low on space, the browser is allowed to delete everything saved in
              this app without asking.
            </p>
            <div className="mt-3">
              <Button
                variant="outline"
                onClick={() => {
                  setAsked(true);
                  void requestPersist();
                }}
              >
                Make storage permanent
              </Button>
            </div>
            <p className="mt-3 text-caption text-muted-foreground">
              {asked ? "The browser said no for now. " : ""}
              The browser decides this itself. Installing the app (Install in the address bar, or Add to Home Screen) is
              what most reliably makes it say yes; using the app often also helps. Until then, keep a{" "}
              <Link to="/settings" hash="backup" className="text-primary underline underline-offset-2">
                backup
              </Link>
              .
            </p>
          </>
        )}
      </div>

      <div className="border-t border-border pt-4">
        <h3 className="text-body-strong">Largest items</h3>
        {!showLargest ? (
          <Button variant="ghost" size="sm" className="mt-1 -ml-3" onClick={() => setShowLargest(true)}>
            Show the 20 largest
          </Button>
        ) : largest === null ? (
          <p className="mt-1 text-caption text-muted-foreground">Measuring…</p>
        ) : largest.length === 0 ? (
          <p className="mt-1 text-caption text-muted-foreground">Nothing saved yet.</p>
        ) : (
          <ol className="mt-2 overflow-hidden rounded-md border border-border" data-testid="largest-items">
            {largest.map(({ item, bytes }, index) => {
              const Icon = TYPE_META[item.type].icon;
              return (
                <li key={item.id} className={index > 0 ? "border-t border-border" : undefined}>
                  <Link
                    to="/item/$id"
                    params={{ id: item.id }}
                    className="grid min-h-9 pointer-coarse:min-h-11 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 text-caption hover:bg-accent"
                  >
                    <Icon className="size-4 text-muted-foreground" aria-hidden />
                    <span className="truncate">{item.title || "Untitled"}</span>
                    <span className="text-muted-foreground">{formatBytes(bytes)}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <CompressImages onDone={refresh} />
    </div>
  );
}
