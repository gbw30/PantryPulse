// covers: V1-A13, V1-A20
import { describe, expect, it } from "vitest";
import { fitSites, type Placed } from "@/components/overview/map-projection";

const SIZE = { width: 800, height: 600 };
const PAD = 40;
const CENTRE = { x: SIZE.width / 2, y: SIZE.height / 2 };

function expectInsidePaddedBox(placed: Placed[]) {
  for (const p of placed) {
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    expect(p.x).toBeGreaterThanOrEqual(PAD - 1e-6);
    expect(p.x).toBeLessThanOrEqual(SIZE.width - PAD + 1e-6);
    expect(p.y).toBeGreaterThanOrEqual(PAD - 1e-6);
    expect(p.y).toBeLessThanOrEqual(SIZE.height - PAD + 1e-6);
  }
}

describe("fitSites", () => {
  it("places three metro sites inside the padded box, in input order, filling one side", () => {
    const { projection, placed } = fitSites([
      { locationId: "a", lat: 39.96, lon: -83.0 },
      { locationId: "b", lat: 40.05, lon: -82.9 },
      { locationId: "c", lat: 39.9, lon: -83.1 },
    ], SIZE, PAD);
    expect(placed.map((p) => p.locationId)).toEqual(["a", "b", "c"]);
    expectInsidePaddedBox(placed);
    const xs = placed.map((p) => p.x), ys = placed.map((p) => p.y);
    const fillsWidth = Math.max(...xs) - Math.min(...xs) > SIZE.width - 2 * PAD - 1;
    const fillsHeight = Math.max(...ys) - Math.min(...ys) > SIZE.height - 2 * PAD - 1;
    expect(fillsWidth || fillsHeight).toBe(true);
    // North is up: the northernmost site has the smallest y.
    expect(placed[1].y).toBeLessThan(placed[2].y);
    // The returned projection draws the basemap in the same space as the markers.
    const [x, y] = projection([-82.9, 40.05])!;
    expect(x).toBeCloseTo(placed[1].x, 6);
    expect(y).toBeCloseTo(placed[1].y, 6);
  });

  it("puts one site at the box centre with finite coordinates", () => {
    const { placed } = fitSites([{ locationId: "only", lat: 39.96, lon: -83.0 }], SIZE, PAD);
    expect(placed).toHaveLength(1);
    expect(placed[0].x).toBeCloseTo(CENTRE.x, 0);
    expect(placed[0].y).toBeCloseTo(CENTRE.y, 0);
  });

  it("puts two sites at the same point at the box centre with finite coordinates", () => {
    const { placed } = fitSites([
      { locationId: "a", lat: 41.5, lon: -81.7 },
      { locationId: "b", lat: 41.5, lon: -81.7 },
    ], SIZE, PAD);
    expect(placed).toHaveLength(2);
    for (const p of placed) {
      expect(p.x).toBeCloseTo(CENTRE.x, 0);
      expect(p.y).toBeCloseTo(CENTRE.y, 0);
    }
  });

  it("keeps Alaska, Hawaii, Aleutian and territory sites finite and on screen", () => {
    const { placed } = fitSites([
      { locationId: "anchorage", lat: 61.22, lon: -149.9 },
      { locationId: "adak", lat: 51.88, lon: -176.66 },
      { locationId: "attu", lat: 52.93, lon: 172.9 },
      { locationId: "honolulu", lat: 21.31, lon: -157.86 },
      { locationId: "san-juan", lat: 18.47, lon: -66.11 },
      { locationId: "guam", lat: 13.44, lon: 144.79 },
      { locationId: "columbus", lat: 39.96, lon: -83.0 },
    ], SIZE, PAD);
    expect(placed).toHaveLength(7);
    expectInsidePaddedBox(placed);
  });

  it("does not throw on an empty list and still returns a usable projection", () => {
    const { projection, placed } = fitSites([], SIZE, PAD);
    expect(placed).toEqual([]);
    const point = projection([-96, 38]);
    expect(point && point.every(Number.isFinite)).toBe(true);
  });
});
