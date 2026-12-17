import { toast } from "sonner";

import { runExport } from "./export";
import { formatBytes } from "./format";

/** Export with calm, plain feedback; shared by Settings and the command palette. */
export function exportEverything(): Promise<void> {
  return runExport({
    done: (result) =>
      toast("Export downloaded", {
        description: `${result.itemCount} ${result.itemCount === 1 ? "item" : "items"} · ${formatBytes(result.blob.size)}`,
      }),
    ready: (result, download) =>
      toast("Your export is ready", {
        description: `${result.itemCount} items · ${formatBytes(result.blob.size)}`,
        duration: Infinity,
        action: { label: "Download", onClick: download },
      }),
    failed: () =>
      toast("The export didn't finish", {
        description: "Nothing was changed. Please try again.",
      }),
  });
}
