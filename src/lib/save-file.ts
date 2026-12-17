/*
 * Saving a large file. Chrome and Edge can write straight to a file the user picks, piece by
 * piece; other browsers (and embedded previews, where the picker is refused) get the file
 * collected in the browser first and then downloaded.
 */

type SaveTarget = WritableStream<Uint8Array> & { abort: () => Promise<void> };
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ name: string; createWritable: () => Promise<SaveTarget> }>;

export type PickedFile = { kind: "file"; name: string; writable: SaveTarget } | { kind: "cancelled" } | { kind: "unavailable" };

/** Must be called straight from a click. */
export async function pickZipFile(suggestedName: string): Promise<PickedFile> {
  const picker = (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (typeof picker !== "function") return { kind: "unavailable" };
  try {
    const handle = await picker({ suggestedName, types: [{ description: "Zip archive", accept: { "application/zip": [".zip"] } }] });
    return { kind: "file", name: handle.name, writable: await handle.createWritable() };
  } catch (error) {
    return (error as DOMException).name === "AbortError" ? { kind: "cancelled" } : { kind: "unavailable" };
  }
}

export async function streamToBlob(stream: ReadableStream<Uint8Array>, type = "application/zip"): Promise<Blob> {
  return new Blob([await new Response(stream).blob()], { type });
}
