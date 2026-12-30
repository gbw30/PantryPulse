// covers: V1-A13, V1-A20
import { describe, expect, it } from "vitest";
import { clusterMarkers, type Band } from "@/components/overview/cluster";

type Point = { id: string; x: number; y: number; band: Band };

/** A seeded generator, so the crowded case is the same on every run. */
function crowd(n: number, side: number): Point[] {
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bands: Band[] = ["high", "medium", "low", null];
  return Array.from({ length: n }, (_, i) => ({ id: `s${i}`, x: next() * side, y: next() * side, band: bands[i % 4] }));
}

describe("clusterMarkers", () => {
  it("merges two points 4 px apart into one cluster of 2 whose worst is the higher band", () => {
    const clusters = clusterMarkers([
      { id: "a", x: 100, y: 100, band: "low" },
      { id: "b", x: 104, y: 100, band: "medium" },
    ], 16);
    expect(clusters).toEqual([{ ids: ["a", "b"], x: 102, y: 100, worst: "medium" }]);
  });

  it("ranks bands high > medium > low > null", () => {
    const worst = (a: Band, b: Band) => clusterMarkers([{ id: "a", x: 0, y: 0, band: a }, { id: "b", x: 1, y: 0, band: b }], 16)[0].worst;
    expect(worst(null, "low")).toBe("low");
    expect(worst("high", null)).toBe("high");
    expect(worst("medium", "high")).toBe("high");
    expect(worst(null, null)).toBeNull();
  });

  it("keeps points 40 px apart as separate single-site clusters", () => {
    const clusters = clusterMarkers([
      { id: "a", x: 0, y: 0, band: "high" },
      { id: "b", x: 40, y: 0, band: null },
    ], 16);
    expect(clusters).toEqual([
      { ids: ["a"], x: 0, y: 0, worst: "high" },
      { ids: ["b"], x: 40, y: 0, worst: null },
    ]);
  });

  it("leaves no two cluster centres closer than the threshold for 100 points in a 60 px square", () => {
    const points = crowd(100, 60);
    const clusters = clusterMarkers(points, 16);
    expect(clusters.length).toBeGreaterThan(1);
    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        expect(Math.hypot(clusters[i].x - clusters[j].x, clusters[i].y - clusters[j].y)).toBeGreaterThanOrEqual(16);
      }
    }
    expect(clusters.flatMap((c) => c.ids).sort()).toEqual(points.map((p) => p.id).sort());
  });

  it("returns the same clusters in the same order for the same input", () => {
    const points = crowd(100, 200);
    const first = clusterMarkers(points, 16);
    expect(clusterMarkers(points.map((p) => ({ ...p })), 16)).toEqual(first);
    // Clusters follow their first member's input order, and members keep input order.
    const firstIndex = first.map((c) => points.findIndex((p) => p.id === c.ids[0]));
    expect(firstIndex).toEqual([...firstIndex].sort((a, b) => a - b));
    for (const c of first) {
      const order = c.ids.map((id) => points.findIndex((p) => p.id === id));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
  });

  it("returns nothing for no points", () => {
    expect(clusterMarkers([], 16)).toEqual([]);
  });
});
