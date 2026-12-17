/*
 * Second Brain AI relay: one file, no dependencies, for the Cloudflare Workers free plan.
 * Paste it into the dashboard editor of a new Worker (see README, "AI relay").
 *
 * What it does: forwards a request for
 *     https://<this worker>/<host>/<path>        e.g. /api.groq.com/openai/v1/chat/completions
 * to  https://<host>/<path>
 * only when <host> is allowed and the request comes from your app. Some AI providers refuse
 * calls made straight from a web page; this lets the app reach them.
 *
 * Variables (Worker → Settings → Variables and Secrets):
 *   ALLOWED_ORIGIN  required. Your app's address, e.g. https://my-brain.lovable.app
 *                   (no trailing slash; several addresses may be separated by commas).
 *   ALLOWED_HOSTS   optional. Comma-separated provider hosts. When it is not set, the
 *                   default list below (every provider preset in the app) is used.
 *
 * Privacy: nothing is logged and nothing is stored. Keys, requests and responses only pass
 * through. Only the Authorization and Content-Type headers are forwarded.
 */

const DEFAULT_HOSTS = "api.groq.com,generativelanguage.googleapis.com,integrate.api.nvidia.com,openrouter.ai";

const list = (value) =>
  String(value || "")
    .split(",")
    .map((part) => part.trim().toLowerCase().replace(/\/+$/, ""))
    .filter(Boolean);

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Expose-Headers": "Retry-After, X-Relay-Error",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function refuse(status, code, message, cors) {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Relay-Error": code, ...(cors || {}) },
  });
}

export default {
  async fetch(request, env) {
    const origins = list(env && env.ALLOWED_ORIGIN);
    const hosts = list((env && env.ALLOWED_HOSTS) || DEFAULT_HOSTS);
    const origin = (request.headers.get("Origin") || "").toLowerCase();

    if (origins.length === 0) {
      return refuse(500, "not_configured", "ALLOWED_ORIGIN is not set on this relay. Add your app's address to it.");
    }
    // No CORS headers on this answer: a page from another address must not be able to use the relay.
    if (!origin || !origins.includes(origin)) {
      return refuse(403, "origin_not_allowed", "This relay only accepts requests from the app address in ALLOWED_ORIGIN.");
    }
    const cors = corsHeaders(request.headers.get("Origin"));

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET" && request.method !== "POST") {
      return refuse(405, "method_not_allowed", "Only GET and POST are forwarded.", cors);
    }

    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length === 0) {
      // The app's "Test" button lands here.
      return new Response(JSON.stringify({ ok: true, relay: "second-brain", hosts }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors },
      });
    }

    const host = parts[0].toLowerCase();
    // A plain host name only: no port, no user info, no IP literal tricks.
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host) || !hosts.includes(host)) {
      return refuse(403, "host_not_allowed", "The host \"" + host.slice(0, 100) + "\" is not in ALLOWED_HOSTS on this relay.", cors);
    }

    const target = "https://" + host + url.pathname.slice(parts[0].length + 1) + url.search;
    const headers = new Headers();
    const authorization = request.headers.get("Authorization");
    const contentType = request.headers.get("Content-Type");
    if (authorization) headers.set("Authorization", authorization);
    if (contentType) headers.set("Content-Type", contentType);

    let upstream;
    try {
      upstream = await fetch(target, {
        method: request.method,
        headers,
        body: request.method === "POST" ? request.body : undefined,
        // A redirect could point somewhere that is not on the list, so it is not followed.
        redirect: "manual",
      });
    } catch (error) {
      return refuse(502, "upstream_unreachable", "The provider could not be reached from the relay.", cors);
    }

    const out = new Headers(cors);
    for (const name of ["Content-Type", "Retry-After"]) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    out.set("Cache-Control", "no-store");
    // The body is passed on as it arrives, so streamed answers (server-sent events) keep streaming.
    return new Response(upstream.body, { status: upstream.status, headers: out });
  },
};
