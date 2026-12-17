import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/** Three dots that take turns hopping: "something is being written". */
export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)} aria-hidden>
      <span className="typing-dot" />
      <span className="typing-dot" />
      <span className="typing-dot" />
    </span>
  );
}

const NODES: [number, number][] = [
  [6, 22],
  [20, 8],
  [34, 20],
  [48, 6],
  [62, 18],
];

/** A signal running along a small chain of notes; each one lights up as it passes. */
function Synapse() {
  return (
    <svg viewBox="0 0 68 28" className="h-7 w-[68px] shrink-0 overflow-visible" aria-hidden>
      <path d="M6 22 L20 8 L34 20 L48 6 L62 18" fill="none" className="stroke-border" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {NODES.map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="3" className="synapse-node fill-primary" style={{ "--i": i } as React.CSSProperties} />
      ))}
      <circle r="2.5" className="synapse-pulse fill-primary" />
    </svg>
  );
}

const STEPS = ["Searching your notes", "Reading the closest passages", "Connecting the dots", "Putting it into words"];

/**
 * Shown while Ask is working. The steps describe the work in order and stop on the last
 * one; a screen reader hears one calm line instead of every change.
 */
export function Thinking({ steps = STEPS, label = "Searching your notes…" }: { steps?: string[]; label?: string }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (step >= steps.length - 1) return;
    const timer = setTimeout(() => setStep(step + 1), 1500);
    return () => clearTimeout(timer);
  }, [step, steps.length]);

  return (
    <div role="status" className="animate-rise flex w-fit max-w-full items-center gap-3 rounded-3xl rounded-bl-sm border border-border bg-card py-2.5 pr-4 pl-3">
      <span className="sr-only">{label}</span>
      <Synapse />
      <span key={step} className="animate-rise min-w-0 truncate text-caption text-muted-foreground" aria-hidden>
        {steps[step]}
      </span>
      <TypingDots className="shrink-0 text-primary" />
    </div>
  );
}

const BURST_ANGLES = Array.from({ length: 12 }, (_, i) => i * 30);

/** A ring that draws itself, a tick, and a small burst: the reward for finishing. */
export function DoneMark({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-flex size-14 items-center justify-center", className)} aria-hidden>
      <svg viewBox="0 0 56 56" className="size-14 -rotate-90">
        <circle cx="28" cy="28" r="24" fill="none" className="done-ring stroke-primary" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <svg viewBox="0 0 56 56" className="absolute inset-0 size-14">
        <path d="M18 29 L25 36 L39 21" fill="none" className="done-check stroke-primary" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {BURST_ANGLES.map((angle) => (
        <span key={angle} className="burst-dot" style={{ "--a": `${angle}deg` } as React.CSSProperties} />
      ))}
    </span>
  );
}
