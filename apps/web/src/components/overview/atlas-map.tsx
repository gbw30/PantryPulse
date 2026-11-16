"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { geoPath } from "d3-geo";
import { Layers, Minus, Plus, Scan } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Schema } from "@/lib/planning-api";
import { cn } from "@/lib/utils";
import { cityLabels, loadBasemap, type Basemap, type Box } from "./basemap";
import { clusterMarkers, type Band, type Cluster } from "./cluster";
import { fitSites } from "./map-projection";
import { DANGER_BANDS, DangerBandGlyph } from "./risk-legend";
import { usePanZoom } from "./use-pan-zoom";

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
/** A supply route as the API lists it. W5A-07 draws routes; this map accepts them and draws none yet. */
export type MapRoute = Schema["RouteEntry"];

type Props = {
  sites: MapSite[];
  selectedId: string | null;
  /** `opener` is the activated marker, so a panel can return focus to it. */
  onSelect(id: string, opener: HTMLElement): void;
  routes: MapRoute[];
  showAllRoutes: boolean;
  animateRoutes: boolean;
  /** Without it the "All supply routes" switch is disabled, with a note. */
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
const ZOOM_STEP = 1.5;
const MIN_K = 0.5;
const MAX_K = 64;
const PAN_KEYS: Record<string, [number, number]> = { ArrowLeft: [PAN_PX, 0], ArrowRight: [-PAN_PX, 0], ArrowUp: [0, PAN_PX], ArrowDown: [0, -PAN_PX] };

const RANK = { high: 3, medium: 2, low: 1 } as const;
const rank = (band: Band) => (band ? RANK[band] : 0);
const BAND_LABEL = Object.fromEntries(DANGER_BANDS.map((b) => [b.band, b.label])) as Record<NonNullable<Band>, string>;
const bandLabel = (band: Band) => (band ? BAND_LABEL[band] : "not ranked");
// Shape and text carry the band; colour only reinforces it. Green is never a band colour.
const BAND_STROKE = { high: "var(--pp-danger)", medium: "var(--pp-warning-fill)", low: "var(--pp-ink-muted)" } as const;
const HUB_TAG: Partial<Record<MapSite["role"], string>> = { hub: "Hub", distribution_center: "DC" };

function ClusterGlyph({ band, count }: { band: Band; count: number }) {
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
export function AtlasMap({ sites, selectedId, onSelect, showAllRoutes, onShowAllRoutesChange, label = "Site map", className, dimmedIds }: Props) {
  const { transform: t, bind, zoomBy, panBy, fitAll, flyTo } = usePanZoom({ minK: MIN_K, maxK: MAX_K });
  const bindRef = bind.ref;
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [basemap, setBasemap] = useState<Basemap | "error" | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const surfaceNode = useRef<HTMLDivElement | null>(null);
  const layersButton = useRef<HTMLButtonElement | null>(null);
  const layersId = useId();
  const noteId = useId();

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
    return fitSites(points, { width: Math.max(size.width - CONTROLS_PX, size.width / 2), height: size.height }, PADDING_PX);
  }, [placeKey, size]);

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
  const unplaced = sites.length - located.length;
  const screen = (c: Cluster) => ({ x: c.x + t.x, y: c.y + t.y });
  const markerBoxes: Box[] = clusters.map((c) => {
    const { x, y } = screen(c);
    const half = (c.ids.length > 1 ? CLUSTER_PX : MARKER_PX) / 2;
    const tag = c.ids.length === 1 && HUB_TAG[byId.get(c.ids[0])!.role] ? 22 : 0; // room for a "Hub"/"DC" tag
    return { left: x - half, top: y - half, right: x + half + tag, bottom: y + half };
  });
  const cities = fit && size && basemap && basemap !== "error"
    ? cityLabels(basemap.cities, (city) => {
      const p = fit.projection([city.lon, city.lat]);
      return p ? [p[0] * t.k + t.x, p[1] * t.k + t.y] : null;
    }, size, markerBoxes)
    : [];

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
        <Button variant="outline" size="icon-sm" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}><Plus aria-hidden="true" /></Button>
        <Button variant="outline" size="icon-sm" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}><Minus aria-hidden="true" /></Button>
        <Button variant="outline" size="icon-sm" aria-label="Fit all" title="Fit all" onClick={fitAll}><Scan aria-hidden="true" /></Button>
        <Button ref={layersButton} variant="outline" size="icon-sm" aria-label="Layers" title="Layers" aria-expanded={layersOpen} aria-controls={layersId} onClick={() => setLayersOpen((o) => !o)}><Layers aria-hidden="true" /></Button>
        {layersOpen && (
          <div id={layersId} role="group" aria-label="Map layers" className="absolute top-full right-0 mt-1 w-56 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-pp-action" checked={showAllRoutes} disabled={!onShowAllRoutesChange}
                aria-describedby={onShowAllRoutesChange ? undefined : noteId} onChange={(event) => onShowAllRoutesChange?.(event.target.checked)} />
              All supply routes
            </label>
            {!onShowAllRoutesChange && <p id={noteId} className="mt-1 text-xs text-muted-foreground">Routes arrive with the next update</p>}
          </div>
        )}
      </div>

      <div
        {...bind}
        ref={surface}
        role="group"
        aria-label="Map view: drag or use the arrow keys to pan, + and − to zoom"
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
          </svg>
        )}
        {clusters.map((cluster) => {
          const { x, y } = screen(cluster);
          const selected = selectedId !== null && cluster.ids.includes(selectedId);
          const dimmed = !!dimmedIds && cluster.ids.every((id) => dimmedIds.has(id));
          if (cluster.ids.length > 1) {
            const name = `${cluster.ids.length} sites, worst: ${bandLabel(cluster.worst)}`;
            return (
              <button key={cluster.ids.join(" ")} type="button" aria-label={name} title={`${name}. Zooms in until they separate.`} style={{ left: x, top: y }}
                className={cn("absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring", dimmed && "opacity-35")}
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
            <button key={site.locationId} type="button" aria-label={name} aria-current={selected || undefined}
              title={site.notRankedReason ? `${name}: ${site.notRankedReason}` : name} style={{ left: x, top: y }}
              className={cn("group absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring", dimmed && "opacity-35")}
              onClick={(event) => onSelect(site.locationId, event.currentTarget)}>
              {site.band ? <DangerBandGlyph band={site.band} size={16} /> : (
                <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" data-band-shape="square"><rect x="1.5" y="1.5" width="9" height="9" fill="var(--pp-surface)" stroke="var(--pp-ink-muted)" strokeWidth="1.5" /></svg>
              )}
              {selected && <span aria-hidden="true" className="pointer-events-none absolute -inset-1 rounded-full border-2 border-pp-action" />}
              {tag && <span aria-hidden="true" className="pointer-events-none absolute left-full rounded-sm bg-pp-surface/90 px-0.5 text-[10px] leading-tight font-bold text-pp-ink">{tag}</span>}
              {/* A keyboard-focused marker names its site; it opens toward the map's centre so the frame never clips it. */}
              <span aria-hidden="true" className={cn("pointer-events-none absolute hidden whitespace-nowrap rounded-md border border-border bg-popover px-1.5 py-0.5 text-xs text-popover-foreground shadow-sm group-focus-visible:block",
                size && x > size.width / 2 ? "right-0" : "left-0", size && y > size.height * 0.7 ? "bottom-full mb-1" : "top-full mt-1")}>{site.name}</span>
            </button>
          );
        })}
      </div>

      {(unplaced > 0 || basemap === "error") && (
        <div className="pointer-events-none absolute bottom-1 left-1 z-10 grid gap-0.5 text-xs">
          {unplaced > 0 && <p className="rounded bg-pp-surface/90 px-1.5 py-0.5">{unplaced} not on the map (no coordinates)</p>}
          {basemap === "error" && <p className="rounded bg-pp-surface/90 px-1.5 py-0.5">Basemap unavailable; sites are still placed by their coordinates.</p>}
        </div>
      )}
    </section>
  );
}
