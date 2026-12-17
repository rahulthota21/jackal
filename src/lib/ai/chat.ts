import { db, getSetting, type AiProvider } from "../db";
import { fallbackOrder, isLocalProvider, joinUrl } from "./presets";
import { isUsable, listProviders, recordUsage, usageToday } from "./providers";
import { providerFetch, RelayError, type FetchLike } from "./relay";

/*
 * The provider fallback chain (feature 28). Providers are tried in order:
 *   429            → cooldown from Retry-After (default 60 s), next provider
 *   5xx / timeout  → next provider
 *   network error  → retry through the AI relay when one is set, otherwise next provider
 *   401 / 403      → key marked invalid and skipped until it is edited
 * A provider on this computer (Ollama) is always tried last, needs no key and never uses the relay.
 * Keys and message content are never logged.
 */

export const REQUEST_TIMEOUT_MS = 20_000;
export const DEFAULT_COOLDOWN_MS = 60_000;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type FailureKind = "limit" | "invalid" | "offline" | "unreachable" | "rejected";

export interface ProviderStatus {
  id: string;
  name: string;
  kind: FailureKind;
  /** When this provider can be tried again; null means "any time". */
  retryAt: number | null;
}

export class NoProviderError extends Error {
  constructor(
    readonly reason: "none-configured" | "all-failed",
    readonly statuses: ProviderStatus[],
  ) {
    super(reason);
    this.name = "NoProviderError";
  }
}

export interface ChatOptions {
  messages: ChatMessage[];
  /** Streams the answer token by token when given. */
  onToken?: (text: string) => void;
  signal?: AbortSignal;
  maxTokens?: number;
  temperature?: number;
  /** Use only this provider, even when it is switched off (the "Test" button). */
  only?: string;
  /** Try providers that are cooling down too ("Retry now"). */
  force?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
  online?: () => boolean;
  timeoutMs?: number;
}

export interface ChatResult {
  text: string;
  providerId: string;
  providerName: string;
  /** True when the stream broke after some text had already arrived. */
  truncated: boolean;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter: string | null,
  ) {
    super(`http ${status}`);
  }
}
class TimeoutError extends Error {}

export function retryAfterMs(header: string | null, now: number): number {
  if (!header) return DEFAULT_COOLDOWN_MS;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1000, seconds * 1000);
  const date = Date.parse(header);
  if (!Number.isNaN(date) && date > now) return date - now;
  return DEFAULT_COOLDOWN_MS;
}

function nextLocalMidnight(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

const estimateTokens = (text: string) => Math.ceil(text.length / 4);

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
}
interface Completion {
  text: string;
  usage: Usage | null;
  truncated: boolean;
}

async function send(
  provider: AiProvider,
  options: ChatOptions,
  doFetch: FetchLike,
): Promise<Completion> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);

  const stream = !!options.onToken;
  let text = "";
  let usage: Usage | null = null;
  try {
    const response = await doFetch(joinUrl(provider.baseUrl, "chat/completions"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: provider.model,
        messages: options.messages,
        stream,
        temperature: options.temperature ?? 0.2,
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new HttpError(response.status, response.headers.get("retry-after"));

    if (!stream || !response.body) {
      const body = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: Usage;
      };
      return { text: body.choices?.[0]?.message?.content ?? "", usage: body.usage ?? null, truncated: false };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // The 20-second limit covers the wait for the first words, not a long answer.
      clearTimeout(timer);
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const data = line.trim();
        if (!data.startsWith("data:")) continue;
        const payload = data.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const chunk = JSON.parse(payload) as {
            choices?: { delta?: { content?: string } }[];
            usage?: Usage | null;
            x_groq?: { usage?: Usage };
          };
          const piece = chunk.choices?.[0]?.delta?.content;
          if (piece) {
            text += piece;
            options.onToken?.(piece);
          }
          usage = chunk.usage ?? chunk.x_groq?.usage ?? usage;
        } catch {
          // A partial or non-JSON line: skip it.
        }
      }
    }
    return { text, usage, truncated: false };
  } catch (error) {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    // Never restart on another provider once words are on screen.
    if (text) return { text, usage, truncated: true };
    if (timedOut) throw new TimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

export async function chat(options: ChatOptions): Promise<ChatResult> {
  const now = options.now ?? Date.now;
  const online = options.online ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const baseFetch: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));

  const providers = fallbackOrder(
    (await listProviders()).filter((provider) =>
      options.only ? provider.id === options.only && isUsable({ ...provider, enabled: 1 }) : isUsable(provider),
    ),
  );
  if (providers.length === 0) throw new NoProviderError("none-configured", []);

  const statuses: ProviderStatus[] = [];
  const fail = (provider: AiProvider, kind: FailureKind, retryAt: number | null = null) =>
    statuses.push({ id: provider.id, name: provider.name, kind, retryAt });

  for (const provider of providers) {
    // The computer's own model still answers without a connection.
    if (!online() && !isLocalProvider(provider.baseUrl)) {
      fail(provider, "offline");
      continue;
    }
    if (provider.lastError === "invalid_key") {
      fail(provider, "invalid");
      continue;
    }
    if (!options.force && provider.cooldownUntil && provider.cooldownUntil > now()) {
      fail(provider, "limit", provider.cooldownUntil);
      continue;
    }
    if (provider.dailyLimit && provider.dailyLimit > 0) {
      const usage = await usageToday(provider.id, new Date(now()));
      if (usage.requests >= provider.dailyLimit) {
        fail(provider, "limit", nextLocalMidnight(now()));
        continue;
      }
    }

    try {
      // Direct first; through the relay when the browser blocks the direct route.
      const completion = await send(provider, options, (url, init) => providerFetch(provider, url, init, baseFetch, online));
      const promptText = options.messages.map((message) => message.content).join("\n");
      await recordUsage(
        provider.id,
        completion.usage?.prompt_tokens ?? estimateTokens(promptText),
        completion.usage?.completion_tokens ?? estimateTokens(completion.text),
        new Date(now()),
      );
      if (provider.lastError || provider.cooldownUntil) {
        await db.aiProviders.update(provider.id, { lastError: null, cooldownUntil: null });
      }
      return {
        text: completion.text,
        providerId: provider.id,
        providerName: provider.name,
        truncated: completion.truncated,
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      if (error instanceof HttpError) {
        await recordUsage(provider.id, 0, 0, new Date(now()));
        if (error.status === 401 || error.status === 403) {
          await db.aiProviders.update(provider.id, { lastError: "invalid_key" });
          fail(provider, "invalid");
        } else if (error.status === 429) {
          const cooldownUntil = now() + retryAfterMs(error.retryAfter, now());
          await db.aiProviders.update(provider.id, { cooldownUntil, lastError: "rate_limited" });
          fail(provider, "limit", cooldownUntil);
        } else if (error.status >= 500) {
          await db.aiProviders.update(provider.id, { lastError: "server_error" });
          fail(provider, "unreachable");
        } else {
          await db.aiProviders.update(provider.id, { lastError: "rejected" });
          fail(provider, "rejected");
        }
      } else if (error instanceof TimeoutError) {
        await db.aiProviders.update(provider.id, { lastError: "timeout" });
        fail(provider, "unreachable");
      } else if (error instanceof RelayError) {
        await db.aiProviders.update(provider.id, { lastError: "relay" });
        fail(provider, "unreachable");
      } else {
        const local = isLocalProvider(provider.baseUrl);
        await db.aiProviders.update(provider.id, { lastError: local ? "local_blocked" : "network" });
        fail(provider, online() || local ? "unreachable" : "offline");
      }
    }
  }

  throw new NoProviderError("all-failed", statuses);
}

export const DEFAULT_TRANSCRIBE_MODEL = "whisper-large-v3-turbo";

/**
 * Voice memo transcription (feature 6) with a Groq key, on the OpenAI-compatible
 * audio/transcriptions endpoint. Same rules as chat(): invalid keys are marked, a 429 sets a
 * cooldown, and a blocked direct call is retried through the AI relay.
 */
export async function transcribe(
  audio: Blob,
  fileName: string,
  options: { fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<string> {
  const now = options.now ?? Date.now;
  const baseFetch: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const providers = (await listProviders()).filter(
    (provider) => isUsable(provider) && /groq\.com/i.test(provider.baseUrl) && provider.lastError !== "invalid_key",
  );
  if (providers.length === 0) throw new NoProviderError("none-configured", []);
  const model = await getSetting("transcribeModel", DEFAULT_TRANSCRIBE_MODEL);
  const statuses: ProviderStatus[] = [];

  for (const provider of providers) {
    if (provider.cooldownUntil && provider.cooldownUntil > now()) {
      statuses.push({ id: provider.id, name: provider.name, kind: "limit", retryAt: provider.cooldownUntil });
      continue;
    }
    // No Content-Type here: the browser writes the form boundary itself, and the relay passes it on.
    const form = new FormData();
    form.append("file", audio, fileName);
    form.append("model", model);
    form.append("response_format", "json");
    const url = joinUrl(provider.baseUrl, "audio/transcriptions");
    try {
      const response = await providerFetch(
        provider,
        url,
        { method: "POST", headers: { Authorization: `Bearer ${provider.apiKey}` }, body: form },
        baseFetch,
      );
      if (!response.ok) throw new HttpError(response.status, response.headers.get("retry-after"));
      const body = (await response.json()) as { text?: string };
      const text = (body.text ?? "").trim();
      await recordUsage(provider.id, 0, estimateTokens(text), new Date(now()));
      return text;
    } catch (error) {
      if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
        await db.aiProviders.update(provider.id, { lastError: "invalid_key" });
        statuses.push({ id: provider.id, name: provider.name, kind: "invalid", retryAt: null });
      } else if (error instanceof HttpError && error.status === 429) {
        const cooldownUntil = now() + retryAfterMs(error.retryAfter, now());
        await db.aiProviders.update(provider.id, { cooldownUntil, lastError: "rate_limited" });
        statuses.push({ id: provider.id, name: provider.name, kind: "limit", retryAt: cooldownUntil });
      } else {
        statuses.push({ id: provider.id, name: provider.name, kind: "unreachable", retryAt: null });
      }
    }
  }
  throw new NoProviderError("all-failed", statuses);
}

/** Plain-language status for a provider row and for the "out of neurons" list. */
export function describeFailure(kind: FailureKind): string {
  switch (kind) {
    case "limit":
      return "Limit reached";
    case "invalid":
      return "Invalid key";
    case "offline":
      return "Offline";
    case "rejected":
      return "Request not accepted. Check the model.";
    default:
      return "Unreachable";
  }
}

export function describeLastError(provider: AiProvider, now = Date.now()): string | null {
  if (provider.cooldownUntil && provider.cooldownUntil > now) return "Limit reached, resting";
  switch (provider.lastError) {
    case "invalid_key":
      return "Invalid key";
    case "server_error":
    case "timeout":
      return "Didn't respond last time";
    case "network":
      return "Couldn't be reached from this browser";
    case "local_blocked":
      return "Couldn't be reached on this computer. Check that Ollama is running and allows this app (see the steps above).";
    case "relay":
      return "The relay refused this provider. Add its host to ALLOWED_HOSTS on the relay.";
    case "rejected":
      return "Request not accepted. Check the model.";
    default:
      return null;
  }
}
