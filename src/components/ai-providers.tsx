import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  GripVertical,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { chat, describeLastError, NoProviderError } from "@/lib/ai/chat";
import { isLocalProvider, PROVIDER_PRESETS } from "@/lib/ai/presets";
import {
  addOwnProvider,
  addProvider,
  httpUrl,
  deleteProvider,
  LIMIT_WARNING,
  limitShare,
  listProviders,
  loadModels,
  ModelLoadError,
  reorderProviders,
  updateProvider,
  usageDay,
} from "@/lib/ai/providers";
import { getRelay, providerHost } from "@/lib/ai/relay";
import { db, type AiProvider, type AiUsage } from "@/lib/db";
import { cn } from "@/lib/utils";

/** API key manager and usage meter (features 30 and 31). */
export function AiProviders() {
  const providers = useLiveQuery(() => listProviders(), []);
  const today = usageDay();
  const usage = useLiveQuery(() => db.aiUsage.where("date").equals(today).toArray(), [today]);
  const [dragging, setDragging] = useState<string | null>(null);

  const move = (id: string, toIndex: number) => {
    if (!providers) return;
    const ids = providers.map((p) => p.id).filter((other) => other !== id);
    ids.splice(Math.max(0, Math.min(toIndex, ids.length)), 0, id);
    void reorderProviders(ids);
  };

  return (
    <div>
      {providers && providers.length === 0 ? (
        <p className="text-body text-muted-foreground">
          No provider yet. Add one below, paste a free key, load its models and pick one. Until
          then, Ask shows matching passages from your notes instead of a written answer.
        </p>
      ) : null}

      <ol className="flex flex-col gap-4">
        {(providers ?? []).map((provider, index) => (
          <li
            key={provider.id}
            onDragOver={(event) => {
              if (dragging && dragging !== provider.id) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging) move(dragging, index);
              setDragging(null);
            }}
            className={cn(dragging === provider.id && "opacity-40")}
          >
            <ProviderCard
              provider={provider}
              index={index}
              count={providers?.length ?? 0}
              usage={usage?.find((row) => row.providerId === provider.id) ?? null}
              onMove={(delta) => move(provider.id, index + delta)}
              onDragStart={() => setDragging(provider.id)}
              onDragEnd={() => setDragging(null)}
            />
          </li>
        ))}
      </ol>

      <div className="mt-3">
        <p className="text-fine text-muted-foreground">Add a provider</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {PROVIDER_PRESETS.filter((preset) => preset.id !== "custom").map((preset) => (
            <Button
              key={preset.id}
              variant="outline"
              size="sm"
              className="px-4"
              title={preset.note}
              onClick={() => void addProvider(preset)}
            >
              <Plus aria-hidden />
              {preset.name}
            </Button>
          ))}
        </div>
        <OwnProviderForm />
        <p className="mt-4 text-fine leading-normal text-muted-foreground">
          Keys are stored only in this browser. They are sent to the provider you chose, directly or
          through your own relay, which passes them on without storing them. A backup holds them only
          if you ask for that, and then encrypted. Providers are tried from top to bottom; one on this
          computer (Ollama) is always tried last.
        </p>
      </div>
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-fine text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** Add any OpenAI-compatible provider: name, address, key, model and where to get a free key. */
function OwnProviderForm() {
  const empty = { name: "", baseUrl: "", apiKey: "", model: "", keyUrl: "" };
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof empty) => (event: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: event.target.value }));
  if (!open) {
    return (
      <div className="mt-2">
        <Button variant="outline" size="sm" className="px-4" onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          Add your own provider
        </Button>
      </div>
    );
  }
  return (
    <form
      className="mt-3 grid gap-3 rounded-lg border border-border bg-surface-2 p-4 sm:grid-cols-2"
      aria-label="Add your own provider"
      onSubmit={(event) => {
        event.preventDefault();
        void addOwnProvider(form).then((provider) => {
          if (!provider) return setError("Give it a name and an address that starts with https:// (or http://localhost for this computer).");
          setForm(empty);
          setError(null);
          setOpen(false);
        });
      }}
    >
      <p className="text-caption text-muted-foreground sm:col-span-2">
        Works with any service that speaks the OpenAI chat format. The model can be left empty and picked later with “Load models”.
      </p>
      <Field label="Name">
        <input className="field" required value={form.name} placeholder="My provider" onChange={set("name")} />
      </Field>
      <Field label="Base address">
        <input className="field" required value={form.baseUrl} placeholder="https://api.example.com/v1" spellCheck={false} onChange={set("baseUrl")} />
      </Field>
      <Field label="Key">
        <input className="field font-mono" type="password" autoComplete="off" value={form.apiKey} placeholder="Paste your key" onChange={set("apiKey")} />
      </Field>
      <Field label="Model name">
        <input className="field" value={form.model} placeholder="Optional for now" spellCheck={false} onChange={set("model")} />
      </Field>
      <Field label="Free key link (optional)" className="sm:col-span-2">
        <input className="field" value={form.keyUrl} placeholder="https://… the page where a free key is created" spellCheck={false} onChange={set("keyUrl")} />
      </Field>
      {error ? (
        <p className="text-caption sm:col-span-2" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm">
          Add provider
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** How to get a model running on this computer, and the fix when the browser may not call it. */
function OllamaHelp({ blocked }: { blocked: boolean }) {
  const origin = window.location.origin;
  return (
    <div className="mt-3 rounded-md border border-border bg-card p-3 text-caption" data-testid="ollama-help">
      {blocked ? (
        <p className="text-caption-strong" role="alert">
          The browser couldn't reach Ollama. Either it isn't running, or it doesn't allow this app yet. Do step 3 exactly as written, then restart
          Ollama.
        </p>
      ) : null}
      <ol className="mt-1 list-decimal space-y-1.5 pl-5 text-muted-foreground">
        <li>
          Install Ollama from <span className="font-mono">ollama.com</span> and start it.
        </li>
        <li>
          Pull a small model, 1 to 4 billion parameters, for example <code className="font-mono">ollama pull llama3.2:3b</code> or{" "}
          <code className="font-mono">ollama pull gemma3:1b</code>. With 8 GB of memory, larger models will be slow or won't fit.
        </li>
        <li>
          Allow this app to call it by setting <span className="font-mono">OLLAMA_ORIGINS</span> to this app's address, then restart Ollama:
          <ul className="mt-1 space-y-1">
            <li>
              Mac: <code className="font-mono break-all">launchctl setenv OLLAMA_ORIGINS "{origin}"</code>
            </li>
            <li>
              Windows: add a user environment variable <span className="font-mono">OLLAMA_ORIGINS</span> with the value{" "}
              <code className="font-mono break-all">{origin}</code>
            </li>
            <li>
              Linux or a terminal: <code className="font-mono break-all">OLLAMA_ORIGINS="{origin}" ollama serve</code>
            </li>
          </ul>
        </li>
        <li>Press “Load models” here and pick the one you pulled.</li>
      </ol>
      <p className="mt-2 text-muted-foreground">
        It is always tried last, after your online providers, and never goes through the relay. If your browser asks to allow access to your
        local network, allow it for this app.
      </p>
    </div>
  );
}

function ProviderCard({
  provider,
  index,
  count,
  usage,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  provider: AiProvider;
  index: number;
  count: number;
  usage: AiUsage | null;
  onMove: (delta: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<"models" | "test" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draggable, setDraggable] = useState(false);
  const [, tick] = useState(0);
  const preset = PROVIDER_PRESETS.find((p) => p.baseUrl === provider.baseUrl);
  const relay = useLiveQuery(() => getRelay(), []);
  const viaRelay = !!relay && provider.viaRelay === 1;
  const host = providerHost(provider.baseUrl);
  const local = isLocalProvider(provider.baseUrl);
  const keyUrlText = provider.keyUrl ?? preset?.keyUrl ?? "";
  // Only a real web address becomes a link.
  const keyUrl = httpUrl(keyUrlText);
  const [localBlocked, setLocalBlocked] = useState(false);

  // Keep the "resting" label honest while a cooldown runs out.
  useEffect(() => {
    if (!provider.cooldownUntil || provider.cooldownUntil < Date.now()) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [provider.cooldownUntil]);

  const save = (patch: Partial<Omit<AiProvider, "id">>) => void updateProvider(provider.id, patch);

  const fetchModels = async () => {
    setBusy("models");
    setMessage(null);
    try {
      const list = await loadModels(provider);
      setModels(list);
      setMessage(
        list.length > 0
          ? `${list.length} ${list.length === 1 ? "model" : "models"} loaded. Pick one.`
          : "The provider returned no models for this key.",
      );
    } catch (error) {
      const status = error instanceof ModelLoadError ? error.status : 0;
      setLocalBlocked(status === -2);
      setMessage(
        status === -2
          ? "Ollama couldn't be reached from the browser. The exact fix is in step 3 above."
          : 
        status === 401 || status === 403
          ? "The provider didn't accept this key."
          : status === -1
            ? `Your relay refused this provider. Add ${host ?? "its host"} to ALLOWED_HOSTS on the relay.`
            : status === 0
              ? relay
                ? "This provider couldn't be reached, directly or through your relay. Check the address and your connection."
                : "This provider can't be reached from the browser. It needs the AI relay: add its address below."
              : "The model list didn't load. Check the address and try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    setMessage(null);
    try {
      await db.aiProviders.update(provider.id, { lastError: null, cooldownUntil: null });
      await chat({
        only: provider.id,
        force: true,
        maxTokens: 8,
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
      });
      setMessage("Working. This provider answered.");
    } catch (error) {
      const kind = error instanceof NoProviderError ? error.statuses[0]?.kind : undefined;
      setMessage(
        error instanceof NoProviderError && error.reason === "none-configured"
          ? "Add a key and pick a model first."
          : kind === "invalid"
            ? "The provider didn't accept this key."
            : kind === "limit"
              ? "The provider says its limit is reached. Try again in a minute."
              : kind === "rejected"
                ? "The provider didn't accept the request. Check the model."
                : kind === "offline"
                  ? "You're offline."
                  : local
                    ? "Ollama couldn't be reached from the browser. The exact fix is in step 3 above."
                    : "The provider couldn't be reached from this browser.",
      );
      if (local && kind === "unreachable") setLocalBlocked(true);
    } finally {
      setBusy(null);
    }
  };

  const share = usage ? limitShare(provider, usage) : null;
  const status = describeLastError(provider);
  const options = models ?? (provider.model ? [provider.model] : []);

  return (
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={() => {
        setDraggable(false);
        onDragEnd();
      }}
      className="rounded-lg border border-border bg-surface-2 p-4 sm:p-4"
      data-testid="provider-card"
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
        <span
          aria-hidden
          title="Drag to reorder"
          className="hidden cursor-grab text-muted-foreground sm:block"
          onMouseDown={() => setDraggable(true)}
          onMouseUp={() => setDraggable(false)}
        >
          <GripVertical className="size-[18px]" />
        </span>
        <input
          aria-label="Provider name"
          defaultValue={provider.name}
          className="col-start-2 min-w-0 rounded-sm bg-transparent px-1 py-1 text-body-strong"
          onBlur={(event) => {
            const name = event.target.value.trim();
            if (name && name !== provider.name) save({ name });
          }}
        />
        <div className="flex shrink-0 items-center">
          <span
            className="mr-2 rounded-full border border-border px-2 py-0.5 text-fine text-muted-foreground"
            data-testid="provider-route"
            title={viaRelay ? "The browser blocked the direct route, so calls go through your relay." : "Calls go straight from this browser to the provider."}
          >
            {local ? "This computer" : viaRelay ? "Via relay" : "Direct"}
          </span>
          <span className="mr-1 text-fine text-muted-foreground">{index + 1}</span>
          <Button variant="ghost" size="icon" aria-label={`Move ${provider.name} up`} disabled={index === 0} onClick={() => onMove(-1)}>
            <ArrowUp aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Move ${provider.name} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
            <ArrowDown aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Delete ${provider.name}`} onClick={() => void deleteProvider(provider.id)}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>

      {local ? <OllamaHelp blocked={localBlocked || provider.lastError === "local_blocked"} /> : null}

      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Address" className="sm:col-span-2">
          <input
            className="field"
            defaultValue={provider.baseUrl}
            placeholder="https://example.com/v1"
            spellCheck={false}
            onBlur={(event) => {
              const baseUrl = event.target.value.trim();
              if (baseUrl !== provider.baseUrl) save({ baseUrl });
            }}
          />
        </Field>
        <Field label="API key">
          <span className="relative">
            <input
              className="field w-full pr-12 font-mono"
              type={showKey ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              defaultValue={provider.apiKey}
              placeholder={local ? "Not needed on this computer" : "Paste your key"}
              onBlur={(event) => {
                const apiKey = event.target.value.trim();
                if (apiKey !== provider.apiKey) save({ apiKey });
              }}
            />
            <button
              type="button"
              aria-label={showKey ? "Hide key" : "Show key"}
              onClick={() => setShowKey((shown) => !shown)}
              className="pressable absolute top-0 right-0 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground"
            >
              {showKey ? <EyeOff className="size-[18px]" aria-hidden /> : <Eye className="size-[18px]" aria-hidden />}
            </button>
          </span>
          {keyUrl ? (
            <a href={keyUrl} target="_blank" rel="noopener noreferrer" className="text-fine text-primary underline underline-offset-2">
              Get a free key
            </a>
          ) : null}
        </Field>
        <Field label="Model">
          <select
            className="field"
            value={provider.model}
            onChange={(event) => save({ model: event.target.value })}
          >
            <option value="">{models ? "Choose a model" : "Load models first"}</option>
            {options.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </Field>
        {local ? null : (
          <Field label="Free key link" className="sm:col-span-2">
            <input
              className="field"
              defaultValue={keyUrlText}
              placeholder="The page where a free key for this provider is created"
              spellCheck={false}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (next !== keyUrlText) save({ keyUrl: next });
              }}
            />
          </Field>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2">
        <Button variant="secondary" size="sm" disabled={busy !== null || (!provider.apiKey && !local) || !provider.baseUrl} onClick={() => void fetchModels()}>
          {busy === "models" ? "Loading…" : "Load models"}
        </Button>
        <Button variant="secondary" size="sm" disabled={busy !== null || (!provider.apiKey && !local) || !provider.model} onClick={() => void test()}>
          {busy === "test" ? "Testing…" : "Test"}
        </Button>
        {viaRelay ? (
          <Button variant="ghost" size="sm" onClick={() => save({ viaRelay: 0 })}>
            Try direct again
          </Button>
        ) : null}
        <label className="ml-auto flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-2 text-caption">
          <input
            type="checkbox"
            role="switch"
            className="size-[18px] accent-primary"
            checked={provider.enabled === 1}
            onChange={(event) => save({ enabled: event.target.checked ? 1 : 0 })}
          />
          Enabled
        </label>
      </div>

      {message || status ? (
        <p className="mt-2 text-caption text-muted-foreground" role="status">
          {message ?? status}
          {!message && provider.cooldownUntil && provider.cooldownUntil > Date.now()
            ? ` until ${new Date(provider.cooldownUntil).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
            : ""}
        </p>
      ) : null}

      <div className="mt-4 grid items-end gap-4 border-t border-border pt-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <div>
          <p className="text-fine text-muted-foreground">Today</p>
          <p className="mt-1 text-caption" data-testid="provider-usage">
            {usage?.requests ?? 0} {(usage?.requests ?? 0) === 1 ? "request" : "requests"}
            {provider.dailyLimit ? ` of ${provider.dailyLimit}` : ""} ·{" "}
            {(usage?.tokensIn ?? 0).toLocaleString()} tokens in · {(usage?.tokensOut ?? 0).toLocaleString()} out
          </p>
          {share !== null ? (
            <>
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-accent"
                role="progressbar"
                aria-label="Share of daily limit used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round(share * 100))}
              >
                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, share * 100)}%` }} />
              </div>
              {share >= LIMIT_WARNING ? (
                <p className="mt-2 text-caption-strong" role="status">
                  {share >= 1
                    ? "Daily limit reached. This provider is skipped until tomorrow."
                    : `${Math.round(share * 100)}% of today's limit used.`}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        <Field label="Daily request limit">
          <input
            className="field"
            type="number"
            min={0}
            inputMode="numeric"
            placeholder="No limit"
            defaultValue={provider.dailyLimit ?? ""}
            onBlur={(event) => {
              const value = Number(event.target.value);
              const dailyLimit = event.target.value.trim() && value > 0 ? Math.floor(value) : null;
              if (dailyLimit !== provider.dailyLimit) save({ dailyLimit });
            }}
          />
        </Field>
      </div>
    </div>
  );
}
