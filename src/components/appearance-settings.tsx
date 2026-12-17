import { useLiveQuery } from "dexie-react-hooks";
import { getAppearance, saveAppearance, type Appearance } from "@/lib/appearance";

export function AppearanceSettings() {
  const a = useLiveQuery(getAppearance, []);
  if (!a) return null;
  const set = (patch: Partial<Appearance>) => void saveAppearance({ ...a, ...patch });
  return <div className="mt-4 grid gap-3 sm:grid-cols-3">
    <label className="grid gap-1.5"><span className="text-fine text-muted-foreground">UI font</span><select className="field" value={a.ui} onChange={e => set({ ui: e.target.value as Appearance["ui"] })}><option value="inter">Inter</option><option value="geist">Geist</option><option value="jakarta">Plus Jakarta Sans</option></select></label>
    <label className="grid gap-1.5"><span className="text-fine text-muted-foreground">Reading font</span><select className="field" value={a.reading} onChange={e => set({ reading: e.target.value as Appearance["reading"] })}><option value="same">Same as UI</option><option value="serif">Source Serif 4</option><option value="literata">Literata</option></select></label>
    <label className="grid gap-1.5"><span className="text-fine text-muted-foreground">Text size</span><select className="field" value={a.size} onChange={e => set({ size: e.target.value as Appearance["size"] })}><option value="s">S · 15px</option><option value="m">M · 17px</option><option value="l">L · 19px</option></select></label>
    <div className="rounded-md border border-border bg-surface-2 p-3 sm:col-span-3" aria-label="Font preview"><h3 className="text-tagline">A clearer place to think.</h3><p className="reading-column mt-2">Save what matters. Read it slowly. Make connections you wouldn't otherwise see.</p><code className="mt-2 block font-mono text-caption">const ideas = yourBrain.find("what matters");</code></div>
    <p className="text-fine text-muted-foreground sm:col-span-3">Only the fonts you choose are loaded, bundled with the app. Code uses JetBrains Mono.</p>
  </div>;
}
