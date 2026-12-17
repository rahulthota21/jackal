// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/embed/engine", () => ({ rebuildEmbeddings: () => Promise.resolve() }));

import { getRelay, setRelay } from "@/lib/ai/relay";
import { isDue, reminderDays, snoozeReminder, toPrune } from "@/lib/auto-backup";
import { BackupDamagedError, createBackup, decryptFrames, encryptFrames, FRAME, openBackup, restoreBackup, type OpenedBackup } from "@/lib/backup";
import { deriveKey, PBKDF2_ITERATIONS, randomSalt } from "@/lib/crypto";
import { db, setSetting, type AiProvider, type Item } from "@/lib/db";
import { createCollection } from "@/lib/collections";
import { createCard } from "@/lib/flashcards";
import { addHighlight } from "@/lib/highlights";
import { setReminder } from "@/lib/reminders";
import { saveAsTemplate } from "@/lib/templates";
import { saveSearch } from "@/lib/saved-searches";
import { createItem, purgeItem, saveFile, updateItem } from "@/lib/items";
import { initSearch, resetSearch, searchIds } from "@/lib/search";
import { Sha256, sha256Hex } from "@/lib/sha256";
import { readZip, zipStream } from "@/lib/zip";

const DAY = 86_400_000;

async function wipe() {
  await Promise.all(db.tables.map((table) => table.clear()));
  resetSearch();
  await initSearch();
}

beforeEach(wipe);

const bytes = (n: number, seed = 1) => {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i += 1) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out[i] = x & 0xff;
  }
  return out;
};

async function opened(blob: Blob, passphrase?: string): Promise<OpenedBackup> {
  const result = await openBackup(blob, passphrase);
  if (result.status !== "ok") throw new Error(`unexpected: ${result.status}`);
  return result.backup;
}

const provider: AiProvider = {
  id: "p1", name: "Groq", baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_SUPER_SECRET_KEY", model: "m",
  enabled: 1, order: 0, dailyLimit: null, cooldownUntil: null, lastError: null,
};

/** A small library: two notes, a picture with a file, a collection, a flashcard, a streak. */
async function seed() {
  const folder = await createCollection("Trips");
  const note = await createItem({ type: "note", title: "Packing list", content: "Passport and the blue umbrella", collectionId: folder?.id ?? null });
  const other = await createItem({ type: "note", title: "Garden", content: "Tomatoes need water" });
  const image = await createItem({ type: "image", title: "Ticket", id: "11111111-1111-4111-8111-111111111111" });
  const fileId = await saveFile(image.id, new Blob([bytes(70_000)], { type: "image/png" }), "image/png");
  await updateItem(image.id, { fileRef: fileId });
  await createCard(note.id, "What colour is the umbrella?", "Blue");
  await setSetting("reviewStreak", { lastDay: "2026-12-16", count: 4 });
  await setSetting("lock", { mode: "pin", salt: "s", hash: "h", idleMinutes: 5 });
  await db.aiProviders.add(provider);
  await setRelay("https://relay.example");
  return { note, other, image, fileId };
}

describe("checksums", () => {
  it("the piece-by-piece SHA-256 gives the same answer as the browser's own", async () => {
    for (const size of [0, 1, 55, 56, 63, 64, 65, 1000, 200_003]) {
      const blob = new Blob([bytes(size, size + 1)]);
      expect(await sha256Hex(blob, 0)).toBe(await sha256Hex(blob));
    }
    expect(new Sha256().update(new TextEncoder().encode("abc")).digest()).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("zip", () => {
  it("reads back what it wrote, one entry at a time", async () => {
    async function* entries() {
      yield { name: "a.txt", input: new Blob(["hello"]) };
      yield { name: "files/b.bin", input: new Blob([bytes(100_000)]) };
      yield {
        name: "c.stream",
        input: (async function* () {
          yield new Uint8Array([1, 2, 3]);
          yield new Uint8Array([4]);
        })(),
      };
    }
    const zip = await new Response(zipStream(entries())).blob();
    const read = await readZip(zip);
    expect([...read.keys()]).toEqual(["a.txt", "files/b.bin", "c.stream"]);
    expect(await (await read.get("a.txt")!.blob()).text()).toBe("hello");
    expect(new Uint8Array(await (await read.get("files/b.bin")!.blob()).arrayBuffer())).toEqual(bytes(100_000));
    expect(new Uint8Array(await (await read.get("c.stream")!.blob()).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});

describe("backup encryption", () => {
  it("uses PBKDF2 with 310,000 rounds", () => {
    expect(PBKDF2_ITERATIONS).toBe(310_000);
  });

  it("round-trips empty, small and multi-piece content, and notices a piece moved to another entry", async () => {
    const key = await deriveKey("a long passphrase", randomSalt(), 1000);
    for (const size of [0, 10, FRAME, FRAME + 5]) {
      const plain = new Blob([bytes(size)]);
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of encryptFrames(key, "files/x", plain)) parts.push(part);
      const sealed = new Blob(parts);
      expect(await sha256Hex(await decryptFrames(key, "files/x", sealed))).toBe(await sha256Hex(plain));
      await expect(decryptFrames(key, "files/y", sealed)).rejects.toThrow();
    }
  }, 30_000);
});

describe("full backup and restore", () => {
  it("Replace everything puts back exactly what the backup holds, and verifies it", async () => {
    const { note, image, fileId } = await seed();
    const { blob, manifest } = await createBackup();
    expect(manifest.counts).toMatchObject({ items: 3, files: 1, collections: 1, flashcards: 1, byType: { note: 2, image: 1 } });
    expect(manifest.entries.every((entry) => /^[0-9a-f]{64}$/.test(entry.sha256))).toBe(true);
    expect(manifest.appVersion).toBeTruthy();

    await wipe();
    await createItem({ type: "note", title: "Made after the backup", content: "should disappear" });
    await setSetting("lock", { mode: "pin", salt: "mine", hash: "mine", idleMinutes: 1 });

    const report = await restoreBackup(await opened(blob!), "replace");
    expect(report.rows.every((row) => row.found === row.inBackup)).toBe(true);
    expect(report.checks).toMatchObject({ matched: manifest.entries.length, damaged: [] });
    expect(report.files).toMatchObject({ written: 1, verified: 1, mismatched: 0 });
    expect(await db.items.count()).toBe(3);
    expect((await db.items.get(note.id))?.content).toBe("Passport and the blue umbrella");
    expect(new Uint8Array(await (await db.files.get(fileId))!.blob.arrayBuffer())).toEqual(bytes(70_000));
    expect((await db.items.get(image.id))?.fileRef).toBe(fileId);
    expect(await db.flashcards.count()).toBe(1);
    expect((await db.settings.get("reviewStreak"))?.value).toEqual({ lastDay: "2026-12-16", count: 4 });
    // Search works again straight away.
    expect(searchIds("umbrella")).toEqual([note.id]);
    // This device's lock is not replaced by the backup's, and keys stay out unless asked for.
    expect((await db.settings.get("lock"))?.value).toMatchObject({ salt: "mine" });
    expect(await db.aiProviders.count()).toBe(0);
  }, 30_000);

  it("backs up everyday tools and restores them; a forever-deleted item stays gone on Merge", async () => {
    const item = await createItem({ type: "note", title: "Plan", content: "first draft" });
    await addHighlight(item, 0, 5, "keep");
    await setReminder(item.id, Date.now() + DAY);
    await saveAsTemplate(item, "My plan");
    await saveSearch("Plans", { q: "plan" });
    await updateItem(item.id, { content: "second draft" });
    const { blob } = await createBackup();
    expect(blob).not.toBeNull();
    if (!blob) return;
    await wipe();
    await restoreBackup(await opened(blob), "replace");
    expect(await db.highlights.count()).toBe(1);
    expect(await db.reminders.count()).toBe(1);
    expect(await db.templates.count()).toBe(1);
    expect(await db.savedSearches.count()).toBe(1);
    expect(await db.versions.count()).toBe(1);
    await purgeItem(item.id);
    await restoreBackup(await opened(blob), "merge");
    expect(await db.items.get(item.id)).toBeUndefined();
    expect(await db.highlights.count()).toBe(0);
    expect(await db.reminders.count()).toBe(0);
  });

  it("Merge: the newest edit of the same item wins, and new items are added", async () => {
    const { note, other } = await seed();
    const { blob } = await createBackup();
    // After the backup: one item edited here (newer), one rolled back (older), one brand new.
    await updateItem(note.id, { content: "edited on this device later" });
    const stale: Item = { ...(await db.items.get(other.id))!, content: "old copy", updatedAt: 1 };
    await db.items.put(stale);
    const mine = await createItem({ type: "note", title: "Only here", content: "x" });
    await db.items.delete("11111111-1111-4111-8111-111111111111");
    await db.files.clear();

    const report = await restoreBackup(await opened(blob!), "merge");
    expect(report.items).toEqual({ added: 1, updated: 1, kept: 1 });
    expect((await db.items.get(note.id))?.content).toBe("edited on this device later");
    expect((await db.items.get(other.id))?.content).toBe("Tomatoes need water");
    expect(await db.items.get(mine.id)).toBeTruthy();
    expect(await db.items.count()).toBe(4);
    expect(report.files).toMatchObject({ written: 1, verified: 1 });
    expect(report.rows.every((row) => row.found === row.inBackup)).toBe(true);
  }, 30_000);

  it("a protected backup shows nothing without the passphrase and restores with it", async () => {
    const { note } = await seed();
    const { blob } = await createBackup({ protect: true, passphrase: "correct horse battery" });
    const raw = new TextDecoder("latin1").decode(await blob!.arrayBuffer());
    expect(raw).not.toContain("umbrella");
    expect(raw).not.toContain("Packing list");
    expect((await openBackup(blob!)).status).toBe("needs-passphrase");
    expect((await openBackup(blob!, "wrong one")).status).toBe("wrong-passphrase");

    await wipe();
    const report = await restoreBackup(await opened(blob!, "correct horse battery"), "replace");
    expect(report.files.mismatched).toBe(0);
    expect((await db.items.get(note.id))?.title).toBe("Packing list");
  }, 60_000);

  it("AI keys go in only on request, only encrypted, and come back only with the passphrase", async () => {
    await seed();
    const plain = await createBackup();
    expect(new TextDecoder("latin1").decode(await plain.blob!.arrayBuffer())).not.toContain("gsk_SUPER_SECRET_KEY");
    expect(plain.manifest.hasSecrets).toBe(false);

    const withKeys = await createBackup({ includeSecrets: true, passphrase: "correct horse battery" });
    const raw = new TextDecoder("latin1").decode(await withKeys.blob!.arrayBuffer());
    expect(raw).not.toContain("gsk_SUPER_SECRET_KEY");
    expect(raw).not.toContain("relay.example");
    expect(raw).toContain("umbrella"); // the rest of this backup is readable on purpose

    await wipe();
    const skipped = await restoreBackup(await opened(withKeys.blob!), "replace");
    expect(skipped.providers).toBeNull();
    expect(await db.aiProviders.count()).toBe(0);

    const restored = await restoreBackup(await opened(withKeys.blob!, "correct horse battery"), "replace");
    expect(restored.providers).toBe(1);
    expect((await db.aiProviders.get("p1"))?.apiKey).toBe("gsk_SUPER_SECRET_KEY");
    expect(await getRelay()).toBe("https://relay.example");
  }, 60_000);

  it("a damaged backup changes nothing", async () => {
    await seed();
    const { blob, manifest } = await createBackup();
    const data = new Uint8Array(await blob!.arrayBuffer());
    const zip = await readZip(blob!);
    const victim = manifest.entries.find((entry) => entry.path.startsWith("files/"))!;
    // Flip one byte inside the stored file: find its content in the archive.
    const content = new Uint8Array(await (await zip.get(victim.path)!.blob()).arrayBuffer());
    const at = data.findIndex((_, i) => content.every((b, j) => j > 40 || data[i + j] === b));
    data[at + 20] = (data[at + 20] ?? 0) ^ 0xff;

    await wipe();
    const keep = await createItem({ type: "note", title: "Still here", content: "x" });
    await expect(restoreBackup(await opened(new Blob([data])), "replace")).rejects.toBeInstanceOf(BackupDamagedError);
    expect(await db.items.count()).toBe(1);
    expect(await db.items.get(keep.id)).toBeTruthy();

    // Merge brings in what is intact and leaves the damaged file out.
    const report = await restoreBackup(await opened(new Blob([data])), "merge");
    expect(report.files).toMatchObject({ skipped: 1, written: 0 });
    expect(await db.items.count()).toBe(4);
  }, 30_000);

  it("says what a file is when it isn't a full backup", async () => {
    expect((await openBackup(new Blob(["not a zip at all, just some text here"]))).status).toBe("not-backup");
    async function* legacy() {
      yield { name: "data.json", input: new Blob(['{"app":"second-brain"}']) };
    }
    expect((await openBackup(await new Response(zipStream(legacy())).blob())).status).toBe("older-export");
  });
});

describe("automatic backup rules", () => {
  it("is due daily by default, or weekly", () => {
    const now = 100 * DAY;
    expect(isDue(null, { interval: "daily", keep: 7 }, now)).toBe(true);
    expect(isDue(now - DAY + 1000, { interval: "daily", keep: 7 }, now)).toBe(false);
    expect(isDue(now - DAY, { interval: "daily", keep: 7 }, now)).toBe(true);
    expect(isDue(now - 6 * DAY, { interval: "weekly", keep: 7 }, now)).toBe(false);
    expect(isDue(now - 7 * DAY, { interval: "weekly", keep: 7 }, now)).toBe(true);
  });

  it("keeps the newest N backups and never touches other files", () => {
    const names = ["notes.txt", ...Array.from({ length: 9 }, (_, i) => `second-brain-backup-2026-12-0${i + 1}-090000.zip`)];
    expect(toPrune(names, 7)).toEqual(["second-brain-backup-2026-12-02-090000.zip", "second-brain-backup-2026-12-01-090000.zip"]);
    expect(toPrune(names.slice(0, 5), 7)).toEqual([]);
  });

  it("reminds after 7 days without a backup, and not again for a week after Later", async () => {
    expect(await reminderDays(Date.now())).toBeNull(); // nothing saved, nothing to lose
    const first = await createItem({ type: "note", title: "First", content: "x" });
    const now = first.createdAt;
    expect(await reminderDays(now + 6 * DAY)).toBeNull();
    expect(await reminderDays(now + 8 * DAY)).toBe(8);
    await setSetting("lastBackupAt", now + 8 * DAY);
    expect(await reminderDays(now + 9 * DAY)).toBeNull();
    expect(await reminderDays(now + 16 * DAY)).toBe(8);
    await snoozeReminder(now + 16 * DAY);
    expect(await reminderDays(now + 17 * DAY)).toBeNull();
    expect(await reminderDays(now + 24 * DAY)).toBe(16);
  });
});
