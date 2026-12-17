import { Lock } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { initPrivacy, privacy, unlock, watchIdle } from "@/lib/privacy";
import { useStore } from "@/lib/store";

/** App lock (feature 46): nothing of the app is rendered until the PIN or passphrase is entered. */
export function LockGate({ children }: { children: ReactNode }) {
  const state = useStore(privacy);

  useEffect(() => {
    void initPrivacy().catch(() => privacy.set((s) => ({ ...s, ready: true })));
    return watchIdle();
  }, []);

  if (!state.ready) return <div className="min-h-dvh bg-background" />;
  if (state.locked) return <LockScreen mode={state.lock} />;
  return <>{children}</>;
}

function LockScreen({ mode }: { mode: string }) {
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const pin = mode === "pin";

  const submit = async () => {
    if (!secret) return;
    setBusy(true);
    const ok = await unlock(secret).catch(() => false);
    setBusy(false);
    if (!ok) {
      setWrong(true);
      setSecret("");
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4">
      <form
        className="surface-card w-full max-w-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Lock className="size-7 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <h1 className="mt-4 text-tagline">Second Brain is locked</h1>
        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-fine text-muted-foreground">{pin ? "PIN" : "Passphrase"}</span>
          <input
            className="field-pill"
            type="password"
            autoFocus
            autoComplete="current-password"
            inputMode={pin ? "numeric" : "text"}
            value={secret}
            aria-invalid={wrong}
            aria-describedby={wrong ? "lock-wrong" : undefined}
            onChange={(event) => {
              setSecret(event.target.value);
              setWrong(false);
            }}
          />
        </label>
        <p id="lock-wrong" className="mt-2 min-h-5 text-caption text-muted-foreground" role="status">
          {wrong ? `That ${pin ? "PIN" : "passphrase"} doesn't match. Please try again.` : busy ? "Checking…" : ""}
        </p>
        <Button type="submit" className="mt-3" disabled={busy || !secret}>
          Unlock
        </Button>
      </form>
    </main>
  );
}
