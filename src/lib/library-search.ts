import { z } from "zod";

/* URL state of the Library: search text and every filter (feature 24). */
export const librarySearchSchema = z.object({
  q: z.string().optional(),
  type: z.string().optional(),
  tag: z.string().optional(),
  collection: z.string().optional(),
  source: z.string().optional(),
  status: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  show: z.string().optional(),
});

export type LibrarySearch = z.infer<typeof librarySearchSchema>;

/** Drops empty values so the URL only carries filters that are set. */
export function cleanSearch(search: LibrarySearch): LibrarySearch {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(search)) {
    if (typeof value === "string" && value !== "") out[key] = value;
  }
  return out as LibrarySearch;
}
