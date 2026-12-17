// Packs /extension into public/second-brain-extension.zip, the file Settings offers for download.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import JSZip from "jszip";

const root = new URL("../extension/", import.meta.url).pathname;
const zip = new JSZip();
const walk = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    // A fixed date keeps the zip identical when nothing changed.
    else zip.file(`second-brain-extension/${relative(root, path)}`, readFileSync(path), { date: new Date("2026-01-01T00:00:00Z") });
  }
};
walk(root);
const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
writeFileSync(new URL("../public/second-brain-extension.zip", import.meta.url), bytes);
console.log(`second-brain-extension.zip: ${bytes.length} bytes`);
