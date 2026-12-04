// patch_fe_evidence_map: the evidence map of a claim — layout, what the score is made of, the drawing and the list.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import EvidenceMap, { layoutMap, scoreParts, edgeColor, signed, nodeBorder, LINE_MIN, LINE_MAX, NODE_W, GAP_X, type MapData } from "../components/EvidenceMap";

const node = (post_id: number, level: number, vs: number, support: number, challenge: number, more = false) =>
  ({ post_id, text: `Claim ${post_id} text.`, vs, support, challenge, total: support + challenge, is_active: support + challenge >= 1, level, more });
const edge = (link_post_id: number, from: number, to: number, is_challenge: boolean, contribution: number | null) =>
  ({ link_post_id, from, to, is_challenge, contribution, link_support: 1, link_challenge: 0, link_vs: 100 });

// 1 <- 2 (support, +1.5), 1 <- 3 (challenge, -0.75), 2 <- 4 (+0.5, has more), and 4 <- 1 (a cycle back to the root)
const MAP: MapData = {
  root: 1, depth: 3, truncated: false,
  nodes: [node(1, 0, 66.7, 10, 2), node(2, 1, 100, 5, 0), node(3, 1, -100, 0, 4), node(4, 2, 100, 3, 0, true)],
  edges: [edge(10, 2, 1, false, 1.5), edge(11, 3, 1, true, -0.75), edge(12, 4, 2, false, 0.5), edge(14, 1, 4, false, null)],
};
const LONE: MapData = { root: 3, depth: 3, truncated: false, nodes: [node(3, 0, -100, 0, 4)], edges: [] };

describe("evidence map (patch_fe_evidence_map)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/claims/1/map")) return { ok: true, json: async () => ({ ...MAP, depth: Number(u.split("depth=")[1]) }) } as any;
      if (u.includes("/claims/3/map")) return { ok: true, json: async () => LONE } as any;
      return { ok: false, status: 502, json: async () => ({}) } as any;
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("reads left to right: the claim first, its evidence in columns to the right", () => {
    const L = layoutMap(MAP);
    expect(L.pos[1].x).toBe(12);
    expect(L.pos[1].x).toBeLessThan(L.pos[2].x);
    expect(L.pos[2].x).toBe(L.pos[3].x);
    expect(L.pos[4].x - L.pos[2].x).toBe(NODE_W + GAP_X);
    const p10 = L.paths.find((p) => p.edge.link_post_id === 10)!;   // from evidence 2 into the claim: runs leftwards
    expect(p10.d.startsWith(`M${L.pos[2].x},`)).toBe(true);
    expect(p10.d.endsWith(`${L.pos[1].x + NODE_W + 7},${L.pos[1].y + 46}`)).toBe(true);
    expect(L.pos[2].y).toBeLessThan(L.pos[3].y);            // the larger effect sits first
    expect(L.width).toBe(24 + 3 * NODE_W + 2 * GAP_X);
  });

  it("draws thicker lines for larger effects, dashes a link with no effect, and does not draw a link against the columns", () => {
    const L = layoutMap({ ...MAP, edges: [...MAP.edges, edge(15, 3, 1, true, 0)] });
    const by = Object.fromEntries(L.paths.map((p) => [p.edge.link_post_id, p]));
    expect(by[10].width).toBeGreaterThan(by[11].width);
    expect(by[11].width).toBeGreaterThan(by[12].width);
    expect(by[10].dashed).toBe(false);
    expect(by[15].dashed).toBe(true);
    expect(by[14]).toBeUndefined();
    expect(L.backs.map((e) => e.link_post_id)).toEqual([14]);   // the cycle back to the claim: noted, not drawn
  });

  it("colours a line by the side it adds to, and by the link's kind when it adds nothing", () => {
    expect(edgeColor(edge(1, 2, 1, false, 1))).toBe("#16a34a");
    expect(edgeColor(edge(1, 2, 1, false, -1))).toBe("#dc2626");   // a support link from a refuted claim counts against
    expect(edgeColor(edge(1, 2, 1, true, null))).toBe("#dc2626");
    expect(signed(1.5)).toBe("+1.50");
    expect(signed(-0.75)).toBe("−0.75");
  });

  it("outlines an evidence claim by its own score and keeps the connectors thin (patch_fe_evmap_style)", async () => {
    expect(nodeBorder(node(2, 1, 100, 5, 0))).toBe("#6dbb8a");      // positive: greenish
    expect(nodeBorder(node(3, 1, -100, 0, 4))).toBe("#e28b8b");     // negative: reddish
    expect(nodeBorder(node(5, 1, 0, 0.2, 0.1))).toBe("#a0aec0");    // no score: a darker grey than the panel's lines
    const widths = layoutMap({ ...MAP, edges: [...MAP.edges, edge(15, 3, 1, true, 0)] }).paths.map((p) => p.width);
    expect(Math.max(...widths)).toBe(LINE_MAX);
    expect(Math.min(...widths)).toBe(LINE_MIN);
    expect(LINE_MAX).toBeLessThanOrEqual(4);
    render(<EvidenceMap postId={1} />);
    await waitFor(() => screen.getByTestId("evmap"));
    expect(screen.getByTestId("evmap-node-2").style.border).toContain("1.5px solid");
    expect(screen.getByTestId("evmap-node-2").style.borderColor).toBe("rgb(109, 187, 138)");
    expect(screen.getByTestId("evmap-node-3").style.borderColor).toBe("rgb(226, 139, 139)");
    expect(screen.getByTestId("evmap-node-1").style.border).toContain("2px solid");   // the claim itself keeps its blue outline
  });

  it("adds up what the score is made of", () => {
    expect(scoreParts(MAP)).toEqual({ support: 10, challenge: 2, plus: 1.5, minus: 0.75, unknown: 0 });
  });

  it("shows the claim, its evidence, the effects and the summary", async () => {
    render(<EvidenceMap postId={1} />);
    expect(screen.getByTestId("evmap-loading")).toBeTruthy();
    await waitFor(() => screen.getByTestId("evmap"));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/claims/1/map?depth=3");
    [1, 2, 3, 4].forEach((id) => expect(screen.getByTestId(`evmap-node-${id}`)).toBeTruthy());
    [10, 11, 12].forEach((id) => expect(screen.getByTestId(`evmap-edge-${id}`)).toBeTruthy());
    expect(screen.queryByTestId("evmap-edge-14")).toBeNull();
    expect(screen.getByTestId("evmap-back-4").textContent).toContain("also fed by #1");
    expect(screen.getByTestId("evmap-edge-10").textContent).toContain("+1.50");
    expect(screen.getByTestId("evmap-edge-11").textContent).toContain("−0.75");
    const summary = screen.getByTestId("evmap-summary").textContent || "";
    expect(summary).toContain("Score +66.7%");
    expect(summary).toContain("direct stake of 10.00 VSP in support and 2.00 VSP in challenge");
    expect(summary).toContain("adding 1.50 to support and 0.75 to challenge");
  });

  it("opens an evidence claim on click, but not the claim itself", async () => {
    const goTo = vi.fn();
    render(<EvidenceMap postId={1} onGoTo={goTo} />);
    await waitFor(() => screen.getByTestId("evmap"));
    fireEvent.click(screen.getByTestId("evmap-node-1"));
    expect(goTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("evmap-node-2"));
    expect(goTo).toHaveBeenCalledWith(2);
  });

  it("goes one level deeper on request", async () => {
    const goTo = vi.fn();
    render(<EvidenceMap postId={1} onGoTo={goTo} />);
    await waitFor(() => screen.getByTestId("evmap-more-4"));
    fireEvent.click(screen.getByTestId("evmap-more-4"));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === "/api/claims/1/map?depth=4")).toBe(true));
    expect(goTo).not.toHaveBeenCalled();                    // asking for more does not open the claim
  });

  it("lists the same tree for narrow screens and ends a cycle", async () => {
    render(<EvidenceMap postId={1} />);
    await waitFor(() => screen.getByTestId("evmap-list"));
    const list = screen.getByTestId("evmap-list").textContent || "";
    expect(list).toContain("▲ supports (+1.50)");
    expect(list).toContain("▼ challenges (−0.75)");
    expect(list).toContain("shown above");                  // the link from the claim back into its own evidence
    expect(list.indexOf("Claim 2 text.")).toBeLessThan(list.indexOf("Claim 4 text."));
  });

  it("says so when a claim has no evidence, and when the map cannot be loaded", async () => {
    render(<EvidenceMap postId={3} />);
    await waitFor(() => screen.getByTestId("evmap-empty"));
    expect(screen.getByTestId("evmap-summary").textContent).toContain("direct stake of 0.00 VSP in support and 4.00 VSP in challenge.");
    cleanup();
    render(<EvidenceMap postId={999} />);
    await waitFor(() => screen.getByTestId("evmap-error"));
  });

  it("is offered on a claim's row, and switches to the list on a narrow screen", () => {
    const shared = readFileSync(resolve(__dirname, "../components/claims-shared.tsx"), "utf8");
    expect(shared).toContain('data-testid="evidence-map-toggle"');
    expect(shared).toContain("{showMap && !c.is_link && <EvidenceMap postId={c.post_id} onGoTo={onGoTo} />}");
    const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.evmap-graph, \.evmap-graph-only \{ display: none; \}\s*\.evmap-list \{ display: block; \}/);
  });
});
