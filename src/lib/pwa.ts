/*
 * The only place the offline worker is registered (feature 48).
 * It never registers in development, inside an iframe or on Lovable preview hosts,
 * and removes a previously registered worker there. `?sw=off` is a kill switch.
 */

const SW_PATH = "/sw.js";
const PREVIEW_LABEL = /^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/;
const PREVIEW_SUFFIXES = [".lovable.app", ".gpt-eng.com", ".gptengineer.run"];
const DEV_LABEL = /^project--[a-z0-9-]+-dev$/;

function isPreviewHost(hostname: string): boolean {
  const label = hostname.split(".")[0] ?? "";
  if (PREVIEW_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    if (PREVIEW_LABEL.test(label) || DEV_LABEL.test(label)) return true;
  }
  for (const domain of ["lovableproject.com", "lovableproject-dev.com", "beta.lovable.dev"]) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) return true;
  }
  return false;
}

function inIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

async function unregisterAppWorkers(): Promise<void> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations
      .filter((registration) => {
        const url =
          registration.active?.scriptURL ??
          registration.waiting?.scriptURL ??
          registration.installing?.scriptURL ??
          "";
        return url.endsWith(SW_PATH);
      })
      .map((registration) => registration.unregister()),
  );
}

/** Pages the worker should be able to open offline even if they were never visited. */
const SHELL_PAGES = ["/", "/library", "/inbox", "/collections", "/settings", "/ask", "/tasks", "/graph", "/review", "/capture"];

async function warmPages(registration: ServiceWorkerRegistration): Promise<void> {
  try {
    const cache = await caches.open(`workbox-runtime-${registration.scope}`);
    const pages = new Set([...SHELL_PAGES, location.pathname]);
    await Promise.all(
      [...pages].map(async (page) => {
        if (await cache.match(page)) return;
        const response = await fetch(page, { credentials: "same-origin" });
        if (response.ok) await cache.put(page, response);
      }),
    );
  } catch {
    // Warming is best effort.
  }
}

export async function registerOfflineSupport(onUpdate: () => void): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const hostname = window.location.hostname.toLowerCase();
  const refused =
    !import.meta.env.PROD ||
    inIframe() ||
    isPreviewHost(hostname) ||
    new URLSearchParams(window.location.search).get("sw") === "off";

  if (refused) {
    try {
      await unregisterAppWorkers();
    } catch {
      // Nothing to clean up.
    }
    return;
  }

  try {
    // A controller that changes after one already existed means a new version took over.
    const hadController = navigator.serviceWorker.controller !== null;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) onUpdate();
    });
    const registration = await navigator.serviceWorker.register(SW_PATH);
    await navigator.serviceWorker.ready;
    await warmPages(registration);
  } catch {
    // Offline support is optional; the app works online without it.
  }
}
