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

export type Box = { left: number; top: number; right: number; bottom: number };
export type CityLabel = { city: City; x: number; y: number; box: Box };

// An 11 px italic name, centred on its place: a width estimate from its length, no DOM measuring.
const CHAR_PX = 6.2;
const LABEL_PX = 20; // the drawn box, halo included (measured in Chromium)
const SIDE_PX = 26; // a name moved off its place clears a 24 px marker a few px from it
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The names to draw in a view of `size`: the largest places whose name fits inside it, largest first, at most `max`.
 * A name sits on its place, or beside it when that spot is taken; it never covers a marker box (markers win) or a
 * larger place's name, and is left out when no spot is free. The view, not an absolute zoom, decides,
 * so a metro-scale fit names its own towns and a national one names the biggest cities.
 */
export function cityLabels(cities: City[], at: (city: City) => [number, number] | null, size: { width: number; height: number }, markers: Box[], max = 12): CityLabel[] {
  const shown: CityLabel[] = [];
  for (const city of [...cities].sort((a, b) => b.pop - a.pop)) {
    if (shown.length >= max) break;
    const point = at(city);
    if (!point) continue;
    const half = (city.name.length * CHAR_PX + 4) / 2;
    // On its place first, then beside it: the sample networks put a site's marker on its town's centre.
    for (const [dx, dy] of [[0, 0], [0, SIDE_PX], [0, -SIDE_PX], [half + SIDE_PX, 0], [-half - SIDE_PX, 0]]) {
      const [x, y] = [point[0] + dx, point[1] + dy];
      const box = { left: x - half, top: y - LABEL_PX / 2, right: x + half, bottom: y + LABEL_PX / 2 };
      if (box.left < 0 || box.top < 0 || box.right > size.width || box.bottom > size.height) continue;
      if (markers.some((m) => overlaps(m, box)) || shown.some((l) => overlaps(l.box, box))) continue;
      shown.push({ city, x, y, box });
      break;
    }
  }
  return shown;
}
