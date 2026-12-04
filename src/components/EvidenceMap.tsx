// frontend/src/components/EvidenceMap.tsx — patch_fe_evidence_map
// The evidence map of a claim, read left to right: the claim first, the claims linked to it as evidence to
// its right, their evidence further right. A line's colour is the side of the claim it adds to (green = support,
// red = challenge), its thickness the size of that effect. On a narrow screen the same tree is an
// indented list. Read-only; data from GET /api/claims/{id}/map.
import { useEffect, useMemo, useRef, useState } from "react";

const API = import.meta.env.VITE_API_BASE || "/api";

export type MapNode = {
  post_id: number; text: string; vs: number; support: number; challenge: number; total: number;
  is_active: boolean; level: number; more: boolean;
};
export type MapEdge = {
  link_post_id: number; from: number; to: number; is_challenge: boolean; contribution: number | null;
  link_support: number; link_challenge: number; link_vs: number;
};
export type MapData = { root: number; depth: number; truncated: boolean; nodes: MapNode[]; edges: MapEdge[] };

const C = {
  text: "#2d3748", muted: "#718096", faint: "#a0aec0", border: "#e2e8f0", bg: "#ffffff", panel: "#f7fafc",
  green: "#16a34a", red: "#dc2626", gray: "#9ca3af", blue: "#3182ce",
};
export const NODE_W = 220, NODE_H = 92, GAP_X = 96, GAP_Y = 14, PAD = 12;
export const MAX_DEPTH = 6;

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2));
export const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}`;
const scoreColor = (n: MapNode) => (!n.is_active || n.vs === 0 ? C.gray : n.vs > 0 ? C.green : C.red);
/** patch_fe_evmap_style: an evidence claim's box is outlined by its own score — greenish when positive, reddish
 *  when negative, a darker grey when it has none — so each box stands apart from its neighbours. */
export const nodeBorder = (n: MapNode) => (!n.is_active || n.vs === 0 ? "#a0aec0" : n.vs > 0 ? "#6dbb8a" : "#e28b8b");
/** patch_fe_evmap_style: connector widths, thin enough not to compete with the claims. */
export const LINE_MIN = 1.25, LINE_MAX = 4;
const scoreLabel = (n: MapNode) => (n.is_active ? `${n.vs > 0 ? "+" : ""}${n.vs.toFixed(1)}%` : "no score");
/** The side of the target this link adds to; a link with no effect now falls back to its kind. */
export const edgeColor = (e: MapEdge) =>
  e.contribution == null || e.contribution === 0 ? (e.is_challenge ? C.red : C.green) : e.contribution > 0 ? C.green : C.red;

export type Layout = {
  width: number; height: number;
  pos: Record<number, { x: number; y: number }>;
  paths: { edge: MapEdge; d: string; width: number; dashed: boolean; lx: number; ly: number }[];
  /** links that run against the columns (a cycle, or evidence from the same level): noted on the claim they feed, not drawn */
  backs: MapEdge[];
};

/** Columns by level, the claim asked for at the left. Within a column, evidence sits near the claim it feeds. */
export function layoutMap(data: MapData): Layout {
  const level: Record<number, number> = {};
  data.nodes.forEach((n) => { level[n.post_id] = n.level; });
  const maxLevel = Math.max(0, ...data.nodes.map((n) => n.level));
  const forward = (e: MapEdge) => level[e.from] > level[e.to];
  const order: Record<number, number> = { [data.root]: 0 };
  const cols: number[][] = [];
  for (let l = 0; l <= maxLevel; l++) {
    const ids = data.nodes.filter((n) => n.level === l).map((n) => n.post_id);
    const key = (id: number) => {
      const es = data.edges.filter((e) => e.from === id && level[e.to] === l - 1);
      const target = Math.min(...es.map((e) => order[e.to] ?? 1e9), 1e9);
      const weight = Math.max(0, ...es.map((e) => Math.abs(e.contribution ?? 0)));
      return [target, -weight, id];
    };
    ids.sort((a, b) => { const ka = key(a), kb = key(b); return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2]; });
    ids.forEach((id, i) => { order[id] = i; });
    cols.push(ids);
  }
  const colH = (n: number) => n * NODE_H + Math.max(0, n - 1) * GAP_Y;
  const bodyH = Math.max(...cols.map((c) => colH(c.length)), NODE_H);
  const top = PAD;
  const pos: Layout["pos"] = {};
  cols.forEach((ids, l) => {
    const x = PAD + l * (NODE_W + GAP_X);
    const y0 = top + (bodyH - colH(ids.length)) / 2;
    ids.forEach((id, i) => { pos[id] = { x, y: y0 + i * (NODE_H + GAP_Y) }; });
  });
  const maxAbs = Math.max(0, ...data.edges.map((e) => Math.abs(e.contribution ?? 0)));
  const drawn = data.edges.filter((e) => pos[e.from] && pos[e.to]);
  const paths = drawn.filter(forward).map((e) => {
    const a = pos[e.from], b = pos[e.to];
    const c = e.contribution;
    const width = c == null || c === 0 || maxAbs === 0 ? LINE_MIN : LINE_MIN + (LINE_MAX - LINE_MIN) * (Math.abs(c) / maxAbs);
    // evidence sits to the right of the claim it feeds: the line runs leftwards, into that claim
    const x1 = a.x, y1 = a.y + NODE_H / 2, x2 = b.x + NODE_W + 7, y2 = b.y + NODE_H / 2;
    const mx = (x1 + x2) / 2;
    // the label sits where the line leaves its claim, clear of the place where lines meet
    return { edge: e, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, width, dashed: c == null || c === 0, lx: x1 - 24, ly: y1 - 6 - width / 2 };
  });
  return { width: PAD * 2 + (maxLevel + 1) * NODE_W + maxLevel * GAP_X, height: top + bodyH + PAD, pos, paths, backs: drawn.filter((e) => !forward(e)) };
}

/** What the claim's score is made of: its own stake, plus what its direct evidence adds to each side. */
export function scoreParts(data: MapData) {
  const root = data.nodes.find((n) => n.post_id === data.root);
  let plus = 0, minus = 0, unknown = 0;
  data.edges.filter((e) => e.to === data.root).forEach((e) => {
    if (e.contribution == null) unknown += 1;
    else if (e.contribution > 0) plus += e.contribution;
    else minus += -e.contribution;
  });
  return { support: root?.support ?? 0, challenge: root?.challenge ?? 0, plus, minus, unknown };
}

function edgeTitle(e: MapEdge) {
  const kind = e.is_challenge ? "challenge" : "support";
  const effect = e.contribution == null ? "its effect could not be read just now"
    : e.contribution === 0 ? "it adds nothing to the score now"
    : `it adds ${fmt(Math.abs(e.contribution))} VSP to the ${e.contribution > 0 ? "support" : "challenge"} side of #${e.to}`;
  return `Link #${e.link_post_id}: #${e.from} is linked to #${e.to} as ${kind}; ${effect}. Stake on the link: ${fmt(e.link_support + e.link_challenge)} VSP.`;
}

export default function EvidenceMap({ postId, onGoTo }: { postId: number; onGoTo?: (postId: number) => void }) {
  const [depth, setDepth] = useState(3);
  const [data, setData] = useState<MapData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setState("loading");
    fetch(`${API}/claims/${postId}/map?depth=${depth}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: MapData) => { if (live) { setData(d); setState("ready"); } })
      .catch(() => { if (live) setState("error"); });
    return () => { live = false; };
  }, [postId, depth]);

  const layout = useMemo(() => (data ? layoutMap(data) : null), [data]);
  useEffect(() => {  // the claim is at the left: start there
    const el = scroller.current;
    if (el && layout) el.scrollLeft = 0;
  }, [layout]);

  const box: React.CSSProperties = { margin: "6px 0 10px", padding: "10px 12px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12, color: C.text };
  if (state === "error") return <div style={box} data-testid="evmap-error">The evidence map could not be loaded. Try again in a moment.</div>;
  if (!data || !layout) return <div style={box} data-testid="evmap-loading">Loading the evidence map…</div>;

  const byId: Record<number, MapNode> = {};
  data.nodes.forEach((n) => { byId[n.post_id] = n; });
  const parts = scoreParts(data);
  const root = byId[data.root];
  const deeper = () => setDepth((d) => Math.min(MAX_DEPTH, d + 1));
  const canDeepen = depth < MAX_DEPTH;

  const summary = (
    <div data-testid="evmap-summary" style={{ marginBottom: 8, lineHeight: 1.5 }}>
      <strong>Score {root ? scoreLabel(root) : ""}</strong>{" "}
      comes from direct stake of {fmt(parts.support)} VSP in support and {fmt(parts.challenge)} VSP in challenge
      {data.edges.some((e) => e.to === data.root)
        ? <>, plus linked evidence adding <span style={{ color: C.green, fontWeight: 600 }}>{fmt(parts.plus)}</span> to support and <span style={{ color: C.red, fontWeight: 600 }}>{fmt(parts.minus)}</span> to challenge{parts.unknown ? ` (${parts.unknown} link${parts.unknown > 1 ? "s" : ""} could not be read)` : ""}.</>
        : "."}
    </div>
  );

  if (data.nodes.length === 1) {
    return (
      <div style={box} data-testid="evmap">
        {summary}
        <div data-testid="evmap-empty" style={{ color: C.muted }}>No evidence is linked to this claim yet. Use Incoming Links to add some.</div>
      </div>
    );
  }

  const backsTo: Record<number, MapEdge[]> = {};
  layout.backs.forEach((e) => { (backsTo[e.to] ||= []).push(e); });
  const nodeCard = (n: MapNode) => {
    const p = layout.pos[n.post_id];
    const isRoot = n.post_id === data.root;
    return (
      <div
        key={n.post_id}
        data-testid={`evmap-node-${n.post_id}`}
        onClick={isRoot ? undefined : () => onGoTo?.(n.post_id)}
        title={isRoot ? n.text : `${n.text}\n\nOpen claim #${n.post_id}`}
        style={{
          position: "absolute", left: p.x, top: p.y, width: NODE_W, height: NODE_H, boxSizing: "border-box",
          background: C.bg, border: `${isRoot ? 2 : 1.5}px solid ${isRoot ? C.blue : nodeBorder(n)}`, borderRadius: 6,
          padding: "6px 8px", cursor: isRoot ? "default" : "pointer", overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
          <span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>#{n.post_id}</span>
          <span style={{ background: scoreColor(n), color: "#fff", borderRadius: 3, padding: "0 5px", fontWeight: 600, fontSize: 11 }}>{scoreLabel(n)}</span>
          <span style={{ marginLeft: "auto", color: C.faint, fontSize: 11, fontVariantNumeric: "tabular-nums" }} title="Stake in support / in challenge">{fmt(n.support)} / {fmt(n.challenge)}</span>
        </div>
        <div style={{ lineHeight: "15px", maxHeight: 45, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>{n.text}</div>
        {backsTo[n.post_id] && (
          <span data-testid={`evmap-back-${n.post_id}`} title={backsTo[n.post_id].map(edgeTitle).join("\n")} style={{ position: "absolute", right: 8, bottom: 3, fontSize: 11, color: C.muted }}>
            {"\u21BA"} also fed by {backsTo[n.post_id].map((e) => `#${e.from}`).join(", ")}
          </span>
        )}
        {n.more && canDeepen && (
          <span
            data-testid={`evmap-more-${n.post_id}`}
            onClick={(ev) => { ev.stopPropagation(); deeper(); }}
            style={{ position: "absolute", left: 8, bottom: 3, fontSize: 11, color: C.blue, cursor: "pointer" }}
          >+ its evidence</span>
        )}
      </div>
    );
  };

  // the same tree as an indented list (narrow screens)
  const children: Record<number, MapEdge[]> = {};
  data.edges.forEach((e) => { (children[e.to] ||= []).push(e); });
  const listRows: JSX.Element[] = [];
  const walk = (id: number, indent: number, via: MapEdge | null, trail: Set<number>) => {
    const n = byId[id];
    if (!n) return;
    const again = trail.has(id);
    listRows.push(
      <div
        key={`${via?.link_post_id ?? "root"}-${id}-${indent}`}
        data-testid={`evmap-row-${id}`}
        onClick={via && !again ? () => onGoTo?.(id) : undefined}
        style={{ padding: "5px 0 5px", paddingLeft: indent * 14, borderTop: via ? `1px solid ${C.border}` : "none", cursor: via ? "pointer" : "default" }}
      >
        {via && (
          <span style={{ color: edgeColor(via), fontWeight: 600, marginRight: 6 }} title={edgeTitle(via)}>
            {via.is_challenge ? "▼ challenges" : "▲ supports"}{via.contribution != null && via.contribution !== 0 ? ` (${signed(via.contribution)})` : ""}
          </span>
        )}
        <span style={{ color: C.muted }}>#{id}</span>{" "}
        <span style={{ color: scoreColor(n), fontWeight: 600 }}>{scoreLabel(n)}</span>{" "}
        {again ? <em style={{ color: C.muted }}>shown above</em> : n.text}
      </div>,
    );
    if (again) return;
    const next = new Set(trail); next.add(id);
    (children[id] || []).forEach((e) => walk(e.from, indent + 1, e, next));
  };
  walk(data.root, 0, null, new Set());

  return (
    <div style={box} data-testid="evmap">
      {summary}
      <div className="evmap-graph" ref={scroller} style={{ overflowX: "auto", background: C.bg, border: `1px solid ${C.border}`, borderRadius: 6 }}>
        <div style={{ position: "relative", width: layout.width, height: layout.height }}>
          <svg width={layout.width} height={layout.height} style={{ position: "absolute", left: 0, top: 0 }} role="img" aria-label={`Evidence map of claim ${data.root}`}>
            <defs>
              <marker id="evmap-arrow-g" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={C.green} /></marker>
              <marker id="evmap-arrow-r" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={C.red} /></marker>
            </defs>
            {layout.paths.map((p) => {
              const col = edgeColor(p.edge);
              return (
                <g key={p.edge.link_post_id} data-testid={`evmap-edge-${p.edge.link_post_id}`}>
                  <title>{edgeTitle(p.edge)}</title>
                  <path d={p.d} fill="none" stroke={col} strokeWidth={p.width} strokeDasharray={p.dashed ? "5 4" : undefined} strokeLinecap="round" opacity={0.85} markerEnd={`url(#evmap-arrow-${col === C.green ? "g" : "r"})`} />
                  <path d={p.d} fill="none" stroke="transparent" strokeWidth={14} />
                  {p.edge.contribution != null && p.edge.contribution !== 0 && (
                    <text x={p.lx} y={p.ly} textAnchor="middle" fontSize={11} fontWeight={600} fill={col} stroke="#fff" strokeWidth={3} paintOrder="stroke" style={{ fontVariantNumeric: "tabular-nums" }}>{signed(p.edge.contribution)}</text>
                  )}
                </g>
              );
            })}
          </svg>
          {data.nodes.map(nodeCard)}
        </div>
      </div>
      <div className="evmap-list" data-testid="evmap-list">{listRows}</div>
      <div style={{ marginTop: 8, color: C.muted, display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
        <span><span style={{ color: C.green, fontWeight: 700 }}>━</span> adds to support</span>
        <span><span style={{ color: C.red, fontWeight: 700 }}>━</span> adds to challenge</span>
        <span className="evmap-graph-only">thicker = larger effect, in VSP</span>
        <span className="evmap-graph-only">dashed = no effect now</span>
        <span style={{ marginLeft: "auto" }}>
          {data.truncated ? "Showing the first 60 claims. " : ""}
          {depth} level{depth > 1 ? "s" : ""} of evidence
          {canDeepen && data.nodes.some((n) => n.more) && <> · <span data-testid="evmap-deeper" onClick={deeper} style={{ color: C.blue, cursor: "pointer" }}>show one more</span></>}
        </span>
      </div>
    </div>
  );
}
