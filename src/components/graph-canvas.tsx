import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";

import { SHADE_STEPS, type GraphEdge, type GraphNode } from "@/lib/graph";

/* The force-directed drawing (features 16 and 8). Loaded lazily: it needs a real browser canvas. */

type Rgb = [number, number, number];

/** Turns a theme token into numbers the canvas library is sure to understand. */
function themeRgb(token: string): Rgb {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const probe = document.createElement("canvas");
  probe.width = probe.height = 1;
  const ctx = probe.getContext("2d");
  if (!ctx || !value) return [128, 128, 128];
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 128, g = 128, b = 128] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

const rgb = ([r, g, b]: Rgb, alpha = 1) => (alpha === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`);
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round((a[i] ?? 0) * (1 - t) + (b[i] ?? 0) * t)) as Rgb;

/** Shades of the one accent: toward the text color and toward the page color. Never a second hue. */


function readColors() {
  const primary = themeRgb("--primary");
  const ink = themeRgb("--foreground");
  const page = themeRgb("--card");
  return {
    shades: SHADE_STEPS.map((step) => rgb(step >= 0 ? mix(primary, ink, step) : mix(primary, page, -step))),
    primary: rgb(primary),
    muted: rgb(themeRgb("--muted-foreground")),
    text: rgb(ink),
    line: rgb(themeRgb("--muted-foreground"), 0.55),
    page: rgb(page),
  };
}

type DrawnNode = GraphNode & { x?: number; y?: number };

export interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  onOpen: (id: string) => void;
  /** Collection id → shade number, shared with the legend. */
  shadeOf?: Map<string, number>;
  /** The node to center on and ring. */
  focusId?: string | null;
  /** Tailwind height classes; the full graph is tall, the local one small. */
  heightClass?: string;
}

export default function GraphCanvas({ nodes, edges, onOpen, shadeOf, focusId = null, heightClass = "h-[68dvh] min-h-80" }: GraphCanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  const graph = useRef<ForceGraphMethods | undefined>(undefined);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [colors, setColors] = useState(readColors);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // Follow light / dark changes.
    const theme = new MutationObserver(() => setColors(readColors()));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
      theme.disconnect();
    };
  }, []);

  // The library moves the objects it is given, so it gets its own copies.
  const data = useMemo(
    () => ({ nodes: nodes.map((node) => ({ ...node })), links: edges.map((edge) => ({ ...edge })) }),
    [nodes, edges],
  );
  const big = nodes.length > 1200;
  const fitted = useRef(false);
  const zoom = useRef(1);

  // Center on the node found by the search box.
  useEffect(() => {
    if (!focusId) return;
    const node = data.nodes.find((n) => n.id === focusId) as DrawnNode | undefined;
    if (!node || node.x === undefined || node.y === undefined) return;
    graph.current?.centerAt(node.x, node.y, 600);
    graph.current?.zoom(3.2, 600);
  }, [focusId, data]);

  const colorOf = (node: DrawnNode): string => {
    if (node.kind === "tag") return colors.muted;
    if (node.kind === "person" || node.kind === "project") return colors.text;
    const shade = node.collectionId ? (shadeOf?.get(node.collectionId) ?? 0) : 0;
    return colors.shades[shade % colors.shades.length] ?? colors.primary;
  };

  return (
    <div ref={box} className={`${heightClass} overflow-hidden rounded-lg border border-border bg-card`} data-testid="graph-canvas">
      {size.width > 0 ? (
        <ForceGraph2D
          ref={graph}
          width={size.width}
          height={size.height}
          graphData={data}
          backgroundColor="rgba(0,0,0,0)"
          nodeId="id"
          nodeLabel="label"
          nodeRelSize={4}
          nodeVal={(node) => 1 + Math.min((node as DrawnNode).degree, 16) * 0.5}
          nodeColor={(node) => colorOf(node as DrawnNode)}
          linkColor={() => colors.line}
          linkWidth={(link) => ((link as unknown as GraphEdge).kind === "link" ? 1.5 : (link as unknown as GraphEdge).kind === "suggested" ? 1 : 0.5)}
          linkLineDash={(link) => ((link as unknown as GraphEdge).kind === "suggested" ? [4, 3] : null)}
          linkDirectionalArrowLength={(link) => ((link as unknown as GraphEdge).kind === "link" && !big ? 4 : 0)}
          linkDirectionalArrowRelPos={1}
          // Thousands of dots: settle fast, then stop drawing until something moves.
          // Most of the layout is worked out before the first frame, then it settles briefly and stops.
          warmupTicks={big ? 50 : 0}
          cooldownTime={big ? 1500 : 4000}
          d3AlphaDecay={big ? 0.08 : 0.0228}
          d3VelocityDecay={big ? 0.5 : 0.4}
          // Zoomed far out, the thin tag lines are a grey haze that costs more than it shows.
          linkVisibility={(link) => !(big && zoom.current < 0.7 && (link as unknown as GraphEdge).kind === "tag")}
          onZoom={({ k }) => {
            zoom.current = k;
          }}
          enableNodeDrag={!big}
          onEngineStop={() => {
            // Frame the whole picture once it has settled, unless a dot is being pointed out.
            if (fitted.current || focusId) return;
            fitted.current = true;
            graph.current?.zoomToFit(400, 48);
          }}
          nodeCanvasObjectMode={() => "after"}
          nodeCanvasObject={(node, ctx, scale) => {
            const n = node as DrawnNode;
            const focused = n.id === focusId;
            if (focused) {
              ctx.beginPath();
              ctx.arc(n.x ?? 0, n.y ?? 0, 7 + Math.sqrt(n.degree) * 2, 0, 2 * Math.PI);
              ctx.strokeStyle = colors.primary;
              ctx.lineWidth = 2 / scale;
              ctx.stroke();
            }
            // Names appear for hubs straight away and for everything once zoomed in.
            const hub = n.kind === "person" || n.kind === "project";
            if (!focused && !hub && scale < (big ? 2.4 : 1.6) && n.degree < (big ? 12 : 4) && nodes.length > 30) return;
            if (!focused && big && scale < 0.5) return;
            const fontSize = 12 / scale;
            ctx.font = `${focused || hub ? "600 " : ""}${fontSize}px system-ui, sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillStyle = n.kind === "tag" ? colors.muted : colors.text;
            const label = n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label;
            ctx.fillText(label, n.x ?? 0, (n.y ?? 0) + 6 + Math.sqrt(n.degree));
          }}
          onNodeClick={(node) => {
            const n = node as DrawnNode;
            if (n.kind === "item") onOpen(n.id);
          }}
        />
      ) : null}
    </div>
  );
}
