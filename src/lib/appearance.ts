import { getSetting, setSetting } from "./db";

export type UiFont = "inter" | "geist" | "jakarta";
export type ReadingFont = "same" | "serif" | "literata";
export interface Appearance { ui: UiFont; reading: ReadingFont; size: "s" | "m" | "l" }
export const DEFAULT_APPEARANCE: Appearance = { ui: "inter", reading: "same", size: "s" };
export const TEXT_SIZES = { s: 15, m: 17, l: 19 };

// These imports only resolve the bundled file addresses. FontFace loads only the chosen ones.
const fonts = {
  inter: () => import("@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2?url"),
  geist: () => import("@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url"),
  jakarta: () => import("@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url"),
  serif: () => import("@fontsource-variable/source-serif-4/files/source-serif-4-latin-opsz-normal.woff2?url"),
  literata: () => import("@fontsource-variable/literata/files/literata-latin-opsz-normal.woff2?url"),
  mono: () => import("@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url"),
};
const loaded = new Map<string, Promise<void>>();
async function load(name: keyof typeof fonts): Promise<void> {
  if (!loaded.has(name)) loaded.set(name, (async () => {
    const { default: url } = await fonts[name]();
    const face = new FontFace(`SB-${name}`, `url("${url}")`, { weight: "100 900", display: "swap" });
    await face.load(); document.fonts.add(face);
  })());
  return loaded.get(name);
}
export async function applyAppearance(a: Appearance): Promise<void> {
  await Promise.all([load(a.ui), load("mono"), ...(a.reading === "same" ? [] : [load(a.reading)])]);
  const style = document.documentElement.style;
  style.setProperty("--font-sans", `"SB-${a.ui}", system-ui, sans-serif`);
  style.setProperty("--font-mono", '"SB-mono", ui-monospace, monospace');
  style.setProperty("--font-reading", a.reading === "same" ? "var(--font-sans)" : `"SB-${a.reading}", Georgia, serif`);
  style.setProperty("--text-size", `${TEXT_SIZES[a.size]}px`);
  style.setProperty("--reading-size", `${TEXT_SIZES[a.size]}px`);
}
export function getAppearance(): Promise<Appearance> { return getSetting("appearance", DEFAULT_APPEARANCE); }
export async function saveAppearance(a: Appearance): Promise<void> { await setSetting("appearance", a); await applyAppearance(a); }
