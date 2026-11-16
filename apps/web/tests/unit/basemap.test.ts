// covers: V1-A13, V1-A20
import { describe, expect, it, vi } from "vitest";
import { citiesForZoom, loadBasemap, type City } from "@/components/overview/basemap";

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

describe("citiesForZoom", () => {
  const pops = (list: City[]) => list.map((c) => c.pop);

  it("returns fewer names at a smaller k, largest first", async () => {
    const { cities } = await loadBasemap();
    const out = citiesForZoom(cities, 1);
    const inn = citiesForZoom(cities, 4);
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(inn.length);
    expect(pops(out)).toEqual([...pops(out)].sort((a, b) => b - a));
    expect(pops(inn)).toEqual([...pops(inn)].sort((a, b) => b - a));
    // Zooming in only adds names; it never swaps one out.
    expect(inn.slice(0, out.length)).toEqual(out);
  });

  it("sorts largest first even when the input is not", () => {
    const cities: City[] = [
      { name: "Small", state: "Ohio", lat: 40, lon: -83, pop: 2_000_000 },
      { name: "Big", state: "Ohio", lat: 41, lon: -81, pop: 9_000_000 },
    ];
    expect(citiesForZoom(cities, 1).map((c) => c.name)).toEqual(["Big", "Small"]);
  });
});
