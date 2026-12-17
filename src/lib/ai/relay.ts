import { db, getSetting, setSetting, type AiProvider } from "../db";
import { isLocalProvider } from "./presets";

/*
 * The optional AI relay: the user's own Cloudflare Worker (relay/worker.js) for providers that
 * refuse calls made straight from a web page. A call is tried directly first; when the browser
 * blocks it and a relay is set, it is retried through the relay, and the provider is remembered
 * as needing it so later calls skip the failed attempt.
 */

export const RELAY_SETTING = "aiRelay";

export class RelayError extends Error {
  constructor(readonly code: string) {
    super(`relay refused: ${code}`);
    this.name = "RelayError";
  }
}

export function cleanRelay(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !local) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

export async function getRelay(): Promise<string | null> {
  return getSetting<string | null>(RELAY_SETTING, null);
}

export async function setRelay(address: string | null): Promise<void> {
  await setSetting(RELAY_SETTING, address ? cleanRelay(address) : null);
}

/** https://api.groq.com/openai/v1/models → <relay>/api.groq.com/openai/v1/models */
export function relayUrl(relay: string, target: string): string {
  const url = new URL(target);
  return `${relay.replace(/\/+$/, "")}/${url.host}${url.pathname}${url.search}`;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function checked(response: Response): Response {
  // A refusal by the relay itself is not the provider's verdict on the key.
  const code = response.headers.get("x-relay-error");
  if (code) throw new RelayError(code);
  return response;
}

/** One provider call: direct, or through the relay when the browser blocks the direct route. */
export async function providerFetch(
  provider: Pick<AiProvider, "id" | "viaRelay">,
  url: string,
  init: RequestInit,
  doFetch: FetchLike,
  online: () => boolean = () => true,
): Promise<Response> {
  // A model on this computer is never sent through the relay: the relay couldn't reach it anyway.
  if (isLocalProvider(url)) return doFetch(url, init);
  const relay = await getRelay();
  if (relay && provider.viaRelay === 1) return checked(await doFetch(relayUrl(relay, url), init));
  try {
    return await doFetch(url, init);
  } catch (error) {
    // A blocked cross-site call looks like a network error.
    if (!(error instanceof TypeError) || !relay || !online()) throw error;
    const response = checked(await doFetch(relayUrl(relay, url), init));
    await db.aiProviders.update(provider.id, { viaRelay: 1 });
    return response;
  }
}

export type RelayTest =
  | { ok: true; hosts: string[] }
  | { ok: false; reason: "invalid" | "offline" | "blocked" | "not-relay" | "not-configured" };

/** The "Test" button: asks the relay to describe itself. */
export async function testRelay(address: string, doFetch: typeof fetch = fetch): Promise<RelayTest> {
  const relay = cleanRelay(address);
  if (!relay) return { ok: false, reason: "invalid" };
  if (typeof navigator !== "undefined" && !navigator.onLine) return { ok: false, reason: "offline" };
  try {
    const response = await doFetch(`${relay}/`, { method: "GET", signal: AbortSignal.timeout(10_000) });
    const body = (await response.json().catch(() => null)) as { ok?: boolean; relay?: string; hosts?: unknown; error?: { code?: string } } | null;
    if (body?.error?.code === "not_configured") return { ok: false, reason: "not-configured" };
    if (!response.ok || body?.relay !== "second-brain") return { ok: false, reason: "not-relay" };
    return { ok: true, hosts: Array.isArray(body.hosts) ? body.hosts.map(String) : [] };
  } catch {
    // The relay sends no CORS headers to an address it doesn't allow, which the browser reports as a failed request.
    return { ok: false, reason: "blocked" };
  }
}

/** The host a provider's address points at, for the ALLOWED_HOSTS hint. */
export function providerHost(baseUrl: string): string | null {
  try {
    return new URL(baseUrl.trim()).host || null;
  } catch {
    return null;
  }
}
