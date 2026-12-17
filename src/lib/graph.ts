import { db, type Fact, type Item, type ItemLink, type ItemType } from "./db";

/*
 * Graph data (features 16 and 8): items joined by [[links]] (solid), by the tags they share
 * (thin), and by suggested links (dashed: nearly the same meaning). People and projects found
 * in facts can join as nodes of their own. Everything here is pure except localGraph().
 */

export type NodeKind = "item" | "tag" | "person" | "project";
export type EdgeKind = "link" | "tag" | "suggested" | "fact";

export interface GraphNode {
  id: string;
  label: string;
  kind: NodeKind;
  /** Number of connections; drives the dot size. */
  degree: number;
  collectionId?: string | null;
  type?: ItemType;
}
export interface GraphEdge {
  source: string;
  target: string;
  kind: EdgeKind;
}

export const MAX_GRAPH_ITEMS = 5000;
/** Suggested links: embedding similarity above this, at most this many per item. */
export const SUGGEST_MIN_SCORE = 0.8;
export const SUGGEST_PER_ITEM = 3;

export interface GraphFilters {
  type?: string | undefined;
  tag?: string | undefined;
  collectionIds?: string[] | undefined;
  from?: number | undefined;
  to?: number | undefined;
}

export interface GraphOptions {
  filters?: GraphFilters;
  /** Pairs of item ids that mean nearly the same (see suggestPairs). */
  suggested?: [string, string][];
  /** Facts to draw people and projects from. */
  facts?: Pick<Fact, "itemId" | "kind" | "value">[];
  people?: boolean;
  projects?: boolean;
  maxItems?: number;
}

function passes(item: Item, f: GraphFilters | undefined): boolean {
  if (item.deletedAt !== null) return false;
  if (!f) return true;
  if (f.type && item.type !== f.type) return false;
  if (f.tag && !item.tags.includes(f.tag)) return false;
  if (f.collectionIds && !(item.collectionId && f.collectionIds.includes(item.collectionId))) return false;
  if (f.from !== undefined && item.capturedAt < f.from) return false;
  if (f.to !== undefined && item.capturedAt > f.to) return false;
  return true;
}

const norm = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

/** Items appear when something joins them to another node. */
export function buildGraph(items: Item[], links: ItemLink[], options: GraphOptions = {}): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const live = new Map(items.filter((item) => passes(item, options.filters)).map((item) => [item.id, item]));
  const edges: GraphEdge[] = [];
  const linked = new Set<string>();
  for (const link of links) {
    if (live.has(link.fromItemId) && live.has(link.toItemId)) {
      edges.push({ source: link.fromItemId, target: link.toItemId, kind: "link" });
      linked.add(`${link.fromItemId}|${link.toItemId}`).add(`${link.toItemId}|${link.fromItemId}`);
    }
  }
  // A tag is a hub its items hang from: the edge count stays in step with the item count.
  const hubs = new Map<string, { label: string; kind: NodeKind; ids: Set<string> }>();
  const hang = (hubId: string, label: string, kind: NodeKind, itemId: string) => {
    const hub = hubs.get(hubId) ?? { label, kind, ids: new Set<string>() };
    hub.ids.add(itemId);
    hubs.set(hubId, hub);
  };
  for (const item of live.values()) for (const tag of item.tags) hang(`tag:${tag}`, `#${tag}`, "tag", item.id);
  for (const fact of options.facts ?? []) {
    if (!live.has(fact.itemId)) continue;
    const key = norm(fact.value);
    if (!key) continue;
    if (fact.kind === "person" && options.people) hang(`person:${key}`, fact.value, "person", fact.itemId);
    if (fact.kind === "project" && options.projects) hang(`project:${key}`, fact.value, "project", fact.itemId);
  }
  for (const [hubId, hub] of hubs) {
    // A tag on one item joins nothing; a person or project is worth showing even once.
    if (hub.kind === "tag" && hub.ids.size < 2) continue;
    for (const id of hub.ids) edges.push({ source: id, target: hubId, kind: hub.kind === "tag" ? "tag" : "fact" });
  }
  for (const [a, b] of options.suggested ?? []) {
    if (a !== b && live.has(a) && live.has(b) && !linked.has(`${a}|${b}`)) {
      edges.push({ source: a, target: b, kind: "suggested" });
      linked.add(`${a}|${b}`).add(`${b}|${a}`);
    }
  }

  // Keep the newest connected items when there are too many to draw comfortably.
  const max = options.maxItems ?? MAX_GRAPH_ITEMS;
  const connected = new Set<string>();
  for (const edge of edges) {
    if (live.has(edge.source)) connected.add(edge.source);
    if (live.has(edge.target)) connected.add(edge.target);
  }
  let kept = connected;
  if (connected.size > max) {
    kept = new Set([...connected].sort((a, b) => (live.get(b)?.capturedAt ?? 0) - (live.get(a)?.capturedAt ?? 0)).slice(0, max));
  }
  const isHub = (id: string) => hubs.has(id);
  const keptEdges = edges.filter((edge) => kept.has(edge.source) && (isHub(edge.target) || kept.has(edge.target)));
  const degree = new Map<string, number>();
  for (const edge of keptEdges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  const nodes: GraphNode[] = [];
  for (const [id, count] of degree) {
    const item = live.get(id);
    if (item) nodes.push({ id, label: item.title || "Untitled", kind: "item", degree: count, collectionId: item.collectionId, type: item.type });
    else {
      const hub = hubs.get(id);
      if (!hub || (hub.kind === "tag" && count < 2)) continue;
      nodes.push({ id, label: hub.label, kind: hub.kind, degree: count });
    }
  }
  const ids = new Set(nodes.map((node) => node.id));
  const finalEdges = keptEdges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  const used = new Set<string>();
  for (const edge of finalEdges) used.add(edge.source).add(edge.target);
  return { nodes: nodes.filter((node) => used.has(node.id)), edges: finalEdges };
}

/** The part of a graph within `steps` connections of one node. */
export function neighborhood(graph: { nodes: GraphNode[]; edges: GraphEdge[] }, centerId: string, steps = 2, maxNodes = 80): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const next = new Map<string, string[]>();
  for (const edge of graph.edges) {
    next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
    next.set(edge.target, [...(next.get(edge.target) ?? []), edge.source]);
  }
  const seen = new Set([centerId]);
  let frontier = [centerId];
  for (let step = 0; step < steps && seen.size < maxNodes; step += 1) {
    const reached: string[] = [];
    for (const id of frontier) {
      for (const other of next.get(id) ?? []) {
        if (seen.has(other) || seen.size >= maxNodes) continue;
        seen.add(other);
        reached.push(other);
      }
    }
    frontier = reached;
  }
  return { nodes: graph.nodes.filter((node) => seen.has(node.id)), edges: graph.edges.filter((edge) => seen.has(edge.source) && seen.has(edge.target)) };
}

/** The local graph of one item (2 steps), read straight from the indexes instead of loading every item. */
export async function localGraph(itemId: string, steps = 2, maxItems = 60): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  const items = new Map<string, Item>();
  const links: ItemLink[] = [];
  let frontier = [itemId];
  for (let step = 0; step <= steps && frontier.length > 0; step += 1) {
    const loaded = await db.items.bulkGet(frontier);
    const fresh: Item[] = [];
    for (const item of loaded) {
      if (item && item.deletedAt === null && !items.has(item.id) && items.size < maxItems) {
        items.set(item.id, item);
        fresh.push(item);
      }
    }
    if (step === steps || fresh.length === 0) break;
    const ids = fresh.map((item) => item.id);
    const out = await db.links.where("fromItemId").anyOf(ids).toArray();
    const back = await db.links.where("toItemId").anyOf(ids).toArray();
    links.push(...out, ...back);
    const reached = new Set<string>([...out.map((l) => l.toItemId), ...back.map((l) => l.fromItemId)]);
    const tags = [...new Set(fresh.flatMap((item) => item.tags))].slice(0, 12);
    if (tags.length > 0) {
      // A popular tag would flood the picture: a few items per tag are enough to show the tie.
      for (const tag of tags) for (const id of await db.items.where("tags").equals(tag).limit(8).primaryKeys()) reached.add(id);
    }
    frontier = [...reached].filter((id) => !items.has(id));
  }
  const unique = new Map(links.map((link) => [`${link.fromItemId}|${link.toItemId}`, link]));
  return neighborhood(buildGraph([...items.values()], [...unique.values()]), itemId, steps, maxItems + 20);
}

/**
 * Pairs of items whose meaning is nearly the same: similarity above `min`, at most `perItem`
 * per item. The vectors are unit length, so the dot product is the similarity. Works in slices
 * and yields between them, so a few thousand items never freeze the screen.
 */
export async function suggestPairs(
  vectors: [string, Float32Array][],
  min = SUGGEST_MIN_SCORE,
  perItem = SUGGEST_PER_ITEM,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve)),
): Promise<[string, string][]> {
  const best: { other: number; score: number }[][] = vectors.map(() => []);
  let sliceStart = Date.now();
  for (let i = 0; i < vectors.length; i += 1) {
    const a = vectors[i]?.[1];
    if (!a) continue;
    for (let j = i + 1; j < vectors.length; j += 1) {
      const b = vectors[j]?.[1];
      if (!b || b.length !== a.length) continue;
      let score = 0;
      for (let k = 0; k < a.length; k += 1) score += (a[k] ?? 0) * (b[k] ?? 0);
      if (score > min) {
        best[i]?.push({ other: j, score });
        best[j]?.push({ other: i, score });
      }
    }
    if (Date.now() - sliceStart > 24) {
      await pause();
      sliceStart = Date.now();
    }
  }
  const pairs = new Map<string, [string, string]>();
  best.forEach((list, i) => {
    for (const { other } of list.sort((x, y) => y.score - x.score).slice(0, perItem)) {
      const a = vectors[Math.min(i, other)]?.[0];
      const b = vectors[Math.max(i, other)]?.[0];
      if (a && b) pairs.set(`${a}|${b}`, [a, b]);
    }
  });
  // A pair chosen by either end still counts at both ends: cap the final degree too.
  const used = new Map<string, number>();
  const out: [string, string][] = [];
  for (const pair of pairs.values()) {
    const [a, b] = pair;
    if ((used.get(a) ?? 0) >= perItem || (used.get(b) ?? 0) >= perItem) continue;
    out.push(pair);
    used.set(a, (used.get(a) ?? 0) + 1);
    used.set(b, (used.get(b) ?? 0) + 1);
  }
  return out;
}

export const MOC_TITLE = "Map of Content";

/** The starter note offered by the empty graph: it explains links and links to a few recent items. */
export function mapOfContentText(titles: string[]): string {
  const clean = titles.map((title) => title.replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  return [
    "A Map of Content is a note that mostly links to other notes: a table of contents you grow yourself.",
    "",
    "Type [[ in any note and pick a title to link it. Linked notes show up in the Graph as dots joined by solid lines; notes that share a tag are joined by thin lines.",
    "",
    "## Start here",
    ...(clean.length > 0 ? clean.map((title) => `- [[${title}]]`) : ["- [[My first idea]]", "- [[Things to read]]"]),
    "",
    "## Ideas to add",
    "- [ ] Link two notes that belong together",
    "- [ ] Give related notes the same tag",
  ].join("\n");
}

/** Shades of the one accent, shared by the drawing and its legend. */
export const SHADE_STEPS = [0, 0.42, -0.4, 0.68, -0.62, 0.2, -0.2];
