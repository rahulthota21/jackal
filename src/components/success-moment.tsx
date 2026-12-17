import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Counts once, gently, with no library; the real value stays available to a screen reader. */
export function CountUp({ value, delay = 0 }: { value: number; delay?: number }) {
  const [shown, setShown] = useState(value);
  const previous = useRef(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(value); return; }
    let frame = 0; const from = previous.current; previous.current = value;
    const timer = setTimeout(() => {
      const start = performance.now();
      const tick = (now: number) => { const t = Math.min(1, (now - start) / 650); setShown(Math.round(from + (value - from) * (1 - (1 - t) ** 3))); if (t < 1) frame = requestAnimationFrame(tick); };
      frame = requestAnimationFrame(tick);
    }, delay);
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [value, delay]);
  return <span className="tabular-nums"><span className="sr-only">{value}</span><span aria-hidden>{shown}</span></span>;
}

export function SuccessMoment({ label = "Done", burst = false, className }: { label?: string; burst?: boolean; className?: string }) {
  return <span className={cn("inline-flex items-center gap-2", className)} role="status">
    <span className="relative inline-flex size-9 shrink-0 items-center justify-center" aria-hidden>
      <svg viewBox="0 0 40 40" className="size-9 overflow-visible"><circle cx="20" cy="20" r="17" className="success-ripple fill-none stroke-primary"/><circle cx="20" cy="20" r="16" className="success-disc fill-primary"/><path d="M12 20 L18 26 L28 14" className="success-tick fill-none stroke-primary-foreground" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
      {burst ? Array.from({ length: 12 }, (_, i) => <span key={i} className="burst-dot" style={{ "--a": `${i * 30}deg` } as React.CSSProperties}/>) : null}
    </span><span className="success-label text-caption-strong">{label}</span>
  </span>;
}
