import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";

import { hashSecret, randomSalt } from "@/lib/crypto";
import { db, getSetting, setSetting } from "@/lib/db";
import { initPrivacy, lockNow, privacy, removeLock, setLock, unlock } from "@/lib/privacy";

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await initPrivacy();
});

describe("app lock", () => {
  it("locks, refuses a wrong PIN and opens with the right one", async () => {
    await setLock("pin", "4821", 5);
    expect(privacy.get()).toMatchObject({ lock: "pin", locked: false });
    lockNow();
    expect(privacy.get().locked).toBe(true);
    expect(await unlock("0000")).toBe(false);
    expect(privacy.get().locked).toBe(true);
    expect(await unlock("4821")).toBe(true);
    expect(privacy.get().locked).toBe(false);
  }, 30_000);

  it("is locked when the app opens", async () => {
    await setLock("passphrase", "open sesame please", 15);
    await initPrivacy();
    expect(privacy.get()).toMatchObject({ lock: "passphrase", locked: true, idleMinutes: 15 });
    await removeLock();
    await initPrivacy();
    expect(privacy.get()).toMatchObject({ lock: "none", locked: false });
  }, 30_000);

  it("never stores the PIN itself", async () => {
    await setLock("pin", "4821", 5);
    expect(JSON.stringify(await getSetting("lock", null))).not.toContain("4821");
    const salt = randomSalt();
    expect(await hashSecret("4821", salt, 1000)).not.toBe(await hashSecret("4822", salt, 1000));
  }, 30_000);

  it("a lock left over from the removed cloud encryption doesn't shut the user out", async () => {
    await setSetting("lock", { mode: "encryption", idleMinutes: 5 });
    await initPrivacy();
    expect(privacy.get()).toMatchObject({ lock: "none", locked: false });
  });
});
