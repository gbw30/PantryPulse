"use client";

import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { currentRunId, ForecastRunsNote, RunForecast, useForecastRun } from "@/components/forecast/forecast-run";
import { PageActions } from "@/components/shell/app-top-nav";
import { InboundNote } from "@/components/shell/network-switcher";
import { usePresenterOptional } from "@/components/shell/presenter-session";
import { useIsMobile } from "@/hooks/use-mobile";
import { networkApi, type Network } from "@/lib/network-api";
import { ApiError } from "@/lib/planning-api";
import { cn } from "@/lib/utils";
import { AtlasMap, type MapSite } from "./atlas-map";
import { useRoutesAnimated } from "./atlas-motion";
import { DangerRanking } from "./danger-ranking";
import { LocationInspector } from "./location-inspector";
import { DangerLegend } from "./risk-legend";
import { SiteListPanel, readSort, saveSort } from "./site-list-panel";
import { SitePanel } from "./site-panel";
import { arrangeSites, buildSiteRows, horizonText, summaryLine, type SiteSort } from "./site-rows";
import { dayCount } from "./site-story";

type View = "list" | "table";
type Read<T> = { status: "loading" } | { status: "error"; code: string } | { status: "ready"; value: T };

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : "REQUEST_FAILED");
const words = (code: string) => code.replaceAll("_", " ").toLowerCase();
const runDate = (instant: string) =>
  new Date(instant).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * One API read per `key` (null: nothing to read). A late answer for an older key or attempt is dropped, and `retry`
 * shows loading until the new answer arrives.
 */
function useRead<T>(key: string | null, read: () => Promise<T>): Read<T> & { retry(): void } {
  const [answer, setAnswer] = useState<{ key: string; attempt: number; read: Read<T> } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reader = useRef(read);
  useEffect(() => { reader.current = read; });
  useEffect(() => {
    if (key === null) return;
    let active = true;
    reader.current().then(
      (value) => { if (active) setAnswer({ key, attempt, read: { status: "ready", value } }); },
      (error: unknown) => { if (active) setAnswer({ key, attempt, read: { status: "error", code: codeOf(error) } }); },
    );
    return () => { active = false; };
  }, [key, attempt]);
  const current: Read<T> = answer && answer.key === key && answer.attempt === attempt ? answer.read : { status: "loading" };
  return { ...current, retry: () => setAttempt((a) => a + 1) };
}

/**
 * The Overview for a chosen network (spec §4.1, §4.6, §4.14; W5A-08): the site list (or a site's panel) beside a map
 * that fills the rest of the screen, or the full ranking table in their place. The context bar names the forecast run
 * and holds the presenter's Run forecast. With no run yet, the list area says so with Run forecast, and the map still
 * places every site as not ranked; a failed read shows its error with Retry.
 */
export function OverviewScreen({ network }: { network: Network }) {
  const headingId = useId();
  const { runs, reload } = useForecastRun(network);
  const forecastRunId = currentRunId(runs);
  const current = runs.status === "ready" ? runs.current : null;
  const presenter = usePresenterOptional()?.state === "presenter";
  const isMobile = useIsMobile();
  // Run forecast is one control whose status must survive the run it starts: below 768 px (no room in the bar), or when
  // the network had no forecast as the page opened, it stays in the list column; otherwise it sits in the context bar.
  const [startedEmpty, setStartedEmpty] = useState<boolean | null>(null);
  if (startedEmpty === null && runs.status === "ready") setStartedEmpty(current === null);
  const empty = runs.status === "ready" && !current;
  const inline = isMobile || empty || startedEmpty === true;

  const version = network.dataset_version_id ?? "";
  const places = useRead(`${network.id}:${version}`, () => networkApi.locations(network.id));
  const routes = useRead(`${network.id}:${version}`, () => networkApi.routes(network.id));
  const load = useRead(forecastRunId, () => networkApi.danger(network.id, forecastRunId!));
  const animateRoutes = useRoutesAnimated();

  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>("list");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SiteSort>(readSort); // only ever rendered on the client, after the forecast runs load
  const [details, setDetails] = useState(false);
  const [allRoutes, setAllRoutes] = useState(false);
  // A new forecast run starts with nothing selected.
  const [shownRun, setShownRun] = useState(forecastRunId);
  if (shownRun !== forecastRunId) {
    setShownRun(forecastRunId);
    setSelected(null);
    setDetails(false);
  }
  // The row, marker or table name that opened the site, and the button that opened Site details: each takes focus back.
  const opener = useRef<{ id: string; element: HTMLElement; fromTable: boolean } | null>(null);
  const detailsOpener = useRef<HTMLElement | null>(null);

  const locations = places.status === "ready" ? places.value.locations : [];
  const byId = new Map(locations.map((l) => [l.location_id, l]));
  const label = (id: string) => { const l = byId.get(id); return l ? `${l.name} (${id})` : id; };
  const ranking = forecastRunId && load.status === "ready" ? load.value : null;
  // An empty ranking shows its message instead of a list or table (never an all-clear).
  const ranked = ranking && ranking.rows.length > 0 ? ranking : null;
  const horizon = useHorizon(network, forecastRunId, ranked ? [...ranked.rows].sort((a, b) => a.rank - b.rank)[0].location_id : null);
  const rows = ranked ? buildSiteRows({ locations, ranking: ranked.rows, hasForecast: true, days: horizon }) : [];
  const unranked = runs.status === "ready" && !current ? buildSiteRows({ locations, ranking: null, hasForecast: false }) : [];
  // The list's rows: the ranking's, or with no forecast run every site as not ranked, with its reason (spec §4.12).
  const siteRows = ranked ? rows : unranked;
  const reasons = new Map([...rows, ...unranked].map((r) => [r.locationId, r.subtitle]));
  const bands = new Map(ranked ? ranked.rows.map((r) => [r.location_id, r.band]) : []);
  const unplaced = locations.filter((l) => l.latitude === null || l.longitude === null);
  const mapped = locations.length > unplaced.length;
  const listView = view === "list" || !ranked;
  // The list's search dims the sites it leaves out on the map.
  const shown = siteRows.length > 0 && listView && query.trim() ? new Set(Object.values(arrangeSites(siteRows, { sort: "danger", query })).flat().map((r) => r.locationId)) : null;
  const dimmedIds = shown ? new Set(locations.map((l) => l.location_id).filter((id) => !shown.has(id))) : undefined;
  const sites: MapSite[] = locations.map((l) => ({
    locationId: l.location_id, name: label(l.location_id), role: l.role, band: bands.get(l.location_id) ?? null,
    lat: l.latitude === null ? null : Number(l.latitude), lon: l.longitude === null ? null : Number(l.longitude),
    notRankedReason: bands.has(l.location_id) ? undefined : reasons.get(l.location_id),
  }));
  const location = selected ? byId.get(selected) : undefined;
  const panelSite = listView && selected ? siteRows.find((r) => r.locationId === selected) : undefined;
  const inspected = location && details ? location : undefined;
  // Prev/Next follow the list as shown (its sort and search), or the whole list for a site the search leaves out.
  const order = (q: string) => Object.values(arrangeSites(siteRows, { sort, query: q })).flat().map((r) => r.locationId).filter((id) => byId.has(id));
  const filtered = order(query);
  const sequence = selected && filtered.includes(selected) ? filtered : order("");
  const index = selected ? sequence.indexOf(selected) : -1;

  const select = (id: string, element: HTMLElement, fromTable = false) => {
    opener.current = { id, element, fromTable };
    setSelected(id);
    setDetails(false);
    if (fromTable) setView("list"); // the panel sits in the list's column, beside the map
  };
  // Back: to the table or list it came from, focusing its opener if still there, else this site's row or table name.
  const close = () => {
    const id = selected;
    const toTable = opener.current?.id === id && opener.current.fromTable;
    flushSync(() => { setSelected(null); setDetails(false); if (toTable) setView("table"); });
    const row = id ? document.querySelector<HTMLElement>(`[data-site-id="${CSS.escape(id)}"]`) : null;
    (opener.current?.id === id && opener.current.element.isConnected ? opener.current.element : row)?.focus();
  };
  const closeDetails = () => {
    if (!listView) return close();
    setDetails(false);
    detailsOpener.current?.focus();
  };
  // One switch in the list column's header row, over the list, a site's panel or the table: it never remounts, so it
  // keeps focus when the view changes.
  const viewSwitch = (
    <div role="group" aria-label="Ranking view" className="ml-auto flex shrink-0 gap-1">
      {(["list", "table"] as const).map((v) => (
        <Button key={v} variant={view === v ? "secondary" : "ghost"} size="sm" aria-pressed={view === v} onClick={() => setView(v)} className="max-md:h-11">
          {v === "list" ? "List" : "Table"}
        </Button>
      ))}
    </div>
  );

  const forecastLine = current ? `Forecast run ${runDate(current.recorded_at)}${horizon ? ` · next ${dayCount(horizon)}` : ""}` : null;
  const control = presenter && runs.status === "ready" && (
    <div role="group" aria-label="Presenter controls"><RunForecast network={network} latest={runs.latest} onDone={reload} /></div>
  );

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-1 flex-col lg:min-h-0 lg:basis-0">
      <h1 id={headingId} className="sr-only font-serif font-medium">Overview · {network.name}</h1>
      {!isMobile && (forecastLine || (control && !inline)) && (
        <PageActions>
          {forecastLine && <span className="text-sm whitespace-nowrap text-foreground tabular-nums">{forecastLine}</span>}
          {!inline && control}
        </PageActions>
      )}
      <div className={cn("grid min-w-0 flex-1 content-start gap-4 px-4 py-3 md:px-6 lg:min-h-0 lg:content-stretch lg:py-4",
        listView ? (inspected ? "lg:grid-cols-[23rem_minmax(0,1fr)_24rem]" : "lg:grid-cols-[23rem_minmax(0,1fr)]")
          : inspected ? "lg:grid-cols-[minmax(0,1fr)_24rem]" : "lg:grid-cols-1")}>
        <div className="grid min-w-0 content-start gap-3 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:px-1 lg:pb-2">
          {inline && runs.status === "ready" && (
            // The heading slot stays put, so Run forecast keeps its status when the first run turns the list on.
            <section aria-labelledby={`${headingId}-forecast`} className={cn("grid justify-items-start gap-2", empty && "rounded-lg bg-pp-tint p-4")}>
              <h2 id={`${headingId}-forecast`} className={cn("font-serif text-[22px] leading-tight font-medium", !empty && "sr-only")}>{empty ? "No forecast yet" : "Forecast"}</h2>
              {empty && <p className="text-sm text-muted-foreground">Run a forecast for this network to rank its locations by danger.</p>}
              {forecastLine && isMobile && <p className="text-sm tabular-nums">{forecastLine}</p>}
              {control}
            </section>
          )}
          <InboundNote provided={network.inbound_file_provided} />
          {runs.status !== "ready" && <ForecastRunsNote runs={runs} onRetry={reload} />}
          {places.status === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
              Location names and map unavailable ({words(places.code)}). The ranking uses location IDs.
              <Button variant="outline" size="sm" onClick={places.retry}>Retry</Button>
            </div>
          )}
          {forecastRunId && load.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading the danger ranking…</p>}
          {forecastRunId && load.status === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
              Danger ranking unavailable ({words(load.code)}).
              <Button variant="outline" size="sm" onClick={load.retry}>Retry</Button>
            </div>
          )}
          {ranking && !ranked && (
            <p className="text-sm">{ranking.mode === "RETAIL"
              // Any location with a 7-day target above zero gets a row, even at 0% (ranking.py), so an empty ranking means
              // nothing could be scored, never an all-clear (W4-03 #4, D1).
              ? "No location could be ranked: none has forecast sales above zero for the next 7 days, and no stock expiry could be projected."
              : "No location could be ranked: none has forecast demand above zero for the next 7 days."}</p>
          )}
          {ranked && (
            <div className="flex flex-wrap items-start justify-between gap-2">
              {!listView && (
                <div className="grid gap-1">
                  <p className="font-serif text-[22px] leading-tight font-medium">{summaryLine(rows).headline}</p>
                  <p className="text-[13px] text-muted-foreground">{horizonText(horizon)}</p>
                </div>
              )}
              {viewSwitch}
            </div>
          )}
          {siteRows.length > 0 && listView && (
            // The list stays mounted under a chosen site's panel (spec §4.2), so its groups and scroll are kept; a new run
            // starts it afresh (the first run's ranked groups don't inherit the open Not ranked group).
            <div hidden={panelSite !== undefined} className="min-w-0">
              <SiteListPanel key={forecastRunId ?? "no-run"} rows={siteRows} query={query} onQueryChange={setQuery} sort={sort} onSortChange={(s) => { setSort(s); saveSort(s); }}
                selectedId={selected} onSelect={select} canSelect={(id) => byId.has(id)} days={horizon} />
            </div>
          )}
          {panelSite && (
            <SitePanel network={network} forecastRunId={forecastRunId} site={panelSite} row={ranked?.rows.find((r) => r.location_id === panelSite.locationId)}
              mode={ranked?.mode ?? network.mode} role={byId.get(panelSite.locationId)?.role} days={horizon} index={index} count={sequence.length}
              onStep={(delta) => { setSelected(sequence[index + delta]); setDetails(false); }} onBack={close}
              onDetails={(element) => { detailsOpener.current = element; setDetails(true); }} detailsOpen={details} />
          )}
          {ranked && !listView && (
            <>
              <DangerLegend mode={ranked.mode} />
              <DangerRanking ranking={ranked} label={label} onSelect={(id, element) => select(id, element, true)} canSelect={(id) => byId.has(id)}
                role={(id) => byId.get(id)?.role} showLegend={false} />
              {/* The list's rows say "Not on the map"; the table names them here. */}
              {unplaced.length > 0 && (
                <div className="grid gap-1 text-xs">
                  <p id={`${headingId}-unplaced`} className="font-medium">Not on the map (no coordinates)</p>
                  <ul aria-labelledby={`${headingId}-unplaced`} className="flex flex-wrap gap-x-3 gap-y-1">{unplaced.map((l) => <li key={l.location_id}>{label(l.location_id)}</li>)}</ul>
                </div>
              )}
            </>
          )}
        </div>
        {listView && (
          <div className="flex min-w-0 flex-col gap-2 lg:min-h-0">
            {places.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading locations…</p>}
            {mapped && (
              <>
                <AtlasMap label={`Map of ${network.name}`} sites={sites} selectedId={selected} onSelect={select}
                  routes={routes.status === "ready" ? routes.value.routes : []} showAllRoutes={allRoutes} onShowAllRoutesChange={setAllRoutes} animateRoutes={animateRoutes}
                  dimmedIds={dimmedIds} className="aspect-auto h-80 border border-border lg:h-auto lg:min-h-48 lg:flex-1" />
                <div className="grid shrink-0 gap-1.5">
                  <p className="text-xs text-muted-foreground">Placed from each location&apos;s coordinates on an equal-area projection, over bundled US state and county lines. A square marks a location that is not ranked. Pick a site to see its supply routes, with miles (≈ for a straight-line estimate) and travel days where they fit; Site details lists them all.</p>
                  {routes.status === "error" && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      Supply routes unavailable ({words(routes.code)}).
                      <Button variant="outline" size="sm" onClick={routes.retry}>Retry routes</Button>
                    </div>
                  )}
                  {ranked && <DangerLegend mode={ranked.mode} />}
                </div>
              </>
            )}
          </div>
        )}
        {inspected && (
          <div className="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain">
            <LocationInspector key={inspected.location_id} network={network} forecastRunId={forecastRunId} location={inspected} onClose={closeDetails}
              drivingProductId={ranked?.rows.find((r) => r.location_id === inspected.location_id)?.driving_product_id} label={label}
              routes={routes.status === "ready" ? routes.value.routes.filter((r) => !r.disabled && (r.from_location_id === inspected.location_id || r.to_location_id === inspected.location_id))
                : routes.status === "error" ? null : undefined} />
          </div>
        )}
      </div>
    </section>
  );
}

/** The run's horizon in days: the projection's day count (runs carry no forecast date, spec §4.14), read for one site. */
function useHorizon(network: Network, forecastRunId: string | null, locationId: string | null) {
  const read = useRead(forecastRunId && locationId ? `${forecastRunId}:${locationId}` : null,
    () => networkApi.projection(network.id, forecastRunId!, locationId!));
  return read.status === "ready" ? read.value.products[0]?.dates.length ?? null : null;
}
