import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { cleanRelay, getRelay, setRelay, testRelay } from "@/lib/ai/relay";

/** Settings → AI → "AI relay address": the user's own Cloudflare Worker for providers that block browser calls. */
export function RelaySettings() {
  const saved = useLiveQuery(() => getRelay(), []);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (saved !== undefined) setValue(saved ?? "");
  }, [saved]);

  const save = async (): Promise<boolean> => {
    const trimmed = value.trim();
    if (!trimmed) {
      await setRelay(null);
      setNote(null);
      return false;
    }
    if (!cleanRelay(trimmed)) {
      setNote("That doesn't look like a web address. It should start with https:// and end in .workers.dev or your own domain.");
      return false;
    }
    await setRelay(trimmed);
    return true;
  };

  const test = async () => {
    setBusy(true);
    setNote(null);
    try {
      if (!(await save())) return;
      const result = await testRelay(value);
      setNote(
        result.ok
          ? `Working. The relay answers and allows ${result.hosts.length} provider ${result.hosts.length === 1 ? "host" : "hosts"}: ${result.hosts.join(", ")}.`
          : result.reason === "offline"
            ? "You're offline, so the relay can't be tested right now."
            : result.reason === "not-relay"
              ? "Something answered at that address, but it isn't the relay. Check that relay/worker.js is what's deployed there."
              : `No answer the browser may read. Check the address, and that ALLOWED_ORIGIN on the relay is exactly ${window.location.origin}`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 border-t border-border pt-4">
      <label htmlFor="ai-relay" className="text-body">
        AI relay address
      </label>
      <p className="mt-1 text-caption text-muted-foreground">
        Optional. Some providers refuse calls made straight from a web page. Your own free relay passes those calls
        on without storing anything. The README explains how to set one up in a few minutes. Each provider is tried
        directly first; the relay is used only where that is blocked.
      </p>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2" data-testid="relay-row">
        <input
          id="ai-relay"
          className="field min-w-0"
          type="url"
          inputMode="url"
          spellCheck={false}
          autoComplete="off"
          placeholder="https://second-brain-relay.your-name.workers.dev"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onBlur={() => void save()}
        />
        <Button type="button" variant="secondary" size="sm" disabled={busy || !value.trim()} onClick={() => void test()}>
          {busy ? "Testing…" : "Test"}
        </Button>
      </div>
      {note ? (
        <p className="mt-2 text-caption text-muted-foreground" role="status" data-testid="relay-note">
          {note}
        </p>
      ) : null}
    </div>
  );
}
