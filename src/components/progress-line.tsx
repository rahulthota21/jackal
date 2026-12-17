/** A slim progress bar with its label, for long jobs in Settings. */
export function ProgressLine({ label, done, total }: { label: string; done: number; total: number }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div role="status" className="grid gap-1.5">
      <p className="text-caption text-muted-foreground">{label}</p>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-accent"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  children,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  children: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-start gap-3 text-body">
      <input
        type="checkbox"
        role="switch"
        className="mt-0.5 size-[18px] shrink-0 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        {children}
        {hint ? <span className="block text-caption text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}
