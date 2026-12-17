import { fromBase64, hashSecret, randomSalt, toBase64 } from "./crypto";
import { getSetting, setSetting } from "./db";
import { createStore } from "./store";

/*
 * The app lock (feature 46): a screen lock for this app on this device. It keeps people who
 * pick up an unlocked device out of the app; it does not encrypt the data in the browser.
 * The PIN or passphrase is never stored: only a slow salted hash of it is.
 */

/** The PIN gets the same slow hash as a passphrase: a short secret needs it most. */
const LOCK_ITERATIONS = 310_000;

export type LockMode = "pin" | "passphrase";

export interface PrivacyState {
  ready: boolean;
  lock: "none" | LockMode;
  idleMinutes: number;
  locked: boolean;
}

interface LockSetting {
  mode: string;
  salt?: string;
  hash?: string;
  idleMinutes: number;
}

export const privacy = createStore<PrivacyState>({ ready: false, lock: "none", idleMinutes: 5, locked: false });

let lastActive = Date.now();

/** A lock this version can check. (An older lock tied to cloud encryption no longer applies.) */
function usable(lock: LockSetting | null): lock is LockSetting & { mode: LockMode; salt: string; hash: string } {
  return !!lock && (lock.mode === "pin" || lock.mode === "passphrase") && !!lock.salt && !!lock.hash;
}

export async function initPrivacy(): Promise<void> {
  const lock = await getSetting<LockSetting | null>("lock", null);
  const active = usable(lock) ? lock : null;
  privacy.set({ ready: true, lock: active?.mode ?? "none", idleMinutes: active?.idleMinutes ?? 5, locked: !!active });
  lastActive = Date.now();
}

export async function setLock(mode: LockMode, secret: string, idleMinutes: number): Promise<void> {
  const salt = randomSalt();
  const hash = await hashSecret(secret, salt, LOCK_ITERATIONS);
  await setSetting("lock", { mode, salt: toBase64(salt), hash, idleMinutes } satisfies LockSetting);
  lastActive = Date.now();
  privacy.set((s) => ({ ...s, lock: mode, idleMinutes, locked: false }));
}

export async function setIdleMinutes(idleMinutes: number): Promise<void> {
  const lock = await getSetting<LockSetting | null>("lock", null);
  if (!lock) return;
  await setSetting("lock", { ...lock, idleMinutes });
  privacy.set((s) => ({ ...s, idleMinutes }));
}

export async function removeLock(): Promise<void> {
  await setSetting("lock", null);
  privacy.set((s) => ({ ...s, lock: "none", locked: false }));
}

export function lockNow(): void {
  const state = privacy.get();
  if (state.lock === "none" || state.locked) return;
  privacy.set({ ...state, locked: true });
}

export async function unlock(secret: string): Promise<boolean> {
  const lock = await getSetting<LockSetting | null>("lock", null);
  if (!usable(lock)) {
    privacy.set((s) => ({ ...s, locked: false }));
    return true;
  }
  if ((await hashSecret(secret, fromBase64(lock.salt), LOCK_ITERATIONS)) !== lock.hash) return false;
  lastActive = Date.now();
  privacy.set((s) => ({ ...s, locked: false }));
  return true;
}

/** Locks after the chosen minutes without a key press, pointer move or touch. Returns a stop function. */
export function watchIdle(): () => void {
  const touch = () => {
    lastActive = Date.now();
  };
  const events = ["keydown", "pointerdown", "pointermove", "touchstart", "scroll"] as const;
  for (const name of events) window.addEventListener(name, touch, { passive: true, capture: true });
  const check = () => {
    const state = privacy.get();
    if (state.lock !== "none" && !state.locked && state.idleMinutes > 0 && Date.now() - lastActive >= state.idleMinutes * 60_000) lockNow();
  };
  const timer = setInterval(check, 10_000);
  // Timers pause in a background tab, so check again the moment it is looked at.
  document.addEventListener("visibilitychange", check);
  return () => {
    for (const name of events) window.removeEventListener(name, touch, { capture: true });
    clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
  };
}
