import type { ProviderStatus } from "./ai/chat";
import { createStore } from "./store";

/** State of the "out of neurons" popup (feature 29); opened only for things the user asked for. */
export interface NeuronsState {
  statuses: ProviderStatus[];
  onRetry: () => void;
  /** Falls back to opening the Library when absent. */
  onShowNotes?: () => void;
}

export const neurons = createStore<NeuronsState | null>(null);
