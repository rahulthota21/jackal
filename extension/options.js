const input = document.getElementById("app-url");
const status = document.getElementById("status");

chrome.storage.local.get("appUrl").then(({ appUrl }) => {
  if (appUrl) input.value = appUrl;
});

document.getElementById("form").addEventListener("submit", (event) => {
  event.preventDefault();
  let origin;
  try {
    const url = new URL(input.value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("protocol");
    origin = url.origin;
  } catch {
    status.textContent = "That doesn't look like a web address. It should start with https://";
    return;
  }
  // Must be asked straight from the click: permission to talk to this one address only.
  chrome.permissions.request({ origins: [`${origin}/*`] }, async (granted) => {
    if (!granted) {
      status.textContent = "Without that permission the extension can't hand pages to your app. Press Save again and choose Allow.";
      return;
    }
    await chrome.storage.local.set({ appUrl: origin });
    input.value = origin;
    status.textContent = "Saved. Click the toolbar button on any page to try it.";
  });
});
