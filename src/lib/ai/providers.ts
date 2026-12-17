import { db, type AiProvider, type AiUsage } from "../db";
import { isLocalProvider, isOpenRouter, joinUrl, type ProviderPreset } from "./presets";
import { providerFetch, RelayError } from "./relay";

/* The API key manager's data layer (features 30 and 31). Keys live only in this browser's
   IndexedDB: they are never logged, and are sent only to the provider itself (directly or through
   the user's own relay). A backup holds them only when the user asks, and then encrypted. */

export function usageDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export async function listProviders(): Promise<AiProvider[]> {
  return db.aiProviders.orderBy("order").toArray();
}

export function isUsable(provider: AiProvider): boolean {
  // A model on this computer needs no key.
  const keyed = provider.apiKey.trim() !== "" || isLocalProvider(provider.baseUrl);
  return provider.enabled === 1 && keyed && provider.model.trim() !== "" && provider.baseUrl.trim() !== "";
}

export async function hasUsableProvider(): Promise<boolean> {
  return (await listProviders()).some(isUsable);
}
export async function hasLocalProvider(): Promise<boolean> {
  return (await listProviders()).some(p => isUsable(p) && isLocalProvider(p.baseUrl));
}

/** What "Add your own provider" collects: any OpenAI-compatible service. */
export interface OwnProvider {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  keyUrl: string;
}

export function httpUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export async function addOwnProvider(own: OwnProvider): Promise<AiProvider | null> {
  const baseUrl = httpUrl(own.baseUrl);
  if (!baseUrl || !own.name.trim()) return null;
  const provider = await addProvider({ id: "custom", name: own.name.trim(), baseUrl: own.baseUrl.trim(), keyUrl: null, note: "" });
  const keyUrl = httpUrl(own.keyUrl);
  const patch = { apiKey: own.apiKey.trim(), model: own.model.trim(), ...(keyUrl ? { keyUrl } : {}) };
  await db.aiProviders.update(provider.id, patch);
  return { ...provider, ...patch };
}

export async function addProvider(preset: ProviderPreset): Promise<AiProvider> {
  const last = await db.aiProviders.orderBy("order").last();
  const provider: AiProvider = {
    id: crypto.randomUUID(),
    name: preset.name,
    baseUrl: preset.baseUrl,
    apiKey: "",
    model: "",
    enabled: 1,
    order: (last?.order ?? -1) + 1,
    dailyLimit: null,
    cooldownUntil: null,
    lastError: null,
  };
  await db.aiProviders.add(provider);
  return provider;
}

export async function updateProvider(id: string, patch: Partial<Omit<AiProvider, "id">>): Promise<void> {
  // A new key, address or model deserves a fresh start; a new address may not need the relay.
  const reset = "apiKey" in patch || "baseUrl" in patch || "model" in patch;
  await db.aiProviders.update(id, {
    ...patch,
    ...(reset ? { lastError: null, cooldownUntil: null } : {}),
    ...("baseUrl" in patch ? { viaRelay: 0 as const } : {}),
  });
}

export async function deleteProvider(id: string): Promise<void> {
  await db.transaction("rw", db.aiProviders, db.aiUsage, async () => {
    await db.aiProviders.delete(id);
    await db.aiUsage.where("providerId").equals(id).delete();
  });
}

export async function reorderProviders(ids: string[]): Promise<void> {
  await db.transaction("rw", db.aiProviders, async () => {
    await Promise.all(ids.map((id, order) => db.aiProviders.update(id, { order })));
  });
}

const EMPTY_USAGE = { requests: 0, tokensIn: 0, tokensOut: 0 };

export async function usageToday(providerId: string, now = new Date()): Promise<AiUsage> {
  const date = usageDay(now);
  return (await db.aiUsage.get([providerId, date])) ?? { providerId, date, ...EMPTY_USAGE };
}

export async function recordUsage(providerId: string, tokensIn: number, tokensOut: number, now = new Date()): Promise<void> {
  await db.transaction("rw", db.aiUsage, async () => {
    const current = await usageToday(providerId, now);
    await db.aiUsage.put({
      ...current,
      requests: current.requests + 1,
      tokensIn: current.tokensIn + Math.round(tokensIn),
      tokensOut: current.tokensOut + Math.round(tokensOut),
    });
  });
}

/** Share of the daily limit used, 0..1, or null when no limit is set. */
export function limitShare(provider: AiProvider, usage: AiUsage): number | null {
  if (!provider.dailyLimit || provider.dailyLimit <= 0) return null;
  return usage.requests / provider.dailyLimit;
}

export const LIMIT_WARNING = 0.8;

/** Asks the provider which models it offers right now (feature 30). */
export async function loadModels(provider: AiProvider, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const url = joinUrl(provider.baseUrl, "models");
  const init: RequestInit = { method: "GET", headers: provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {} };
  let response: Response;
  try {
    response = await providerFetch(provider, url, init, (target, options) => fetchImpl(target, options));
  } catch (error) {
    if (error instanceof RelayError) throw new ModelLoadError(-1);
    // A model on this computer that the browser may not call: its own fix is shown.
    if (isLocalProvider(provider.baseUrl)) throw new ModelLoadError(-2);
    throw error;
  }
  if (!response.ok) throw new ModelLoadError(response.status);
  const body = (await response.json()) as { data?: { id?: unknown }[] };
  const ids = (body.data ?? [])
    .map((model) => (typeof model.id === "string" ? model.id.replace(/^models\//, "") : ""))
    .filter(Boolean);
  const visible = isOpenRouter(provider.baseUrl) ? ids.filter((id) => id.endsWith(":free")) : ids;
  return [...new Set(visible)].sort((a, b) => a.localeCompare(b));
}

export class ModelLoadError extends Error {
  constructor(readonly status: number) {
    super(`models request failed (${status})`);
  }
}
