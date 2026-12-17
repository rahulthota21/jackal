const $ = (id) => document.getElementById(id);
const sections = ["setup", "actions", "working", "done", "failed"];
const show = (name) => {
  for (const id of sections) $(id).hidden = id !== name;
};

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function start() {
  const { appUrl } = await chrome.storage.local.get("appUrl");
  if (!appUrl) return show("setup");
  show("actions");
  const tab = await activeTab();
  let selected = false;
  try {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(window.getSelection() || "").trim().length > 0 });
    selected = !!(injection && injection.result);
  } catch {
    $("save-page").disabled = true;
    $("hint").textContent = "This page can't be saved (browser pages and the extension store are off limits).";
  }
  $("save-selection").disabled = !selected;
  if (!selected && !$("hint").textContent) $("hint").textContent = "Select some text on the page to save just that part.";
}

async function save(mode) {
  show("working");
  const tab = await activeTab();
  const result = await chrome.runtime.sendMessage({ type: "capture", mode, tabId: tab.id }).catch(() => null);
  if (result && result.ok) {
    $("done-detail").textContent = result.merged
      ? "The article was added to the link you saved earlier."
      : result.opened
        ? "It's in your Inbox. Second Brain was opened in a new tab to store it."
        : "It's in your Inbox.";
    show("done");
    setTimeout(() => window.close(), 2200);
    return;
  }
  $("failed-text").textContent = (result && result.reason) || "That didn't save. Please try again.";
  $("retry").textContent = result && result.setup ? "Open the options" : "Back";
  $("retry").onclick = () => (result && result.setup ? chrome.runtime.openOptionsPage() : start());
  show("failed");
}

$("open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("save-page").addEventListener("click", () => save("page"));
$("save-selection").addEventListener("click", () => save("selection"));
start();
