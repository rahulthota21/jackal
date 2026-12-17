/*
 * Save to Second Brain: background worker.
 *
 * No server is involved. The page is read inside its own tab (extract.js + Mozilla
 * Readability), then handed to your Second Brain tab with window.postMessage, where the app
 * saves it in that browser's own storage. If no app tab is open, one is opened at /capture.
 */

const MENU_PAGE = "sb-save-page";
const MENU_SELECTION = "sb-save-selection";

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_PAGE, title: "Save page to Second Brain", contexts: ["page", "link", "image"] });
    chrome.contextMenus.create({ id: MENU_SELECTION, title: "Save selection to Second Brain", contexts: ["selection"] });
  });
  const { appUrl } = await chrome.storage.local.get("appUrl");
  if (!appUrl) chrome.runtime.openOptionsPage();
});

async function appOrigin() {
  const { appUrl } = await chrome.storage.local.get("appUrl");
  return typeof appUrl === "string" && appUrl ? appUrl : null;
}

function waitForLoad(tabId, timeout = 20000) {
  return new Promise((resolve) => {
    const finish = () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") finish();
    };
    const timer = setTimeout(finish, timeout);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") finish();
    });
  });
}

/** Runs inside the Second Brain tab: waits until the app answers, hands the page over, waits for "saved". */
function handoff(clip, timeout) {
  return new Promise((resolve) => {
    const nonce = crypto.randomUUID();
    let sent = false;
    const post = (type, payload) => window.postMessage({ source: "second-brain-extension", type, nonce, payload }, window.location.origin);
    const done = (result) => {
      clearInterval(pinger);
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(result);
    };
    const onMessage = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== "second-brain-app" || data.nonce !== nonce) return;
      if (data.type === "ready" && !sent) {
        sent = true;
        post("clip", clip);
      } else if (data.type === "saved") done({ ok: true, id: data.id, title: data.title, merged: !!data.merged });
      else if (data.type === "failed") done({ ok: false, reason: data.reason || "The app couldn't save it." });
    };
    window.addEventListener("message", onMessage);
    const ping = () => {
      if (!sent) post("ping");
    };
    const pinger = setInterval(ping, 300);
    ping();
    const timer = setTimeout(
      () =>
        done({
          ok: false,
          reason: sent
            ? "The app took too long to save. Check your Inbox before trying again."
            : "Second Brain didn't answer. If the app is locked, unlock it and try again. If the address changed, update it in this extension's options.",
        }),
      timeout,
    );
  });
}

async function deliver(app, clip) {
  const allowed = await chrome.permissions.contains({ origins: [`${app}/*`] });
  if (!allowed) return { ok: false, reason: "The extension isn't allowed to talk to your app yet. Open the options and press Save once more.", setup: true };
  const tabs = await chrome.tabs.query({ url: `${app}/*` });
  let target = tabs.find((tab) => !tab.discarded && tab.status === "complete") || null;
  let opened = false;
  if (!target) {
    target = await chrome.tabs.create({ url: `${app}/capture?ext=1`, active: false });
    opened = true;
    await waitForLoad(target.id);
  }
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: target.id }, func: handoff, args: [clip, opened ? 25000 : 10000] });
  const result = injection && injection.result ? injection.result : { ok: false, reason: "The app tab couldn't be reached." };
  return { ...result, opened };
}

async function capture(tab, mode) {
  const app = await appOrigin();
  if (!app) return { ok: false, reason: "Tell the extension where your Second Brain lives first.", setup: true };
  if (!tab || !tab.id || !/^https?:\/\//.test(tab.url || "")) {
    return { ok: false, reason: "This page can't be saved. Browser pages, the extension store and local files are off limits to extensions." };
  }
  let clip;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["vendor/Readability.js", "extract.js"] });
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (m) => window.__secondBrainExtract(m), args: [mode] });
    clip = injection && injection.result;
  } catch (error) {
    return { ok: false, reason: "This page doesn't let extensions read it." };
  }
  if (!clip || !clip.url) return { ok: false, reason: "Nothing readable was found on this page." };
  if (mode === "selection" && !clip.text) return { ok: false, reason: "Select some text on the page first." };
  try {
    return await deliver(app, clip);
  } catch (error) {
    return { ok: false, reason: "Your Second Brain tab couldn't be reached. Check the address in the options." };
  }
}

function badge(ok) {
  chrome.action.setBadgeBackgroundColor({ color: "#0066cc" });
  chrome.action.setBadgeText({ text: ok ? "✓" : "!" });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 2500);
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const mode = info.menuItemId === MENU_SELECTION ? "selection" : "page";
  capture(tab, mode).then((result) => {
    badge(result.ok);
    if (result.setup) chrome.runtime.openOptionsPage();
  });
});

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (!message || message.type !== "capture") return false;
  chrome.tabs
    .get(message.tabId)
    .then((tab) => capture(tab, message.mode === "selection" ? "selection" : "page"))
    .then((result) => {
      badge(result.ok);
      respond(result);
    })
    .catch(() => respond({ ok: false, reason: "Something went wrong. Please try again." }));
  return true; // the answer comes later
});
