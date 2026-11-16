"use client";

import { useEffect, useRef, useState } from "react";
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
import { AtlasMap, type MapSite } from "./atlas-map";
import { DANGER_BANDS, DangerBandGlyph, DangerLegend } from "./risk-legend";

type Ranking = Schema["DangerRanking"];
type Row = Schema["DangerRow"];

const BAND_LABEL = Object.fromEntries(DANGER_BANDS.map((b) => [b.band, b.label])) as Record<Row["band"], string>;
const percent = (ratio: string) => `${(Number(ratio) * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** The share the score measures, in words (V1-SPEC §6.6). */
function scoreText(row: Row, mode: Ranking["mode"]) {
  if (row.reason === "expiry") return `${percent(row.score_ratio)} of stock projected to expire unsold`;
  return `${percent(row.score_ratio)} of 7-day ${mode === "RETAIL" ? "sales" : "demand"} projected unmet`;
}
const unitsText = (row: Row) => `${formatUnits(row.driving_units, row.unit)} ${row.reason === "expiry" ? "expiring unsold" : "projected unmet"}`;
const retailReason = (row: Row) => row.reason === "expiry"
  ? "Reason: stock expiring unsold (higher than the unmet-sales share)"
  : "Reason: lost sales (higher than the expiring-stock share)";
// A Retail expiry row's first_deficit_date is the first day stock expires unsold (services/danger/ranking.py).
const firstDayText = (row: Row) => `${row.reason === "expiry" ? "first expiry" : "first deficit"} ${shortDate(row.first_deficit_date!)}`;
// W5-UI04 (V1-A08): a row built from sales history says so; demand and unknown bases say nothing.
const basisText = (row: Row) => (row.basis === "sales" ? `Basis: ${SALES_LABEL}` : null);
// W3 §10: a DC sells nothing, so any stock it doesn't send out is projected to expire unsold.
const DC_NOTE = "A DC has no sales; stock it doesn't send out counts as expiring";
type Role = Schema["LocationList"]["locations"][number]["role"];

type View = "list" | "table";

type RankingProps = {
  ranking: Ranking;
  view?: View;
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

/** Ranked locations with a band (text + shape), the driving product in its own unit, and a table view. */
export function DangerRanking({ ranking, view: initialView = "list", label = (id) => id, onSelect, canSelect = () => true, role = () => undefined, showLegend = true }: RankingProps) {
  const [view, setView] = useState<View>(initialView);
  const rows = [...ranking.rows].sort((a, b) => a.rank - b.rank);
  const retail = ranking.mode === "RETAIL";
  const why = (row: Row) => <>{retailReason(row)}{role(row.location_id) === "distribution_center" && <>. {DC_NOTE}.</>}</>;
  const name = (id: string, className: string) => onSelect && canSelect(id)
    ? <button type="button" className={cn(className, "text-left underline underline-offset-2 hover:text-primary")} onClick={(e) => onSelect(id, e.currentTarget)}>{label(id)}</button>
    : <span className={className}>{label(id)}</span>;
  return (
    <div className="grid gap-3">
      {/* The legend wraps beside the view toggle instead of pushing it onto a row of its own (first view, W4-03 #5); at lg the
          toggle sits in the section's heading row (the section is its positioning box), so ranks #1–#3 start higher. */}
      <div className="flex flex-wrap items-start justify-between gap-3 lg:contents">
        {showLegend && <div className="min-w-0 flex-1 basis-[28rem]"><DangerLegend mode={ranking.mode} /></div>}
        <div className="ml-auto flex shrink-0 gap-1 lg:absolute lg:top-4 lg:right-4" role="group" aria-label="Ranking view">
          {(["list", "table"] as const).map((v) => (
            <Button key={v} variant={view === v ? "secondary" : "ghost"} size="sm" aria-pressed={view === v} onClick={() => setView(v)} className="max-md:h-11">
              {v === "list" ? "List" : "Table"}
            </Button>
          ))}
        </div>
      </div>
      {view === "list" ? (
        <ol aria-label="Locations by danger" className="grid gap-2">
          {rows.map((row) => (
            <li key={row.location_id} aria-label={`${label(row.location_id)}, rank ${row.rank}, ${BAND_LABEL[row.band]}`}
              className={cn("grid gap-1 rounded-lg border bg-card px-3 py-2 text-sm", row.band === "high" ? "border-pp-danger/50" : "border-border")}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="tabular-nums text-muted-foreground">#{row.rank}</span>
                {name(row.location_id, "font-semibold")}
                <span className="inline-flex items-center gap-1.5"><DangerBandGlyph band={row.band} /><span>{BAND_LABEL[row.band]}</span></span>
                <span>{scoreText(row, ranking.mode)}</span>
              </div>
              <p className="text-muted-foreground">
                Driving product <span className="font-medium text-foreground">{row.driving_product_id}</span>: {unitsText(row)}
                {row.first_deficit_date && <> · {firstDayText(row)}</>}
                {basisText(row) && <span className="text-xs"> · {basisText(row)}</span>}
                {/* On the same line where it fits, so three ranks stay in the first view (W4-03 #5). */}
                {retail && <span className="text-xs"> · {why(row)}</span>}
              </p>
            </li>
          ))}
        </ol>
      ) : (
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
      )}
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
      {forecastRunId && <RankingBody key={forecastRunId} network={network} forecastRunId={forecastRunId} />}
    </section>
    </>
  );
}

function RankingBody({ network, forecastRunId }: { network: Network; forecastRunId: string }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [places, setPlaces] = useState<Places>({ status: "loading" });
  const [attempt, setAttempt] = useState({ ranking: 0, places: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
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
  const sites: MapSite[] = locations.map((l) => ({
    locationId: l.location_id, name: label(l.location_id), role: l.role, band: bands.get(l.location_id) ?? null,
    lat: l.latitude === null ? null : Number(l.latitude), lon: l.longitude === null ? null : Number(l.longitude),
  }));
  // With a map, the legend sits in the empty column beside it on desktop, so ranks #1–#3 stay in the first view for a
  // presenter's Retail network too (W5 v1-after evidence); below lg that column stacks under the map.
  const legendMode = mapped && load.status === "ready" && load.ranking.rows.length > 0 ? load.ranking.mode : null;
  const location = selected ? byId.get(selected) : undefined;
  const select = (id: string, element: HTMLElement) => { opener.current = element; setSelected(id); };
  const close = () => { setSelected(null); opener.current?.focus(); };

  return (
    <div className={cn("grid min-w-0 gap-4", location && "lg:grid-cols-[minmax(0,1fr)_24rem]")}>
      <div className="grid min-w-0 content-start gap-3">
        {places.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading locations…</p>}
        {places.status === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            Location names and map unavailable ({words(places.code)}). The ranking below uses location IDs.
            <Button variant="outline" size="sm" onClick={() => { setPlaces({ status: "loading" }); setAttempt((a) => ({ ...a, places: a.places + 1 })); }}>Retry</Button>
          </div>
        )}
        {mapped && (
          // Desktop: the capped map leaves room beside it for its caption and legend, top-aligned with it, so the ranking
          // starts higher (W4-03 #5); with the inspector open they stack under the map. W5A-08 rebuilds this frame.
          <div className={cn("grid gap-1", !location && "lg:grid-cols-[auto_minmax(0,1fr)] lg:items-start lg:gap-x-4")}>
            <AtlasMap label={`Map of ${network.name}`} sites={sites} selectedId={selected} onSelect={select} routes={[]} showAllRoutes={false} animateRoutes={false}
              className="border border-border lg:h-[clamp(8rem,calc(100svh-37rem),22rem)] lg:w-auto lg:max-w-full" />
            <div className="grid content-start gap-2">
              <p className="text-xs text-muted-foreground">Placed from each location&apos;s coordinates on an equal-area projection, over bundled US state and county lines. A square marks a location that is not ranked.</p>
              {legendMode && <DangerLegend mode={legendMode} />}
            </div>
          </div>
        )}
        {load.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading the danger ranking…</p>}
        {load.status === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            Danger ranking unavailable ({words(load.code)}).
            <Button variant="outline" size="sm" onClick={() => { setLoad({ status: "loading" }); setAttempt((a) => ({ ...a, ranking: a.ranking + 1 })); }}>Retry</Button>
          </div>
        )}
        {load.status === "ready" && (
          load.ranking.rows.length === 0
            ? <p className="text-sm">{load.ranking.mode === "RETAIL"
              // Any location with a 7-day target above zero gets a row, even at 0% (ranking.py), so an empty ranking means
              // nothing could be scored, never an all-clear (W4-03 #4, D1).
              ? "No location could be ranked: none has forecast sales above zero for the next 7 days, and no stock expiry could be projected."
              : "No location could be ranked: none has forecast demand above zero for the next 7 days."}</p>
            : <DangerRanking ranking={load.ranking} label={label} onSelect={select} canSelect={(id) => byId.has(id)} role={(id) => byId.get(id)?.role} showLegend={!legendMode} />
        )}
        {/* After the ranking, so the column beside the map holds only its caption and legend and ranks #1–#3 stay in the first view. */}
        {unplaced.length > 0 && (
          <div className="grid gap-1 text-xs">
            <p id="unplaced-heading" className="font-medium">Not on the map (no coordinates)</p>
            <ul aria-labelledby="unplaced-heading" className="flex flex-wrap gap-x-3 gap-y-1">{unplaced.map((l) => <li key={l.location_id}>{label(l.location_id)}</li>)}</ul>
          </div>
        )}
      </div>
      {location && <LocationInspector key={location.location_id} network={network} forecastRunId={forecastRunId} location={location} onClose={close}
        drivingProductId={load.status === "ready" ? load.ranking.rows.find((r) => r.location_id === location.location_id)?.driving_product_id : undefined} />}
    </div>
  );
}
