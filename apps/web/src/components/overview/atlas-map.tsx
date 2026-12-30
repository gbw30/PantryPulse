"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { geoPath } from "d3-geo";
import { Layers, Minus, Pause, Play, Plus, Scan } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Schema } from "@/lib/planning-api";
import { cn } from "@/lib/utils";
import { setFlowPaused, useFlowPaused } from "./atlas-motion";
import { cityLabels, loadBasemap, type Basemap, type Box } from "./basemap";
import { clusterMarkers, type Band, type Cluster } from "./cluster";
import { fitSites } from "./map-projection";
import { DANGER_BANDS, DangerBandGlyph } from "./risk-legend";
import { FITTED, usePanZoom, type Transform } from "./use-pan-zoom";
import { routeMethodLabel } from "@/components/enrichment/route-list";

/** One site. `band: null` means the ranking gave it no row (not ranked); `notRankedReason` says why, when known. */
export type MapSite = {
  locationId: string;
  /** The site's display name; the marker is announced as "<name>, <band label>". */
  name: string;
  lat: number | null;
  lon: number | null;
  band: Band;
  role: Schema["LocationSummary"]["role"];
  notRankedReason?: string;
};
/** A supply route as the API lists it; a disabled route is never drawn. */
export type MapRoute = Schema["RouteEntry"];

type Props = {
  sites: MapSite[];
  selectedId: string | null;
  /** `opener` is the activated marker, so a panel can return focus to it. */
  onSelect(id: string, opener: HTMLElement): void;
  /** Drawn for the selected site only, unless `showAllRoutes` or `animateRoutes` asks for the whole network. */
  routes: MapRoute[];
  showAllRoutes: boolean;
  /** Settings → "Animate all supply routes": every route drawn with the moving flow, plus the pause control. */
  animateRoutes: boolean;
  /** Without it the "All supply routes" switch is disabled. */
  onShowAllRoutesChange?(on: boolean): void;
  /** The map region's accessible name. */
  label?: string;
  /** Sizes the map; it fills this box. */
  className?: string;
  /** Sites the list's search leaves out: drawn faint, still focusable and named. */
  dimmedIds?: ReadonlySet<string>;
};

const MARKER_PX = 24; // a single marker's hit area (WCAG 2.5.8 minimum)
const CLUSTER_PX = 30;
// Centres closer than this merge, so two single 24 px markers never overlap at all (Review Focus 1 allows half).
const CLUSTER_THRESHOLD_PX = 28;
const PADDING_PX = 24;
// The 2×2 control block (two 32 px buttons, gaps and inset) on the right: sites are fitted left of it, so none sits under it.
const CONTROLS_PX = 80;
const PAN_PX = 60;
// Opaque in both themes (the outline variant is see-through in dark), so no city name shows through a control.
const MAP_CONTROL = "bg-pp-surface hover:bg-accent dark:bg-pp-surface dark:hover:bg-accent";
const ZOOM_STEP = 1.5;
const MIN_K = 0.5;
const MAX_K = 64;
const PAN_KEYS: Record<string, [number, number]> = { ArrowLeft: [PAN_PX, 0], ArrowRight: [-PAN_PX, 0], ArrowUp: [0, PAN_PX], ArrowDown: [0, -PAN_PX] };

const RANK = { high: 3, medium: 2, low: 1 } as const;
const rank = (band: Band) => (band ? RANK[band] : 0);
const BAND_LABEL = Object.fromEntries(DANGER_BANDS.map((b) => [b.band, b.label])) as Record<NonNullable<Band>, string>;
const bandLabel = (band: Band) => (band ? BAND_LABEL[band] : "not ranked");
// Shape and text carry the band; colour only reinforces it. Green is never a band colour. A cluster's outline keeps 3:1
// on the land, full and faded (band-glyph-contrast.test.tsx): the amber fill is 2.06:1 there, so medium uses the darker
// warning tone.
const BAND_STROKE = { high: "var(--pp-danger)", medium: "var(--pp-warning)", low: "var(--pp-ink-muted)" } as const;
const HUB_TAG: Partial<Record<MapSite["role"], string>> = { hub: "Hub", distribution_center: "DC" };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
// A straight-line estimate is whole miles; a measured route (road or routes.csv) keeps one decimal.
const miles = (route: MapRoute) => (route.method === "straight_line_estimate" ? Math.round(Number(route.road_miles)).toString() : Number(route.road_miles).toFixed(1));
const distance = (route: MapRoute) =>
  route.road_miles === null ? plural(route.travel_days, "day") : `${miles(route)} mi · ${plural(route.travel_days, "day")}`;
/** "42.3 mi · 1 day", "≈ 55 mi · 2 days" for a straight-line estimate (never shown as a measured road distance), or
 *  "2 days" when the route has no miles. */
export const routeLabel = (route: MapRoute) =>
  route.method === "straight_line_estimate" && route.road_miles !== null ? `≈ ${distance(route)}` : distance(route);
/** The routes list's words: the estimate is named as `route-list.tsx` names it. */
export const routeText = (route: MapRoute) => `${distance(route)}${route.method === "straight_line_estimate" ? `, ${routeMethodLabel(route)}` : ""}`;
// 11 px text, measured generously so a box never undercounts; `line` keeps other lines a stroke clear; `arrow` boxes an arrowhead.
const ROUTE_LABEL_PX = { char: 6.5, pad: 6, height: 14, line: 2, arrow: 10 };
const sameTrip = (a: MapRoute, b: MapRoute) => a.method === b.method && a.travel_days === b.travel_days
  && (a.road_miles === null || b.road_miles === null ? a.road_miles === b.road_miles : Number(a.road_miles) === Number(b.road_miles));
/** One entry per line to draw: a route, or both directions of a site pair when their method, miles and days match. */
export function mergeRoutePairs(routes: MapRoute[]): MapRoute[][] {
  const oneWay = new Map<string, MapRoute[]>(); // by "from→to", until the way back joins it
  const lines: MapRoute[][] = [];
  for (const route of routes) {
    const back = `${route.to_location_id}→${route.from_location_id}`;
    const pair = oneWay.get(back);
    if (pair && sameTrip(pair[0], route)) { pair.push(route); oneWay.delete(back); continue; }
    const line = [route];
    lines.push(line);
    oneWay.set(`${route.from_location_id}→${route.to_location_id}`, line);
  }
  return lines;
}
const touches = (route: MapRoute, id: string | null) => id !== null && (route.from_location_id === id || route.to_location_id === id);
const hits = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
type Point = { x: number; y: number };
/** `route` is the first direction; `both` holds the way back too when the pair is drawn as one two-way line. */
type DrawnRoute = { key: string; route: MapRoute; both: MapRoute[]; from: Point; to: Point; mid: Point; strong: boolean; label: (Point & { box: Box }) | null };

/** Does the segment a→b enter the box? (Liang–Barsky clipping.) */
function crossesBox(a: Point, b: Point, box: Box): boolean {
  let lo = 0, hi = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - box.left], [dx, box.right - a.x], [-dy, a.y - box.top], [dy, box.bottom - a.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) lo = Math.max(lo, r); else hi = Math.min(hi, r);
    if (lo > hi) return false;
  }
  return true;
}
const around = (p: Point, w: number, h: number): Box => ({ left: p.x - w / 2, top: p.y - h / 2, right: p.x + w / 2, bottom: p.y + h / 2 });

/**
 * Places each route's label on its own line (the line runs under the label's halo), so a label never reads as a
 * neighbour's (W5A-11). It tries points along the line from the picked end (else the supplying end), favouring the half
 * away from that crowded shared end, and skips a spot that would touch another route's line, a marker, a one-way
 * arrowhead, another label or the control block, or leave the view. A label that fits nowhere is left out; the route
 * list for screen readers still names it. The way back of the same pair shares the segment, so it is no obstacle.
 */
function placeRouteLabels(routes: Omit<DrawnRoute, "label">[], markers: Box[], size: { width: number; height: number }, selectedId: string | null): DrawnRoute[] {
  const arrows = routes.filter((r) => r.both.length === 1).map((r) => around(r.mid, ROUTE_LABEL_PX.arrow, ROUTE_LABEL_PX.arrow));
  const taken: Box[] = [...markers, ...arrows, { left: size.width - CONTROLS_PX, top: 0, right: size.width, bottom: 120 }];
  return routes.map((r) => {
    // Only the picked site's routes are labelled: the whole network's labels would tangle (W5A-11 S3).
    if (!r.strong) return { ...r, label: null };
    const w = routeLabel(r.route).length * ROUTE_LABEL_PX.char + ROUTE_LABEL_PX.pad;
    const back = `${r.route.to_location_id}→${r.route.from_location_id}`;
    const others = routes.filter((o) => o.key !== r.key && o.key !== back);
    const [near, far] = r.route.to_location_id === selectedId ? [r.to, r.from] : [r.from, r.to];
    for (const along of [0.6, 0.75, 0.5, 0.85, 0.4]) {
      const x = near.x + (far.x - near.x) * along, y = near.y + (far.y - near.y) * along;
      const box = around({ x, y }, w, ROUTE_LABEL_PX.height);
      const clear = around({ x, y }, w + 2 * ROUTE_LABEL_PX.line, ROUTE_LABEL_PX.height + 2 * ROUTE_LABEL_PX.line);
      if (box.left < 0 || box.top < 0 || box.right > size.width || box.bottom > size.height || taken.some((b) => hits(box, b))
        || others.some((o) => crossesBox(o.from, o.to, clear))) continue;
      taken.push(box);
      return { ...r, label: { x, y, box } };
    }
    return { ...r, label: null };
  });
}

export function ClusterGlyph({ band, count }: { band: Band; count: number }) {
  const stroke = band ? BAND_STROKE[band] : "var(--pp-ink-muted)";
  const shape = { fill: "var(--pp-surface)", stroke, strokeWidth: 2.5, strokeLinejoin: "round" as const };
  return (
    <svg width={CLUSTER_PX} height={CLUSTER_PX} viewBox="0 0 30 30" aria-hidden="true" data-band-shape={band ?? "square"}>
      {band === "high" && <path d="M15 1.5 L28.5 15 L15 28.5 L1.5 15 Z" {...shape} />}
      {band === "medium" && <path d="M15 2 L28.5 27.5 H1.5 Z" {...shape} />}
      {band === "low" && <circle cx="15" cy="15" r="12.5" {...shape} />}
      {band === null && <rect x="3" y="3" width="24" height="24" {...shape} />}
      <text x="15" y={band === "medium" ? 22 : 15} dominantBaseline="central" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--pp-ink)">{count}</text>
    </svg>
  );
}

/**
 * The Overview map: bundled US state and county lines on green land, city names that never cover a marker, band-shaped
 * markers that cluster when crowded, and our own pan and zoom (drag, wheel, pinch, keys, buttons). Nothing is fetched
 * from another origin. The first view fits every placed site; a site with no coordinates is counted, never guessed.
 */
export function AtlasMap({ sites, selectedId, onSelect, routes, showAllRoutes, animateRoutes, onShowAllRoutesChange, label = "Site map", className, dimmedIds }: Props) {
  const { transform: t, bind, zoomBy, panBy, fitAll, flyTo, centreOn, heading } = usePanZoom({ minK: MIN_K, maxK: MAX_K });
  const bindRef = bind.ref;
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [basemap, setBasemap] = useState<Basemap | "error" | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const surfaceNode = useRef<HTMLDivElement | null>(null);
  const layersButton = useRef<HTMLButtonElement | null>(null);
  const layersId = useId();
  const arrowId = `pp-route-arrow-${useId().replace(/[^\w-]/g, "")}`;
  const flowPaused = useFlowPaused();

  useEffect(() => {
    let live = true;
    loadBasemap().then((b) => { if (live) setBasemap(b); }, () => { if (live) setBasemap("error"); });
    return () => { live = false; };
  }, []);

  const surface = useCallback((node: HTMLDivElement | null) => {
    surfaceNode.current = node;
    const unbind = bindRef(node);
    if (!node) return unbind;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (s && s.width === width && s.height === height ? s : { width, height }));
    });
    observer.observe(node);
    return () => { observer.disconnect(); unbind?.(); };
  }, [bindRef]);

  // Keyed by value, so a caller's new array with the same sites keeps the fit and the drawn basemap.
  const located = sites.filter((s) => s.lat !== null && s.lon !== null);
  const placeKey = JSON.stringify(located.map((s) => [s.locationId, s.lat, s.lon]));
  const bandKey = JSON.stringify(located.map((s) => [s.locationId, s.band]));
  const fit = useMemo(() => {
    if (!size || size.width === 0 || size.height === 0) return null;
    const points = (JSON.parse(placeKey) as [string, number, number][]).map(([locationId, lat, lon]) => ({ locationId, lat, lon }));
    return { size, ...fitSites(points, { width: Math.max(size.width - CONTROLS_PX, size.width / 2), height: size.height }, PADDING_PX) };
  }, [placeKey, size]);

  // The picked site's partners on its enabled routes: the map fits them with it, and they keep full strength.
  const partnerIds = selectedId === null ? [] : [...new Set(routes.flatMap((r) => (!r.disabled && touches(r, selectedId)
    ? [r.from_location_id === selectedId ? r.to_location_id : r.from_location_id] : [])))].sort();
  const pickKey = selectedId === null ? null : JSON.stringify([selectedId, ...partnerIds]);

  // Picking a site (list row, marker, Prev/Next) fits it and its route partners into the first view's padded area at up
  // to the closest zoom, or centres it when it has none (spec §4.1, §4.2, W5A-11). A site with no coordinates is not
  // placed, so the map stays where it is (Review Focus 2). The pick is fitted again when its routes arrive or the map is
  // resized (Site details narrows it), unless the user has moved the map since. A resize fits the sites anew, so any other
  // view then keeps its middle and scale: the old pan and zoom would show empty paper (W5A-12).
  const shown = useRef<{ fit: typeof fit; site: string | null; key: string | null; view: Transform | null }>({ fit: null, site: null, key: null, view: null });
  useLayoutEffect(() => {
    const last = shown.current;
    if (!fit || (fit === last.fit && pickKey === last.key)) return;
    const resized = last.fit !== null && last.fit !== fit;
    const picked = selectedId !== last.site;
    const now = heading();
    const framePick = () => {
      const ids: string[] = pickKey ? JSON.parse(pickKey) : [];
      const site = fit.placed.find((p) => p.locationId === ids[0]);
      if (!site) return null;
      const group = fit.placed.filter((p) => ids.includes(p.locationId) && Number.isFinite(p.x) && Number.isFinite(p.y));
      if (group.length < 2) return centreOn(site, resized);
      const xs = group.map((p) => p.x), ys = group.map((p) => p.y);
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const area = { width: Math.max(fit.size.width - CONTROLS_PX, fit.size.width / 2), height: fit.size.height };
      const k = Math.min((area.width - 2 * PADDING_PX) / Math.max(right - left, 1e-6), (area.height - 2 * PADDING_PX) / Math.max(bottom - top, 1e-6));
      return flyTo({ x: (left + right) / 2, y: (top + bottom) / 2 }, Math.min(k, MAX_K), { x: area.width / 2, y: area.height / 2 }, resized);
    };
    const view = picked || now === last.view ? framePick() : null;
    if (!view && resized && now !== FITTED) {
      const { projection, size: { width, height } } = last.fit!;
      const middle = projection.invert?.([(width / 2 - now.x) / now.k, (height / 2 - now.y) / now.k]);
      const p = middle && fit.projection(middle);
      if (p) flyTo({ x: p[0], y: p[1] }, now.k * projection.scale() / fit.projection.scale(), { x: fit.size.width / 2, y: fit.size.height / 2 }, true);
    }
    shown.current = { fit, site: selectedId, key: pickKey, view };
  }, [selectedId, pickKey, fit, centreOn, flyTo, heading]);

  // Turning "All supply routes" on shows the whole network again.
  useEffect(() => { if (showAllRoutes) fitAll(); }, [showAllRoutes, fitAll]);

  const paths = useMemo(() => {
    if (!fit || !size || !basemap || basemap === "error") return null;
    // Drop geometry far outside the view; panning up to two views away (or zooming out to MIN_K) still shows land.
    const path = geoPath(fit.projection.clipExtent([[-2 * size.width, -2 * size.height], [3 * size.width, 3 * size.height]]));
    return { land: path(basemap.states) ?? "", counties: path(basemap.counties) ?? "" };
  }, [fit, size, basemap]);

  const clusters = useMemo(() => {
    if (!fit) return [];
    const bands = new Map(JSON.parse(bandKey) as [string, Band][]);
    const found = clusterMarkers(fit.placed.map((p) => ({ id: p.locationId, x: p.x * t.k, y: p.y * t.k, band: bands.get(p.locationId) ?? null })), CLUSTER_THRESHOLD_PX);
    // Tab order: worst band first, then the caller's order.
    return found.map((c, i) => ({ c, i })).sort((a, b) => rank(b.c.worst) - rank(a.c.worst) || a.i - b.i).map(({ c }) => c);
  }, [fit, bandKey, t.k]);

  const byId = new Map(sites.map((s) => [s.locationId, s]));
  // With a site picked, the markers off its enabled routes fade (opacity only; shape and text stay).
  const fullStrength = new Set(selectedId === null ? [] : [selectedId, ...partnerIds]);
  const unplaced = sites.length - located.length;
  const screen = (c: Cluster) => ({ x: c.x + t.x, y: c.y + t.y });
  const markerBoxes: Box[] = clusters.map((c) => {
    const { x, y } = screen(c);
    const half = (c.ids.length > 1 ? CLUSTER_PX : MARKER_PX) / 2;
    const tag = c.ids.length === 1 && HUB_TAG[byId.get(c.ids[0])!.role] ? 22 : 0; // room for a "Hub"/"DC" tag
    return { left: x - half, top: y - half, right: x + half + tag, bottom: y + half };
  });

  // Routes: none until a site is picked (then its own), or the whole network from Layers or the animate setting (spec §4.5).
  // An end inside a cluster is drawn to the cluster; an end with no coordinates, or both ends in one cluster, is not drawn.
  const at = new Map(clusters.flatMap((c) => c.ids.map((id) => [id, screen(c)] as const)));
  const wanted = routes.filter((r) => !r.disabled && (showAllRoutes || animateRoutes || touches(r, selectedId)));
  const drawnRoutes = size ? placeRouteLabels(
    mergeRoutePairs(wanted).flatMap((both) => {
      const [route] = both;
      const from = at.get(route.from_location_id), to = at.get(route.to_location_id);
      if (!from || !to || (from.x === to.x && from.y === to.y)) return [];
      const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      return [{ key: `${route.from_location_id}→${route.to_location_id}`, route, both, from, to, mid, strong: touches(route, selectedId) }];
    }).sort((a, b) => Number(b.strong) - Number(a.strong)), // the selected site's labels claim their places first
    markerBoxes, size, selectedId,
  ) : [];
  const cities = fit && size && basemap && basemap !== "error"
    ? cityLabels(basemap.cities, (city) => {
      const p = fit.projection([city.lon, city.lat]);
      return p ? [p[0] * t.k + t.x, p[1] * t.k + t.y] : null;
    }, size, [...markerBoxes, ...drawnRoutes.flatMap((r) => (r.label ? [r.label.box] : []))]) // markers and route labels win
    : [];
  const flowing = animateRoutes && !flowPaused; // under reduced motion supply-flow.css hides the flow

  /** Zooms in on a cluster's centre until its members no longer merge (or to the closest zoom). */
  const split = (cluster: Cluster) => {
    if (!fit) return;
    const members = fit.placed.filter((p) => cluster.ids.includes(p.locationId));
    let k = t.k;
    while (k < MAX_K) {
      k = Math.min(MAX_K, k * ZOOM_STEP);
      if (clusterMarkers(members.map((p) => ({ id: p.locationId, x: p.x * k, y: p.y * k, band: null })), CLUSTER_THRESHOLD_PX).length > 1) break;
    }
    const mean = (pick: (p: (typeof members)[number]) => number) => members.reduce((s, p) => s + pick(p), 0) / members.length;
    flyTo({ x: mean((p) => p.x), y: mean((p) => p.y) }, k);
    surfaceNode.current?.focus(); // the cluster's button goes away; keep the keyboard on the map
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const pan = PAN_KEYS[event.key];
    if (pan) panBy(pan[0], pan[1]);
    else if (event.key === "+" || event.key === "=") zoomBy(ZOOM_STEP);
    else if (event.key === "-" || event.key === "_") zoomBy(1 / ZOOM_STEP);
    else return;
    event.preventDefault();
  };

  return (
    <section aria-label={label} className={cn("relative aspect-video w-full rounded-lg", className)}>
      {/* Before the markers in the DOM, so the controls are a few tabs away however many sites there are. */}
      {/* The Layers menu takes its own Escape (preventDefault), so an open site panel stays open (W5A-06). */}
      <div className="absolute top-2 right-2 z-20 grid grid-cols-2 gap-1"
        onKeyDown={(event) => { if (event.key === "Escape" && layersOpen) { event.preventDefault(); setLayersOpen(false); layersButton.current?.focus(); } }}>
        <Button variant="outline" size="icon-sm" className={MAP_CONTROL} aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}><Plus aria-hidden="true" /></Button>
        <Button variant="outline" size="icon-sm" className={MAP_CONTROL} aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}><Minus aria-hidden="true" /></Button>
        <Button variant="outline" size="icon-sm" className={MAP_CONTROL} aria-label="Fit all" title="Fit all" onClick={fitAll}><Scan aria-hidden="true" /></Button>
        <Button ref={layersButton} variant="outline" size="icon-sm" className={MAP_CONTROL} aria-label="Layers" title="Layers" aria-expanded={layersOpen} aria-controls={layersId} onClick={() => setLayersOpen((o) => !o)}><Layers aria-hidden="true" /></Button>
        {/* WCAG 2.2.2: the moving flow can be stopped here; remembered per browser. */}
        {animateRoutes && (
          <Button variant="outline" size="icon-sm" className={MAP_CONTROL} aria-label="Pause link animation" title={flowPaused ? "Link animation paused" : "Pause link animation"}
            aria-pressed={flowPaused} onClick={() => setFlowPaused(!flowPaused)}>{flowPaused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}</Button>
        )}
        {layersOpen && (
          <div id={layersId} role="group" aria-label="Map layers" className="absolute top-full right-0 mt-1 w-56 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-pp-action" checked={showAllRoutes} disabled={!onShowAllRoutesChange}
                onChange={(event) => onShowAllRoutesChange?.(event.target.checked)} />
              All supply routes
            </label>
          </div>
        )}
      </div>

      <div
        {...bind}
        ref={surface}
        role="group"
        aria-label="Map view: drag or use the arrow keys to pan, + and − to zoom"
        data-transform={`${t.x.toFixed(1)} ${t.y.toFixed(1)} ${t.k.toFixed(3)}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        style={{
          ...bind.style,
          // Ruled paper under the land (LedgerFresh): water and other countries stay plain.
          backgroundImage: "repeating-linear-gradient(to bottom, transparent 0 23px, color-mix(in oklab, var(--pp-border) 60%, transparent) 23px 24px)",
        }}
        className="absolute inset-0 cursor-grab overflow-hidden rounded-[inherit] bg-pp-canvas outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
      >
        {size && (
          <svg aria-hidden="true" width={size.width} height={size.height} className="absolute inset-0">
            {paths && (
              <g transform={`translate(${t.x} ${t.y}) scale(${t.k})`}>
                <g data-layer="land"><path d={paths.land} fill="var(--pp-tint)" stroke="color-mix(in oklab, var(--pp-action) 45%, var(--pp-tint))" strokeWidth={1.2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" /></g>
                <g data-layer="counties"><path d={paths.counties} fill="none" stroke="color-mix(in oklab, var(--pp-action) 22%, transparent)" strokeWidth={0.6} vectorEffect="non-scaling-stroke" /></g>
              </g>
            )}
            <g data-layer="cities" fontSize="11" fontStyle="italic" textAnchor="middle" dominantBaseline="central">
              {cities.map(({ city, x, y }) => (
                <text key={`${city.name}-${city.state}`} x={x} y={y} fill="var(--pp-ink-muted)" stroke="var(--pp-tint)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">{city.name}</text>
              ))}
            </g>
            {drawnRoutes.length > 0 && (
              <g data-layer="routes">
                <defs>
                  {/* The direction mark: an arrowhead at each line's middle, pointing away from the supplying site. */}
                  {(["muted", "strong"] as const).map((tone) => (
                    <marker key={tone} id={`${arrowId}-${tone}`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                      <path d="M1 1 L9 5 L1 9 Z" fill={tone === "strong" ? "var(--pp-ink)" : "var(--pp-ink-muted)"} />
                    </marker>
                  ))}
                </defs>
                {/* A two-way line (both directions alike) gets no arrowhead: it would claim one direction. */}
                {drawnRoutes.map(({ key, both, from, mid, to, strong }) => (
                  <polyline key={key} data-route={key} points={`${from.x},${from.y} ${mid.x},${mid.y} ${to.x},${to.y}`} markerMid={both.length > 1 ? undefined : `url(#${arrowId}-${strong ? "strong" : "muted"})`}
                    fill="none" stroke={strong ? "var(--pp-ink)" : "var(--pp-ink-muted)"} strokeWidth={strong ? 2 : 1.25} strokeLinecap="round" className={cn(flowing && "pp-supply-emphasis")} />
                ))}
                {/* A two-way line flows both ways, as the legend says. */}
                {flowing && drawnRoutes.flatMap(({ key, both, from, to, strong }) => (both.length > 1 ? [[from, to], [to, from]] : [[from, to]]).map(([a, b], i) => (
                  <line key={`${key} ${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="pp-supply-flow" data-emphasis={strong || undefined} />
                )))}
                <g fontSize="11" textAnchor="middle" dominantBaseline="central" className="tabular-nums">
                  {drawnRoutes.map(({ key, route, label: spot, strong }) => spot && (
                    <g key={key}>
                      {/* The halo: the line runs under the label, never through its text. */}
                      <rect x={spot.box.left} y={spot.box.top} width={spot.box.right - spot.box.left} height={spot.box.bottom - spot.box.top} rx={3} fill="var(--pp-canvas)" />
                      <text data-route-label={key} x={spot.x} y={spot.y} fill={strong ? "var(--pp-ink)" : "var(--pp-ink-muted)"} fontWeight={strong ? 600 : 400}
                        stroke="var(--pp-canvas)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">{routeLabel(route)}</text>
                    </g>
                  ))}
                </g>
              </g>
            )}
          </svg>
        )}
        {clusters.map((cluster) => {
          const { x, y } = screen(cluster);
          const selected = selectedId !== null && cluster.ids.includes(selectedId);
          const dimmed = !!dimmedIds && cluster.ids.every((id) => dimmedIds.has(id));
          // The search dim fades the whole button; the pick fades only the glyph, so the two never multiply and the ring,
          // tag and focus name stay full strength. At 0.75 every glyph's outline keeps 3:1 on the land.
          const faded = selectedId !== null && !dimmed && !cluster.ids.some((id) => fullStrength.has(id));
          if (cluster.ids.length > 1) {
            const name = `${cluster.ids.length} sites, worst: ${bandLabel(cluster.worst)}`;
            return (
              <button key={cluster.ids.join(" ")} type="button" aria-label={name} data-faded={faded || undefined} title={`${name}. Zooms in until they separate.`} style={{ left: x, top: y }}
                className={cn("absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring", dimmed && "opacity-35", faded && "[&_svg]:opacity-75")}
                onClick={() => split(cluster)}>
                <ClusterGlyph band={cluster.worst} count={cluster.ids.length} />
                {selected && <span aria-hidden="true" className="pointer-events-none absolute -inset-1 rounded-full border-2 border-pp-action" />}
              </button>
            );
          }
          const site = byId.get(cluster.ids[0])!;
          const name = `${site.name}, ${bandLabel(site.band)}`;
          const tag = site.band ? HUB_TAG[site.role] : undefined;
          return (
            <button key={site.locationId} type="button" aria-label={name} aria-current={selected || undefined} data-faded={faded || undefined}
              title={site.notRankedReason ? `${name}: ${site.notRankedReason}` : name} style={{ left: x, top: y }}
              className={cn("group absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring", dimmed && "opacity-35", faded && "[&_svg]:opacity-75")}
              onClick={(event) => onSelect(site.locationId, event.currentTarget)}>
              <DangerBandGlyph band={site.band} size={16} />
              {selected && <span aria-hidden="true" className="pointer-events-none absolute -inset-1 rounded-full border-2 border-pp-action" />}
              {tag && <span aria-hidden="true" className="pointer-events-none absolute left-full rounded-sm bg-pp-surface/90 px-0.5 text-[10px] leading-tight font-bold text-pp-ink">{tag}</span>}
              {/* A keyboard-focused marker names its site; it opens toward the map's centre so the frame never clips it. */}
              <span aria-hidden="true" className={cn("pointer-events-none absolute hidden whitespace-nowrap rounded-md border border-border bg-popover px-1.5 py-0.5 text-xs text-popover-foreground shadow-sm group-focus-visible:block",
                size && x > size.width / 2 ? "right-0" : "left-0", size && y > size.height * 0.7 ? "bottom-full mb-1" : "top-full mt-1")}>{site.name}</span>
            </button>
          );
        })}
      </div>

      {drawnRoutes.length > 0 && (
        <ul aria-label="Supply routes on the map" className="sr-only">
          {drawnRoutes.flatMap(({ both }) => both).map((route) => (
            <li key={`${route.from_location_id}→${route.to_location_id}`}>{byId.get(route.from_location_id)?.name ?? route.from_location_id} to {byId.get(route.to_location_id)?.name ?? route.to_location_id}: {routeText(route)}</li>
          ))}
        </ul>
      )}
      {(unplaced > 0 || basemap === "error") && (
        <div className="pointer-events-none absolute bottom-1 left-1 z-10 grid gap-0.5 text-xs">
          {unplaced > 0 && <p className="rounded bg-pp-surface/90 px-1.5 py-0.5">{unplaced} not on the map (no coordinates)</p>}
          {basemap === "error" && <p className="rounded bg-pp-surface/90 px-1.5 py-0.5">Basemap unavailable; sites are still placed by their coordinates.</p>}
        </div>
      )}
    </section>
  );
}
