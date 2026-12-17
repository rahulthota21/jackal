import { useCallback, useEffect, useState } from "react";
import { setSetting } from "./db";

/* Light / dark / system theme (feature 49). localStorage mirrors the setting so the
   first paint is already in the right theme; the settings table is the durable copy. */

export type Theme = "light" | "dark" | "system";
export const THEME_KEY = "sb-theme";

/** Runs in <head> before first paint. */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}")||"system";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

function applyTheme(theme: Theme): void {
  const dark =
    theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

const listeners = new Set<() => void>();

export function setTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode: the theme still applies for this visit.
  }
  applyTheme(theme);
  void setSetting("theme", theme);
  for (const listener of listeners) listener();
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setLocal] = useState<Theme>("system");

  useEffect(() => {
    const sync = () => setLocal(readTheme());
    sync();
    listeners.add(sync);
    const media = matchMedia("(prefers-color-scheme: dark)");
    const onSystem = () => applyTheme(readTheme());
    media.addEventListener("change", onSystem);
    return () => {
      listeners.delete(sync);
      media.removeEventListener("change", onSystem);
    };
  }, []);

  const set = useCallback((next: Theme) => setTheme(next), []);
  return [theme, set];
}
