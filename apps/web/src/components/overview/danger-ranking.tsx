"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { SALES_LABEL } from "@/components/data-explorer/trust-panel";
import { currentRunId, ForecastRunsNote, RunForecast, useForecastRun } from "@/components/forecast/forecast-run";
import { InboundNote, SampleBadge, useNetwork } from "@/components/shell/network-switcher";
import { usePresenterOptional } from "@/components/shell/presenter-session";
import { networkApi, type Network } from "@/lib/network-api";
import { ApiError, type Schema } from "@/lib/planning-api";
import { cn } from "@/lib/utils";
import { formatUnits } from "@/lib/units";
import { LocationInspector } from "./location-inspector";
import { AtlasMap, type MapRoute, type MapSite } from "./atlas-map";
import { useRoutesAnimated } from "./atlas-motion";
import { DANGER_BANDS, DangerBandGlyph, DangerLegend } from "./risk-legend";
import { SiteListPanel, readSort, saveSort } from "./site-list-panel";
import { SitePanel } from "./site-panel";
import { arrangeSites, buildSiteRows, type SiteSort } from "./site-rows";
import { DC_NOTE, retailReason, scoreText } from "./site-story";

type Ranking = Schema["DangerRanking"];
type Row = Schema["DangerRow"];

const BAND_LABEL = Object.fromEntries(DANGER_BANDS.map((b) => [b.band, b.label])) as Record<Row["band"], string>;
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const unitsText = (row: Row) => `${formatUnits(row.driving_units, row.unit)} ${row.reason === "expiry" ? "expiring unsold" : "projected unmet"}`;
// W5-UI04 (V1-A08): a row built from sales history says so; demand and unknown bases say nothing.
const basisText = (row: Row) => (row.basis === "sales" ? `Basis: ${SALES_LABEL}` : null);
type Role = Schema["LocationList"]["locations"][number]["role"];

type View = "list" | "table";

type RankingProps = {
  ranking: Ranking;
  /** "Archer Road Pantry (P-12)" once the location list has loaded; the bare ID until then. */
  label?: (locationId: string) => string;
  /** Opens the site inspector; absent for a location the list doesn't know. */
  onSelect?: (locationId: string, opener: HTMLElement) => void;
  canSelect?: (locationId: string) => boolean;
  /** The location's role, once the location list has loaded (a DC's row explains its expiry). */
  role?: (locationId: string) => Role | undefined;
  /** False when the section shows the legend beside the map instead. */
  showLegend?: boolean;
};

/** The ranking's table view: band (text + shape), score, the driving product in its own unit and the first day. The
 *  list view is `SiteListPanel` (W5A-05). */
export function DangerRanking({ ranking, label = (id) => id, onSelect, canSelect = () => true, role = () => undefined, showLegend = true }: RankingProps) {
  const rows = [...ranking.rows].sort((a, b) => a.rank - b.rank);
  const retail = ranking.mode === "RETAIL";
  const why = (row: Row) => <>{retailReason(row)}{role(row.location_id) === "distribution_center" && <>. {DC_NOTE}.</>}</>;
  const name = (id: string, className: string) => onSelect && canSelect(id)
    ? <button type="button" className={cn(className, "text-left underline underline-offset-2 hover:text-primary")} onClick={(e) => onSelect(id, e.currentTarget)}>{label(id)}</button>
    : <span className={className}>{label(id)}</span>;
  return (
    <div className="grid gap-3">
      {showLegend && <DangerLegend mode={ranking.mode} />}
        <div className="overflow-x-auto rounded-lg border border-border" role="group" aria-label="Scrollable danger ranking table" tabIndex={0}>
          <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
            <caption className="px-3 py-2 text-left font-medium">Danger ranking ({rows.length} locations)</caption>
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>{["Location", "Rank", "Band", "Score", "Driving product", "Units (that product)", retail ? "First day short or expiring" : "First deficit"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.location_id} className="border-t border-border">
                  <td className="px-3 py-2">{name(row.location_id, "font-medium")}</td>
                  <td className="px-3 py-2 tabular-nums">{row.rank}</td>
                  <td className="px-3 py-2"><span className="inline-flex items-center gap-1.5"><DangerBandGlyph band={row.band} />{BAND_LABEL[row.band]}</span></td>
                  <td className="px-3 py-2">{scoreText(row, ranking.mode)}{retail && <span className="block text-xs text-muted-foreground">{why(row)}</span>}</td>
                  <td className="px-3 py-2">{row.driving_product_id}{basisText(row) && <span className="block text-xs text-muted-foreground">{basisText(row)}</span>}</td>
                  <td className="px-3 py-2 tabular-nums">{unitsText(row)}</td>
                  <td className="px-3 py-2 tabular-nums">{row.first_deficit_date ? shortDate(row.first_deficit_date) : "None in horizon"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
    </div>
  );
}

type Load = { status: "loading" } | { status: "error"; code: string } | { status: "ready"; ranking: Ranking };
type Places = { status: "loading" } | { status: "error"; code: string } | { status: "ready"; list: Schema["LocationList"] };
const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : "REQUEST_FAILED");
const words = (code: string) => code.replaceAll("_", " ").toLowerCase();

/**
 * The chosen v1 network's danger ranking for its current forecast run, its locations placed by coordinates, and
 * the site inspector, with the presenter's "Run forecast" control (W4-02). Kept apart from the demo atlas snapshot
 * so fixture and v1 data never mix.
 */
export function DangerRankingSection({ header }: { header?: React.ReactNode }) {
  const { network } = useNetwork();
  return network ? <RankingSection key={network.id} network={network} header={header} /> : null;
}

function RankingSection({ network, header }: { network: Network; header?: React.ReactNode }) {
  const { runs, reload } = useForecastRun(network);
  const presenter = usePresenterOptional()?.state === "presenter";
  const forecastRunId = currentRunId(runs);
  const routes = useRoutes(network);
  return (
    <>
    {/* W4-03 ux-critic #5: "Run forecast" is a presenter tool, not the ranking's main action, so it sits beside the page header. */}
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      {header}
      {presenter && runs.status === "ready" && (
        <div role="group" aria-label="Presenter controls" className="grid justify-items-start gap-1">
          <span className="font-condensed text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">Presenter</span>
          <RunForecast network={network} latest={runs.latest} onDone={reload} />
        </div>
      )}
    </div>
    <section aria-labelledby="danger-heading" className="relative grid gap-3 rounded-xl border border-border bg-card p-4">
      {/* lg:pr-32 keeps the heading clear of the ranking's List/Table toggle, which sits at the section's top right. */}
      <div className="flex flex-wrap items-center gap-2 lg:pr-32">
        <h2 id="danger-heading" className="text-lg font-semibold">Danger ranking · {network.name}</h2>
        {network.is_sample && <SampleBadge />}
      </div>
      <InboundNote provided={network.inbound_file_provided} />
      <ForecastRunsNote runs={runs} onRetry={reload} none="Run a forecast for this network to rank its locations by danger." />
      {/* A new forecast run starts from loading, with nothing selected. */}
      {forecastRunId && <RankingBody key={forecastRunId} network={network} forecastRunId={forecastRunId} routes={routes} />}
    </section>
    </>
  );
}

type RouteLoad = { version: string | null } & ({ status: "loading" } | { status: "ready"; routes: MapRoute[] } | { status: "error"; code: string });
type Routes = RouteLoad & { retry(): void };

/** The network's supply routes, read once per network data version (a forecast run doesn't change them). */
function useRoutes(network: Network): Routes {
  const version = network.dataset_version_id ?? null;
  const [load, setLoad] = useState<RouteLoad>({ version, status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true; // a late answer for an older version or attempt is dropped
    networkApi.routes(network.id).then(
      (list) => { if (active) setLoad({ version, status: "ready", routes: list.routes }); },
      (error: unknown) => { if (active) setLoad({ version, status: "error", code: codeOf(error) }); },
    );
    return () => { active = false; };
  }, [network.id, version, attempt]);
  const current: RouteLoad = load.version === version ? load : { version, status: "loading" };
  return { ...current, retry: () => { setLoad({ version, status: "loading" }); setAttempt((a) => a + 1); } };
}

function RankingBody({ network, forecastRunId, routes }: { network: Network; forecastRunId: string; routes: Routes }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [places, setPlaces] = useState<Places>({ status: "loading" });
  const [attempt, setAttempt] = useState({ ranking: 0, places: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>("list");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SiteSort>(readSort); // only ever rendered on the client, after the forecast runs load
  const [details, setDetails] = useState(false);
  const [allRoutes, setAllRoutes] = useState(false);
  const animateRoutes = useRoutesAnimated();
  // The row or marker that opened the site, and the button that opened Site details: each takes focus back.
  const opener = useRef<{ id: string; element: HTMLElement } | null>(null);
  const detailsOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    let active = true;
    networkApi.danger(network.id, forecastRunId).then(
      (ranking) => { if (active) setLoad({ status: "ready", ranking }); },
      (error: unknown) => { if (active) setLoad({ status: "error", code: codeOf(error) }); },
    );
    return () => { active = false; };
  }, [network.id, forecastRunId, attempt.ranking]);
  useEffect(() => {
    let active = true;
    networkApi.locations(network.id).then(
      (list) => { if (active) setPlaces({ status: "ready", list }); },
      (error: unknown) => { if (active) setPlaces({ status: "error", code: codeOf(error) }); },
    );
    return () => { active = false; };
  }, [network.id, forecastRunId, attempt.places]);

  const locations = places.status === "ready" ? places.list.locations : [];
  const byId = new Map(locations.map((l) => [l.location_id, l]));
  const label = (id: string) => { const l = byId.get(id); return l ? `${l.name} (${id})` : id; };
  const bands = new Map(load.status === "ready" ? load.ranking.rows.map((r) => [r.location_id, r.band]) : []);
  const unplaced = locations.filter((l) => l.latitude === null || l.longitude === null);
  const mapped = locations.length > unplaced.length;
  // An empty ranking shows its message instead of a list or table (never an all-clear).
  const ranked = load.status === "ready" && load.ranking.rows.length > 0 ? load.ranking : null;
  const rows = ranked ? buildSiteRows({ locations, ranking: ranked.rows, hasForecast: true }) : [];
  const reasons = new Map(rows.map((r) => [r.locationId, r.subtitle]));
  const listView = view === "list" && ranked !== null;
  // The list's search dims the sites it leaves out on the map; the table has no search.
  const shown = listView && query.trim() ? new Set(Object.values(arrangeSites(rows, { sort: "danger", query })).flat().map((r) => r.locationId)) : null;
  const dimmedIds = shown ? new Set(locations.map((l) => l.location_id).filter((id) => !shown.has(id))) : undefined;
  const sites: MapSite[] = locations.map((l) => ({
    locationId: l.location_id, name: label(l.location_id), role: l.role, band: bands.get(l.location_id) ?? null,
    lat: l.latitude === null ? null : Number(l.latitude), lon: l.longitude === null ? null : Number(l.longitude),
    notRankedReason: ranked && !bands.has(l.location_id) ? reasons.get(l.location_id) : undefined,
  }));
  // With a map, the legend sits in the empty column beside it on desktop (W5 v1-after evidence); below lg that column
  // stacks under the map. Without one it sits above the list or table.
  const legendMode = mapped && ranked ? ranked.mode : null;
  const location = selected ? byId.get(selected) : undefined;
  // The list view opens the site panel in the list's column; Site details (or the table view) opens the per-product table.
  const panelSite = listView && selected ? rows.find((r) => r.locationId === selected) : undefined;
  const inspected = location && (details || !listView) ? location : undefined;
  // Prev/Next follow the list as shown (its sort and search), or the whole list for a site the search leaves out.
  const order = (q: string) => Object.values(arrangeSites(rows, { sort, query: q })).flat().map((r) => r.locationId).filter((id) => byId.has(id));
  const filtered = order(query);
  const sequence = selected && filtered.includes(selected) ? filtered : order("");
  const index = selected ? sequence.indexOf(selected) : -1;
  const select = (id: string, element: HTMLElement) => { opener.current = { id, element }; setSelected(id); setDetails(false); };
  // Back to the list: focus the opener if it opened this site (a row, a marker or a table name), else this site's row.
  const close = () => {
    const id = selected;
    flushSync(() => { setSelected(null); setDetails(false); });
    const row = id ? document.querySelector<HTMLElement>(`[data-site-id="${CSS.escape(id)}"]`) : null;
    (opener.current?.id === id && opener.current.element.isConnected ? opener.current.element : row)?.focus();
  };
  const closeDetails = () => {
    if (!listView) return close();
    setDetails(false);
    detailsOpener.current?.focus();
  };

  return (
    <div className={cn("grid min-w-0 gap-4", inspected && "lg:grid-cols-[minmax(0,1fr)_24rem]")}>
      <div className="grid min-w-0 content-start gap-3">
        {places.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading locations…</p>}
        {places.status === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            Location names and map unavailable ({words(places.code)}). The ranking below uses location IDs.
            <Button variant="outline" size="sm" onClick={() => { setPlaces({ status: "loading" }); setAttempt((a) => ({ ...a, places: a.places + 1 })); }}>Retry</Button>
          </div>
        )}
        {load.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading the danger ranking…</p>}
        {load.status === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            Danger ranking unavailable ({words(load.code)}).
            <Button variant="outline" size="sm" onClick={() => { setLoad({ status: "loading" }); setAttempt((a) => ({ ...a, ranking: a.ranking + 1 })); }}>Retry</Button>
          </div>
        )}
        {load.status === "ready" && !ranked && (
          <p className="text-sm">{load.ranking.mode === "RETAIL"
            // Any location with a 7-day target above zero gets a row, even at 0% (ranking.py), so an empty ranking means
            // nothing could be scored, never an all-clear (W4-03 #4, D1).
            ? "No location could be ranked: none has forecast sales above zero for the next 7 days, and no stock expiry could be projected."
            : "No location could be ranked: none has forecast demand above zero for the next 7 days."}</p>
        )}
        {ranked && (
          // At lg the toggle sits in the section's heading row (the section is its positioning box).
          <div className="flex lg:contents">
            <div className="ml-auto flex shrink-0 gap-1 lg:absolute lg:top-4 lg:right-4" role="group" aria-label="Ranking view">
              {(["list", "table"] as const).map((v) => (
                <Button key={v} variant={view === v ? "secondary" : "ghost"} size="sm" aria-pressed={view === v} onClick={() => setView(v)} className="max-md:h-11">
                  {v === "list" ? "List" : "Table"}
                </Button>
              ))}
            </div>
          </div>
        )}
        {ranked && !legendMode && <DangerLegend mode={ranked.mode} />}
        {/* List view: the site list beside the map (below lg, the list first); a chosen site's panel replaces the list in
            its column (spec §4.2), which stays mounted so its groups and scroll are kept. W5A-08 rebuilds this frame. */}
        <div className={cn("grid min-w-0 gap-4", listView && (inspected ? "xl:grid-cols-[20rem_minmax(0,1fr)]" : "lg:grid-cols-[20rem_minmax(0,1fr)]"), "items-start")}>
          {listView && (
            <div hidden={panelSite !== undefined} className="min-w-0">
              <SiteListPanel rows={rows} query={query} onQueryChange={setQuery} sort={sort} onSortChange={(s) => { setSort(s); saveSort(s); }}
                selectedId={selected} onSelect={select} canSelect={(id) => byId.has(id)} />
            </div>
          )}
          {panelSite && ranked && (
            <SitePanel network={network} forecastRunId={forecastRunId} site={panelSite} row={ranked.rows.find((r) => r.location_id === panelSite.locationId)}
              mode={ranked.mode} role={byId.get(panelSite.locationId)?.role} index={index} count={sequence.length}
              onStep={(delta) => { setSelected(sequence[index + delta]); setDetails(false); }} onBack={close}
              onDetails={(element) => { detailsOpener.current = element; setDetails(true); }} detailsOpen={details} />
          )}
          <div className="grid min-w-0 content-start gap-3">
            {mapped && (
              // Desktop: the capped map leaves room beside it for its caption and legend, top-aligned with it; with the
              // inspector open they stack under the map.
              <div className={cn("grid gap-1", !inspected && "lg:grid-cols-[auto_minmax(0,1fr)] lg:items-start lg:gap-x-4")}>
                <AtlasMap label={`Map of ${network.name}`} sites={sites} selectedId={selected} onSelect={select}
                  routes={routes.status === "ready" ? routes.routes : []} showAllRoutes={allRoutes} onShowAllRoutesChange={setAllRoutes} animateRoutes={animateRoutes}
                  dimmedIds={dimmedIds} className="border border-border lg:h-[clamp(8rem,calc(100svh-37rem),22rem)] lg:w-auto lg:max-w-full" />
                <div className="grid content-start gap-2">
                  <p className="text-xs text-muted-foreground">Placed from each location&apos;s coordinates on an equal-area projection, over bundled US state and county lines. A square marks a location that is not ranked. Pick a site to see its supply routes, labelled with road miles and travel days.</p>
                  {routes.status === "error" && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      Supply routes unavailable ({words(routes.code)}).
                      <Button variant="outline" size="sm" onClick={routes.retry}>Retry routes</Button>
                    </div>
                  )}
                  {legendMode && <DangerLegend mode={legendMode} />}
                </div>
              </div>
            )}
            {ranked && !listView && <DangerRanking ranking={ranked} label={label} onSelect={select} canSelect={(id) => byId.has(id)} role={(id) => byId.get(id)?.role} showLegend={false} />}
            {/* The list's rows say "Not on the map"; the table names them here. */}
            {!listView && unplaced.length > 0 && (
              <div className="grid gap-1 text-xs">
                <p id="unplaced-heading" className="font-medium">Not on the map (no coordinates)</p>
                <ul aria-labelledby="unplaced-heading" className="flex flex-wrap gap-x-3 gap-y-1">{unplaced.map((l) => <li key={l.location_id}>{label(l.location_id)}</li>)}</ul>
              </div>
            )}
          </div>
        </div>
      </div>
      {inspected && <LocationInspector key={inspected.location_id} network={network} forecastRunId={forecastRunId} location={inspected} onClose={closeDetails}
        drivingProductId={load.status === "ready" ? load.ranking.rows.find((r) => r.location_id === inspected.location_id)?.driving_product_id : undefined} />}
    </div>
  );
}
