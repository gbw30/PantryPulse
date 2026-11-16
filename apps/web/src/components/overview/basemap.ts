import type { FeatureCollection } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";

/** A bundled US place (Natural Earth, public domain); `pop` is the metro population. See src/data/README.md. */
export type City = { name: string; state: string; lat: number; lon: number; pop: number };
export type Basemap = { states: FeatureCollection; counties: FeatureCollection; cities: City[] };

let loading: Promise<Basemap> | null = null;

/**
 * The bundled basemap, loaded once and lazily so the boundary data is its own chunk. Both files ship
 * with the app (us-atlas from npm, cities from src/data); nothing is fetched from another origin.
 */
export function loadBasemap(): Promise<Basemap> {
  loading ??= Promise.all([import("us-atlas/counties-10m.json"), import("@/data/us-cities.json")]).then(([atlas, cities]) => {
    const topology = atlas.default as unknown as Topology<{ states: GeometryCollection; counties: GeometryCollection }>;
    return {
      states: feature(topology, topology.objects.states),
      counties: feature(topology, topology.objects.counties),
      cities: cities.default as City[],
    };
  });
  return loading;
}

// At k = 1 only places of a million or more are named; the bar falls with zoomed-in area (k²).
const POP_AT_K1 = 1_000_000;

/** City names to show at zoom `k` (1 = the fitted view), largest first. Zooming in only adds names. */
export function citiesForZoom(cities: City[], k: number): City[] {
  return cities.filter((c) => c.pop * k * k >= POP_AT_K1).sort((a, b) => b.pop - a.pop);
}
