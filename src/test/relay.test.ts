// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error The relay is a plain JavaScript file, written to be pasted into the Cloudflare dashboard.
import relay from "../../relay/worker.js";
import { cleanRelay, relayUrl } from "@/lib/ai/relay";
import { isLocalProvider, PROVIDER_PRESETS } from "@/lib/ai/presets";

type Env = { ALLOWED_ORIGIN?: string; ALLOWED_HOSTS?: string };
const worker = relay as { fetch: (request: Request, env: Env) => Promise<Response> };

const APP = "https://my-brain.example";
const env: Env = { ALLOWED_ORIGIN: APP };
const RELAY = "https://relay.example";

function stubFetch(answer: () => Response = () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(answer());
  });
  return calls;
}

const post = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${RELAY}${path}`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json", Authorization: "Bearer sk-secret", ...headers }, body: "{}" });

afterEach(() => vi.unstubAllGlobals());

describe("AI relay worker", () => {
  it("forwards to the host in the path, passing only Authorization and Content-Type", async () => {
    const calls = stubFetch();
    const response = await worker.fetch(post("/api.groq.com/openai/v1/chat/completions?x=1", { Cookie: "a=b", "X-Other": "1" }), env);
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.groq.com/openai/v1/chat/completions?x=1");
    const sent = new Headers(calls[0]?.init.headers);
    expect([...sent.keys()].sort()).toEqual(["authorization", "content-type"]);
    expect(sent.get("authorization")).toBe("Bearer sk-secret");
    expect(calls[0]?.init.redirect).toBe("manual");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(APP);
  });

  it("streams server-sent events through as they arrive, with the provider's status and Retry-After", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"a":1}\n\n'));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    stubFetch(() => new Response(body, { status: 429, headers: { "Content-Type": "text/event-stream", "Retry-After": "7", "Set-Cookie": "x=y" } }));
    const response = await worker.fetch(post("/openrouter.ai/api/v1/chat/completions"), env);
    expect(response.status).toBe(429);
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.headers.get("Retry-After")).toBe("7");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Access-Control-Expose-Headers")).toContain("Retry-After");
    expect(await response.text()).toBe('data: {"a":1}\n\ndata: [DONE]\n\n');
  });

  it("refuses a host that is not allowed, with a clear JSON error the app can read", async () => {
    const calls = stubFetch();
    for (const path of ["/evil.example/v1/models", "/127.0.0.1/admin", "/api.groq.com:8080/x", "/api.groq.com@evil.example/x", "/localhost/x"]) {
      const response = await worker.fetch(post(path), env);
      expect(response.status).toBe(403);
      expect(response.headers.get("X-Relay-Error")).toBe("host_not_allowed");
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(APP);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe("host_not_allowed");
    }
    expect(calls).toHaveLength(0);
  });

  it("refuses another origin, or no origin, and gives it no CORS headers", async () => {
    const calls = stubFetch();
    for (const origin of ["https://someone-else.example", null]) {
      const headers: Record<string, string> = origin ? { Origin: origin } : {};
      const response = await worker.fetch(new Request(`${RELAY}/api.groq.com/openai/v1/models`, { headers }), env);
      expect(response.status).toBe(403);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe("origin_not_allowed");
    }
    expect(calls).toHaveLength(0);
  });

  it("answers the browser's preflight only for the app", async () => {
    const good = await worker.fetch(new Request(`${RELAY}/api.groq.com/x`, { method: "OPTIONS", headers: { Origin: APP } }), env);
    expect(good.status).toBe(204);
    expect(good.headers.get("Access-Control-Allow-Headers")).toBe("Authorization, Content-Type");
    const bad = await worker.fetch(new Request(`${RELAY}/api.groq.com/x`, { method: "OPTIONS", headers: { Origin: "https://x.example" } }), env);
    expect(bad.status).toBe(403);
  });

  it("refuses everything until ALLOWED_ORIGIN is set", async () => {
    const response = await worker.fetch(post("/api.groq.com/openai/v1/models"), {});
    expect(response.status).toBe(500);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("not_configured");
  });

  it("its default list covers every provider preset, and ALLOWED_HOSTS replaces it", async () => {
    stubFetch();
    const health = await worker.fetch(new Request(`${RELAY}/`, { headers: { Origin: APP } }), env);
    const { hosts } = (await health.json()) as { hosts: string[] };
    for (const preset of PROVIDER_PRESETS.filter((p) => p.baseUrl && !isLocalProvider(p.baseUrl))) expect(hosts).toContain(new URL(preset.baseUrl).host);

    const custom: Env = { ALLOWED_ORIGIN: APP, ALLOWED_HOSTS: "llm.my-server.example" };
    expect((await worker.fetch(post("/llm.my-server.example/v1/models"), custom)).status).toBe(200);
    expect((await worker.fetch(post("/api.groq.com/openai/v1/models"), custom)).status).toBe(403);
  });

  it("never logs", async () => {
    stubFetch();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name));
    await worker.fetch(post("/api.groq.com/openai/v1/chat/completions"), env);
    await worker.fetch(post("/evil.example/x"), env);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("relay address in the app", () => {
  it("builds the relay path from the provider address", () => {
    expect(relayUrl("https://relay.example/", "https://api.groq.com/openai/v1/models?a=1")).toBe("https://relay.example/api.groq.com/openai/v1/models?a=1");
  });

  it("accepts https addresses only", () => {
    expect(cleanRelay(" https://r.workers.dev/ ")).toBe("https://r.workers.dev");
    expect(cleanRelay("r.workers.dev")).toBe("https://r.workers.dev");
    expect(cleanRelay("http://r.workers.dev")).toBeNull();
    expect(cleanRelay("")).toBeNull();
  });
});
