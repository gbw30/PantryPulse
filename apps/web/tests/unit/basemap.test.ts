// covers: V1-A13, V1-A20
import { describe, expect, it, vi } from "vitest";
import { cityLabels, loadBasemap, type City } from "@/components/overview/basemap";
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

  it("drops a name that would cover a marker, and a name that would overlap a larger one", () => {
    const list = [city("Big", 900, 200, 150), city("Near", 800, 205, 152), city("Covered", 700, 100, 60), city("Free", 600, 300, 250)];
    const marker = { left: 90, top: 50, right: 110, bottom: 70 };
    expect(names(cityLabels(list.map((l) => l.c), at, VIEW, [marker]))).toEqual(["Big", "Free"]);
  });
});
