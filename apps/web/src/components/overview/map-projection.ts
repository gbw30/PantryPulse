import { geoConicEqualArea, type GeoProjection } from "d3-geo";

export type Placed = { locationId: string; x: number; y: number };

type Site = { locationId: string; lat: number; lon: number };

// Below this spread (about 1 km) the sites are fitted as a 2 km box, so one site or
// sites at one point don't give fitExtent a zero-size bound (an infinite scale).
const MIN_SPAN_DEG = 0.01;
// With no sites, the view shows the lower 48.
const EMPTY_VIEW: Site = { locationId: "", lat: 38, lon: -96 };

/**
 * An Albers equal-area conic (the USGS parallels 29.5° and 45.5°) turned so the sites'
 * mean longitude points north, fitted to the padded box. Unlike geoAlbersUsa it is
 * finite for every longitude and latitude, so Alaska, Hawaii and the territories keep
 * their true places and route lines between them stay honest.
 */
export function fitSites(sites: Site[], size: { width: number; height: number }, padding: number): { projection: GeoProjection; placed: Placed[] } {
  const rad = Math.PI / 180;
  // A circular mean, so sites either side of the antimeridian (the Aleutians) average correctly.
  const meanLon = sites.length
    ? Math.atan2(sites.reduce((s, p) => s + Math.sin(p.lon * rad), 0), sites.reduce((s, p) => s + Math.cos(p.lon * rad), 0)) / rad
    : EMPTY_VIEW.lon;
  const projection = geoConicEqualArea().parallels([29.5, 45.5]).rotate([-meanLon, 0]);

  const pts = sites.length ? sites : [EMPTY_VIEW];
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  let coordinates = sites.map((p) => [p.lon, p.lat]);
  if (Math.max(...lats) - Math.min(...lats) < MIN_SPAN_DEG && Math.max(...lons) - Math.min(...lons) < MIN_SPAN_DEG) {
    const lat = (Math.min(...lats) + Math.max(...lats)) / 2, lon = (Math.min(...lons) + Math.max(...lons)) / 2;
    const d = sites.length ? MIN_SPAN_DEG : 25;
    coordinates = [[lon - d, lat], [lon + d, lat], [lon, lat - d], [lon, lat + d]];
  }
  projection.fitExtent([[padding, padding], [size.width - padding, size.height - padding]], { type: "MultiPoint", coordinates });

  const placed = sites.map((p) => {
    const [x, y] = projection([p.lon, p.lat]) ?? [Number.NaN, Number.NaN];
    return { locationId: p.locationId, x, y };
  });
  return { projection, placed };
}
