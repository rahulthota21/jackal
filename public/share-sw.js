/* Loaded by the offline worker. Receives files and text shared into the installed app (feature 7),
   parks them in a cache and opens the capture page, which saves them into the Inbox. */
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/share-target") return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const cache = await caches.open("share-inbox");
        const files = [];
        let n = 0;
        for (const file of form.getAll("files")) {
          if (!(file instanceof File)) continue;
          const key = "/__shared/file-" + Date.now() + "-" + n++;
          await cache.put(key, new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream" } }));
          files.push({ key, name: file.name, type: file.type });
        }
        const meta = {
          title: String(form.get("title") || ""),
          text: String(form.get("text") || ""),
          url: String(form.get("url") || ""),
          files,
        };
        await cache.put("/__shared/meta", new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
      } catch (e) {
        // Fall through to the capture page, which explains that nothing arrived.
      }
      return Response.redirect("/capture?shared=1", 303);
    })(),
  );
});
