/** Reciprocal rank fusion (feature 22): merges ranked lists; earlier ranks in more lists win. */
export function rrf(lists: string[][], k = 60): string[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
    });
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** Dot product; equals cosine similarity because every stored vector is normalized. */
export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

/** Embedding similarity above this means "the same thing saved twice" (feature 19). */
export const DUPLICATE_SIMILARITY = 0.95;

export function isDuplicateScore(score: number): boolean {
  return score > DUPLICATE_SIMILARITY;
}
