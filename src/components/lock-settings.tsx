import { useState } from "react";

import { Button } from "@/components/ui/button";
import { lockNow, privacy, removeLock, setIdleMinutes, setLock, type LockMode } from "@/lib/privacy";
import { useStore } from "@/lib/store";

const IDLE_CHOICES = [1, 5, 15, 30, 60];

/** App lock (feature 46): a PIN or passphrase before the app opens, and after a pause. */
export function LockSettings() {
  const state = useStore(privacy);
  const [mode, setMode] = useState<LockMode>("pin");
  const [secret, setSecret] = useState("");
  const [minutes, setMinutes] = useState(5);
  const [busy, setBusy] = useState(false);

  const idleSelect = (value: number, onChange: (next: number) => void) => (
    <label className="flex flex-col gap-1.5 sm:max-w-xs">
      <span className="text-fine text-muted-foreground">Lock after this long without activity</span>
      <select className="field" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {IDLE_CHOICES.map((choice) => (
          <option key={choice} value={choice}>
            {choice === 60 ? "1 hour" : `${choice} minute${choice === 1 ? "" : "s"}`}
          </option>
        ))}
      </select>
    </label>
  );

  if (state.lock !== "none") {
    return (
      <div className="grid gap-4">
        <p className="text-body">
          On. The app asks for your {state.lock === "pin" ? "PIN" : "passphrase"} when it opens and after a pause.
        </p>
        {idleSelect(state.idleMinutes, (next) => void setIdleMinutes(next))}
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={lockNow}>
            Lock now
          </Button>
          <Button variant="ghost" onClick={() => void removeLock()}>
            Remove the lock
          </Button>
        </div>
      </div>
    );
  }

  const tooShort = mode === "pin" ? !/^\d{4,12}$/.test(secret) : secret.length < 8;
  const choices: { value: LockMode; label: string }[] = [
    { value: "pin", label: "PIN" },
    { value: "passphrase", label: "Passphrase" },
  ];
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void setLock(mode, secret, minutes)
          .then(() => setSecret(""))
          .finally(() => setBusy(false));
      }}
    >
      <p className="text-body text-muted-foreground">
        Off. A lock asks for a PIN or passphrase when the app opens and after a pause. It keeps people
        who pick up your unlocked device out of the app; it does not encrypt the data in this browser.
      </p>
      <div role="radiogroup" aria-label="Unlock with" className="flex flex-wrap gap-3">
        {choices.map((choice) => (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={mode === choice.value}
            onClick={() => {
              setMode(choice.value);
              setSecret("");
            }}
            className={`pressable inline-flex min-h-9 pointer-coarse:min-h-11 items-center rounded-full border bg-card px-4 text-caption ${
              mode === choice.value ? "border-2 border-ring px-[15px] font-semibold" : "border-border"
            }`}
          >
            {choice.label}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1.5 sm:max-w-xs">
        <span className="text-fine text-muted-foreground">
          {mode === "pin" ? "PIN (4 to 12 digits)" : "Passphrase (8 characters or more)"}
        </span>
        <input
          className="field-pill"
          type="password"
          autoComplete="new-password"
          inputMode={mode === "pin" ? "numeric" : "text"}
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
        />
      </label>
      {idleSelect(minutes, setMinutes)}
      <div>
        <Button type="submit" disabled={busy || tooShort}>
          {busy ? "Turning on…" : "Turn on the lock"}
        </Button>
      </div>
    </form>
  );
}
