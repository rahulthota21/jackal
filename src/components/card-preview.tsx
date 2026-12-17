import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { db, type Item } from "@/lib/db";
import { ensurePreview } from "@/lib/previews";

function LocalPicture({ refId }: { refId: string }) {
  const file = useLiveQuery(() => db.files.get(refId), [refId]); const [url, setUrl] = useState("");
  useEffect(() => { if (!file) return; const u = URL.createObjectURL(file.blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [file]);
  return url ? <img src={url} alt="" loading="lazy" width={480} height={260} className="h-full w-full object-cover object-top"/> : <div className="skeleton h-full w-full"/>;
}
export function CardPreview({ item }: { item: Item }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (item.type !== "pdf" && item.type !== "voice") return;
    const el = root.current; if (!el) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { void ensurePreview(item.id); observer.disconnect(); } }, { rootMargin: "150px" });
    observer.observe(el); return () => observer.disconnect();
  }, [item.id, item.type]);
  const refs = useLiveQuery(async () => item.type === "image" ? (await db.files.where("itemId").equals(item.id).toArray()).filter(f => f.mime.startsWith("image/")).map(f => f.id).slice(0, 4) : [], [item.id, item.type]);
  const preview = item.sourceMeta["thumbnail"] ?? item.sourceMeta["previewFile"];
  const wave = item.sourceMeta["waveform"];
  if (item.type === "code") return <div className="mt-2 rounded-sm border border-border bg-surface-2 p-2"><p className="text-fine text-muted-foreground">{String(item.sourceMeta["language"] || "Code")}</p><pre className="mt-1 line-clamp-3 overflow-hidden font-mono text-fine whitespace-pre-wrap">{item.content.slice(0, 250)}</pre></div>;
  if (item.type === "voice") return <div ref={root} className="mt-2 h-12"><svg viewBox="0 0 176 40" className="h-10 w-full text-primary" aria-label="Voice waveform">{(Array.isArray(wave) ? wave : Array.from({ length: 44 }, () => .08)).map((v, i) => <rect key={i} x={i * 4} y={20 - Number(v) * 17} width="2" height={Math.max(2, Number(v) * 34)} rx="1" fill="currentColor"/>)}</svg></div>;
  if (item.type === "image" && refs?.length) return <div className="mt-2 grid h-32 grid-cols-2 gap-1 overflow-hidden rounded-sm">{refs.map(refId => <div key={refId} className={refs.length === 1 ? "col-span-2" : ""}><LocalPicture refId={refId}/></div>)}</div>;
  if (typeof preview === "string") return <div ref={root} className="mt-2 h-32 overflow-hidden rounded-sm border border-border"><LocalPicture refId={preview}/></div>;
  if (item.type === "pdf") return <div ref={root} className="skeleton mt-2 h-32" aria-hidden/>;
  if (item.type === "link" && item.url) {
    let domain = ""; try { domain = new URL(item.url).hostname; } catch { /* pasted malformed address */ }
    return <div className="mt-1 flex items-center gap-1.5 text-fine text-muted-foreground"><span className="inline-flex size-5 shrink-0 items-center justify-center rounded-xs border border-border bg-accent font-semibold" aria-hidden>{domain[0]?.toUpperCase()}</span><span className="truncate">{domain}</span></div>;
  }
  return null;
}
