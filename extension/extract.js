/*
 * Runs inside the page being saved. Reads the address, title, description, preview picture
 * and the readable article text (Mozilla Readability, loaded just before this file).
 * Nothing is sent anywhere from here: the result goes back to the extension.
 */
(() => {
  if (window.__secondBrainExtract) return;

  const MAX_TEXT = 300000;
  const MAX_IMAGE_EDGE = 1200;
  const MAX_IMAGE_CHARS = 2000000;

  const meta = (...names) => {
    for (const name of names) {
      const el = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
      const value = el && el.getAttribute("content");
      if (value && value.trim()) return value.trim();
    }
    return "";
  };

  const clean = (text) => text.replace(/[ \t\u00a0]+/g, " ");

  /** Inline text of a node: bold and code keep their marks, links keep their words. */
  function inlineText(node) {
    let out = "";
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += clean(child.textContent || "").replace(/\n+/g, " ");
      else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName;
        if (tag === "BR") out += "\n";
        else if (tag === "IMG" || tag === "SVG" || tag === "SCRIPT" || tag === "STYLE") continue;
        else if (tag === "STRONG" || tag === "B") {
          const inner = inlineText(child).trim();
          if (inner) out += `**${inner}**`;
        } else if (tag === "CODE") {
          const inner = (child.textContent || "").trim();
          if (inner) out += `\`${inner}\``;
        } else out += inlineText(child);
      }
    }
    return out;
  }

  const BLOCKS = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "FIGURE", "FIGCAPTION", "UL", "OL", "LI", "BLOCKQUOTE", "PRE", "TABLE", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "DL", "DT", "DD", "TR"]);
  const hasBlockChild = (el) => [...el.children].some((child) => BLOCKS.has(child.tagName));

  /** The article as plain Markdown-like text: headings, paragraphs, lists, quotes and code. */
  function toText(root) {
    const parts = [];
    const push = (text) => {
      const trimmed = text.replace(/[ \t]+\n/g, "\n").trim();
      if (trimmed) parts.push(trimmed);
    };
    const walk = (el, quote) => {
      const tag = el.tagName;
      const q = quote ? "> " : "";
      if (/^H[1-6]$/.test(tag)) return push(`${"#".repeat(Math.min(3, Number(tag[1])))} ${inlineText(el).trim()}`);
      if (tag === "PRE") return push("```\n" + (el.textContent || "").replace(/\s+$/, "") + "\n```");
      if (tag === "HR" || tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "IMG") return;
      if (tag === "UL" || tag === "OL") {
        const lines = [];
        let n = 1;
        for (const li of el.children) {
          if (li.tagName !== "LI") continue;
          const text = inlineText(li).replace(/\s*\n\s*/g, " ").trim();
          if (text) lines.push(`${q}${tag === "OL" ? `${n}. ` : "- "}${text}`);
          n += 1;
        }
        return push(lines.join("\n"));
      }
      if (tag === "TABLE") {
        const rows = [...el.querySelectorAll("tr")].map((tr) => [...tr.children].map((cell) => inlineText(cell).trim()).join(" | "));
        return push(rows.filter(Boolean).join("\n"));
      }
      if (tag === "BLOCKQUOTE") {
        if (hasBlockChild(el)) for (const child of el.children) walk(child, true);
        else push(inlineText(el).trim().split("\n").map((line) => `> ${line}`).join("\n"));
        return;
      }
      if (hasBlockChild(el)) {
        // Mixed content: loose text between blocks becomes its own paragraph.
        let loose = "";
        const flush = () => {
          if (loose.trim()) push(q + loose.trim());
          loose = "";
        };
        for (const child of el.childNodes) {
          if (child.nodeType === Node.ELEMENT_NODE && BLOCKS.has(child.tagName)) {
            flush();
            walk(child, quote);
          } else if (child.nodeType === Node.ELEMENT_NODE) loose += inlineText({ childNodes: [child] });
          else if (child.nodeType === Node.TEXT_NODE) loose += clean(child.textContent || "").replace(/\n+/g, " ");
        }
        return flush();
      }
      push(q + inlineText(el).trim());
    };
    walk(root, false);
    return parts.join("\n\n").replace(/\n{3,}/g, "\n\n");
  }

  /** The preview picture, read here and made small, so the app never loads anything from the web. */
  async function previewImage(address) {
    if (!address) return "";
    try {
      const url = new URL(address, location.href).href;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const response = await fetch(url, { credentials: "omit", signal: controller.signal });
      clearTimeout(timer);
      if (!response.ok) return "";
      const blob = await response.blob();
      if (!blob.type.startsWith("image/") || blob.size > 12 * 1024 * 1024) return "";
      const bitmap = await createImageBitmap(blob);
      const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.82);
      return data.length <= MAX_IMAGE_CHARS ? data : "";
    } catch {
      // The site doesn't share its picture with other pages: the page is saved without it.
      return "";
    }
  }

  window.__secondBrainExtract = async (mode) => {
    const clip = {
      mode: mode === "selection" ? "selection" : "page",
      url: location.href,
      title: meta("og:title", "twitter:title") || document.title || location.href,
      description: meta("og:description", "description", "twitter:description"),
      siteName: meta("og:site_name"),
      byline: meta("author", "article:author"),
      text: "",
    };
    if (clip.mode === "selection") {
      clip.text = String(window.getSelection() || "").trim().slice(0, MAX_TEXT);
      return clip;
    }
    try {
      const article = new Readability(document.cloneNode(true)).parse();
      if (article) {
        if (article.title) clip.title = article.title;
        if (article.byline && !clip.byline) clip.byline = article.byline;
        if (article.siteName && !clip.siteName) clip.siteName = article.siteName;
        if (article.excerpt && !clip.description) clip.description = article.excerpt;
        const holder = new DOMParser().parseFromString(article.content || "", "text/html").body;
        clip.text = toText(holder) || (article.textContent || "").trim();
      }
    } catch {
      // Fall through to the page's own text.
    }
    if (!clip.text) clip.text = (document.body ? document.body.innerText : "").trim();
    clip.text = clip.text.slice(0, MAX_TEXT);
    clip.image = await previewImage(meta("og:image", "og:image:url", "twitter:image", "twitter:image:src"));
    return clip;
  };
})();
