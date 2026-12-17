import { Link, useNavigate } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { lazy, Suspense, type ComponentType } from "react";

import type { GraphCanvasProps } from "@/components/graph-canvas";
import { db, type Item } from "@/lib/db";
import { localGraph } from "@/lib/graph";

// Browser only: the constant check keeps the drawing library out of the server bundle.
const GraphCanvas = lazy(
  (): Promise<{ default: ComponentType<GraphCanvasProps> }> =>
    import.meta.env.SSR ? Promise.resolve({ default: () => null }) : import("@/components/graph-canvas"),
);

/** The item's neighbourhood, two steps out (feature 8). Hidden when nothing is connected. */
export function LocalGraph({ item }: { item: Item }) {
  const navigate = useNavigate();
  const linkCount = useLiveQuery(() => db.links.count(), []);
  const graph = useLiveQuery(() => localGraph(item.id), [item.id, item.tags.join("|"), linkCount]);
  if (!graph || graph.nodes.length < 2) return null;
  const others = graph.nodes.filter((node) => node.kind === "item" && node.id !== item.id);
  return (
    <section className="surface-card mt-4" aria-label="Local graph">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-fine text-muted-foreground">
          Local graph · {others.length} {others.length === 1 ? "item" : "items"} within two steps
        </h2>
        <Link to="/graph" className="text-fine text-primary underline underline-offset-2">
          Whole graph
        </Link>
      </div>
      <div className="mt-2">
        <Suspense fallback={<div className="h-64 rounded-lg border border-border bg-card" />}>
          <GraphCanvas
            nodes={graph.nodes}
            edges={graph.edges}
            focusId={item.id}
            heightClass="h-64"
            onOpen={(id) => {
              if (id !== item.id) void navigate({ to: "/item/$id", params: { id } });
            }}
          />
        </Suspense>
      </div>
      {/* The same neighbours as links, for keyboards and screen readers. */}
      <ul className="sr-only">
        {others.map((node) => (
          <li key={node.id}>
            <Link to="/item/$id" params={{ id: node.id }}>
              {node.label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
