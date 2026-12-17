/* Provider presets (feature 28). Model names are never hardcoded: they are loaded from the provider. */

export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  /** Where to create a free key. */
  keyUrl: string | null;
  note: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    note: "Fast, with a free tier.",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    keyUrl: "https://aistudio.google.com/apikey",
    note: "Free tier through Google AI Studio.",
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    keyUrl: "https://build.nvidia.com",
    note: "Free credits. Browsers can't call it directly, so it needs the AI relay.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    note: "Only free models are listed.",
  },
  {
    id: "ollama",
    name: "Ollama (on this computer)",
    baseUrl: "http://localhost:11434/v1",
    keyUrl: null,
    note: "Runs on your own computer: no key, no limits, works offline. Always tried last.",
  },
  {
    id: "custom",
    name: "Custom",
    baseUrl: "",
    keyUrl: null,
    note: "Any OpenAI-compatible address.",
  },
];

/** A provider running on this computer (Ollama and the like): no key needed, never sent through the relay. */
export function isLocalProvider(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl.trim()).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

/** Remote providers in their own order first, local ones last: the computer's own model is the safety net. */
export function fallbackOrder<T extends { baseUrl: string }>(providers: T[]): T[] {
  return [...providers.filter((p) => !isLocalProvider(p.baseUrl)), ...providers.filter((p) => isLocalProvider(p.baseUrl))];
}

export function isOpenRouter(baseUrl: string): boolean {
  return /(^|\/\/|\.)openrouter\.ai\b/i.test(baseUrl);
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}
