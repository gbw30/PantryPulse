export type Band = "high" | "medium" | "low" | null;
export type Cluster = { ids: string[]; x: number; y: number; worst: Band };

const RANK = { high: 3, medium: 2, low: 1 } as const;
const rank = (band: Band) => (band ? RANK[band] : 0);

type Group = { ids: string[]; sx: number; sy: number; worst: Band };
const centre = (g: Group) => ({ x: g.sx / g.ids.length, y: g.sy / g.ids.length });

/**
 * Agglomerative merging: while any two groups' centres are closer than `thresholdPx`, merge
 * the closest pair (the earlier pair wins a tie). It ends with every centre at least the
 * threshold from every other. A group sits at its members' mean; groups keep their first
 * member's input order and members keep input order, so the same input gives the same output.
 */
export function clusterMarkers(points: { id: string; x: number; y: number; band: Band }[], thresholdPx: number): Cluster[] {
  const groups: Group[] = points.map((p) => ({ ids: [p.id], sx: p.x, sy: p.y, worst: p.band }));
  // shortcut: O(n³) closest-pair search, fine for v1's ~100 sites; use a grid index past ~1,000.
  for (;;) {
    let best: [number, number] | null = null;
    let bestDistance = thresholdPx;
    for (let i = 0; i < groups.length; i += 1) {
      const a = centre(groups[i]);
      for (let j = i + 1; j < groups.length; j += 1) {
        const b = centre(groups[j]);
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (distance < bestDistance) { bestDistance = distance; best = [i, j]; }
      }
    }
    if (!best) break;
    const [keep, gone] = [groups[best[0]], groups[best[1]]];
    keep.ids.push(...gone.ids);
    keep.sx += gone.sx;
    keep.sy += gone.sy;
    if (rank(gone.worst) > rank(keep.worst)) keep.worst = gone.worst;
    groups.splice(best[1], 1);
  }
  // Members were appended pair by pair; restore input order within each group.
  const order = new Map(points.map((p, i) => [p.id, i]));
  return groups.map((g) => ({ ids: g.ids.sort((a, b) => order.get(a)! - order.get(b)!), ...centre(g), worst: g.worst }));
}
