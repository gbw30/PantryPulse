// covers: V1-A13, V1-A20
import { describe, expect, it, vi } from "vitest";
import { cityLabels, loadBasemap, type Box, type City } from "@/components/overview/basemap";
import { fitSites } from "@/components/overview/map-projection";

describe("loadBasemap", () => {
  it("resolves the states and counties FeatureCollections and the 281 bundled cities without fetching", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { states, counties, cities } = await loadBasemap();
    expect(states.type).toBe("FeatureCollection");
    expect(states.features).toHaveLength(56);
    expect(counties.type).toBe("FeatureCollection");
    expect(counties.features.length).toBeGreaterThan(3000);
    expect(cities).toHaveLength(281);
    expect(cities[0]).toEqual(expect.objectContaining({ name: expect.any(String), lat: expect.any(Number), lon: expect.any(Number), pop: expect.any(Number) }));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("cityLabels", () => {
  const VIEW = { width: 400, height: 300 };
  const city = (name: string, pop: number, x: number, y: number) => ({ c: { name, state: "Ohio", lat: y, lon: x, pop } as City, x, y });
  const at = (c: City) => [c.lon, c.lat] as [number, number]; // test cities carry their screen point as lon/lat
  const names = (list: { city: City }[]) => list.map((l) => l.city.name);

  it("names the local towns of a metro-scale fit at k = 1 (a population bar would name none)", async () => {
    const { cities } = await loadBasemap();
    const { projection } = fitSites([{ locationId: "a", lat: 29.62, lon: -82.40 }, { locationId: "b", lat: 29.70, lon: -82.25 }], VIEW, 24);
    expect(names(cityLabels(cities, (c) => projection([c.lon, c.lat]), VIEW, []))).toContain("Gainesville");
  });

  it("keeps the largest places inside the view, largest first, capped", () => {
    const list = [city("Small", 100, 50, 50), city("Big", 900, 200, 150), city("Off", 5000, 500, 150), city("Mid", 400, 200, 250)];
    expect(names(cityLabels(list.map((l) => l.c), at, VIEW, []))).toEqual(["Big", "Mid", "Small"]);
    expect(names(cityLabels(list.map((l) => l.c), at, VIEW, [], 2))).toEqual(["Big", "Mid"]);
  });

  const hits = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  it("never lets a name cover a marker or a larger place's name", () => {
    const list = [city("Big", 900, 200, 150), city("Near", 800, 205, 152), city("Covered", 700, 100, 60), city("Free", 600, 300, 250)];
    const marker = { left: 88, top: 48, right: 112, bottom: 72 };
    const shown = cityLabels(list.map((l) => l.c), at, VIEW, [marker]);
    expect(names(shown)).toContain("Big");
    expect(names(shown)).toContain("Free");
    for (const [i, label] of shown.entries()) {
      expect(hits(label.box, marker), `${label.city.name} covers the marker`).toBe(false);
      for (const other of shown.slice(0, i)) expect(hits(label.box, other.box), `${label.city.name} covers ${other.city.name}`).toBe(false);
    }
  });

  it("moves a name beside a marker that sits on its place, and drops it only when no spot fits", () => {
    // The sample networks put a site on its town's centre: its name goes beside the marker, not under it.
    const town = city("Gainesville", 500, 200, 150);
    const onTop = { left: 188, top: 138, right: 212, bottom: 162 };
    const [label] = cityLabels([town.c], at, VIEW, [onTop]);
    expect(label?.city.name).toBe("Gainesville");
    expect(hits(label.box, onTop)).toBe(false);
    expect(Math.hypot(label.x - 200, label.y - 150)).toBeLessThan(60); // still beside its place
    // Boxed in on every side, the name is left out (markers win).
    expect(cityLabels([town.c], at, VIEW, [onTop, { left: 0, top: 100, right: 400, bottom: 200 }])).toEqual([]);
  });
});
