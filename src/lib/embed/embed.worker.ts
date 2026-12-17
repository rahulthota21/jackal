/// <reference lib="webworker" />
import { env, pipeline } from "@huggingface/transformers";

/*
 * Local embeddings (feature 22): Xenova/all-MiniLM-L6-v2, 384 dimensions, running in this
 * worker so the screen never freezes. The model is downloaded once and cached by the browser.
 */

env.allowLocalModels = false;

interface Extractor {
  (texts: string[], options: { pooling: "mean"; normalize: boolean }): Promise<{
    data: Float32Array;
    dims: number[];
  }>;
}

interface ProgressInfo {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
}

const files = new Map<string, { loaded: number; total: number }>();
let extractor: Promise<Extractor> | null = null;

function load(): Promise<Extractor> {
  if (!extractor) {
    const loading = (
      pipeline as unknown as (
        task: string,
        model: string,
        options: Record<string, unknown>,
      ) => Promise<Extractor>
    )("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
      dtype: "q8",
      progress_callback: (info: ProgressInfo) => {
        if (info.status !== "progress" || !info.file || !info.total) return;
        files.set(info.file, { loaded: info.loaded ?? 0, total: info.total });
        let loaded = 0;
        let total = 0;
        for (const file of files.values()) {
          loaded += file.loaded;
          total += file.total;
        }
        self.postMessage({ type: "progress", progress: total ? loaded / total : 0 });
      },
    });
    extractor = loading;
    loading.then(
      () => self.postMessage({ type: "ready" }),
      () => {
        extractor = null;
      },
    );
  }
  return extractor;
}

self.onmessage = async (event: MessageEvent<{ id: number; texts: string[] }>) => {
  const { id, texts } = event.data;
  try {
    const model = await load();
    const output = await model(texts, { pooling: "mean", normalize: true });
    const data = new Float32Array(output.data);
    self.postMessage({ type: "result", id, data, dim: output.dims[1] ?? 384 }, { transfer: [data.buffer] });
  } catch {
    self.postMessage({ type: "error", id });
  }
};
