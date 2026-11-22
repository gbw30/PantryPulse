"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { Button, buttonVariants } from "@/components/ui/button";
import { SALES_LABEL } from "@/components/data-explorer/trust-panel";
import { lastComparison } from "@/lib/last-comparison";
import { networkApi, type Network } from "@/lib/network-api";
import { ApiError, type Schema } from "@/lib/planning-api";
import { pluralize } from "@/lib/units";
import { cn } from "@/lib/utils";
import { useEscapeToClose } from "./location-inspector";
import { DANGER_BANDS } from "./risk-legend";
import { SiteBandGlyph } from "./site-list-panel";
import type { SiteRow } from "./site-rows";
import { DC_NOTE, drivingSeries, otherAtRisk, retailReason, scoreText, siteStory } from "./site-story";

type Row = Schema["DangerRow"];
type Projection = Schema["LocationProjection"];
type Series = NonNullable<ReturnType<typeof drivingSeries>>;
type Load = { id: string; status: "error"; code: string } | { id: string; status: "ready"; projection: Projection };

const BAND_LABEL = Object.fromEntries(DANGER_BANDS.map((b) => [b.band, b.label])) as Record<Row["band"], string>;
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shown = (value: number | null) => (value === null ? "no data" : value.toLocaleString("en-US"));

type Props = {
  network: Network;
  /** Null before the network's first forecast run: every site is then not ranked, and Site details has nothing to show. */
  forecastRunId: string | null;
  site: SiteRow;
  /** The ranking's row for this site; absent for a site that is not ranked. */
  row: Row | undefined;
  mode: Schema["DangerRanking"]["mode"];
  role: Schema["LocationSummary"]["role"] | undefined;
  /** The projection's day count (the overview's horizon); null while unknown. */
  days: number | null;
  /** This site's place in the list's current order (0-based). */
  index: number;
  count: number;
  onStep(delta: -1 | 1): void;
  onBack(): void;
  /** Opens the per-product table (Site details); `opener` takes focus back when it closes. */
  onDetails(opener: HTMLElement): void;
  /** While Site details is open, its own Escape closes it first. */
  detailsOpen: boolean;
};

/**
 * The site panel (spec §4.2, §4.3, §4.12): it replaces the list in the same column. The band as shape and text, one
 * sentence on the driving product, its 7-day projection as a chart with a table alternative, the other products at
 * risk in their own units, the way to the suggested transfers, Site details, and Prev/Next in the list's order.
 */
export function SitePanel({ network, forecastRunId, site, row, mode, role, days, index, count, onStep, onBack, onDetails, detailsOpen }: Props) {
  const [asTable, setAsTable] = useState(false);
  const [load, setLoad] = useState<Load | null>(null);
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEscapeToClose(onBack, !detailsOpen);
  const ranked = row !== undefined;
  useEffect(() => {
    if (!ranked || !forecastRunId) return;
    let active = true; // Prev/Next can outrun a request: a late answer for another site is dropped.
    networkApi.projection(network.id, forecastRunId, site.locationId).then(
      (projection) => { if (active) setLoad({ id: site.locationId, status: "ready", projection }); },
      (error: unknown) => { if (active) setLoad({ id: site.locationId, status: "error", code: error instanceof ApiError ? error.code : "REQUEST_FAILED" }); },
    );
    return () => { active = false; };
  }, [network.id, forecastRunId, site.locationId, ranked, attempt]);

  const current = load?.id === site.locationId ? load : null; // null: loading
  const projection = current?.status === "ready" ? current.projection : null;
  const series = row && projection ? drivingSeries(row, projection) : null;
  const others = row && projection ? otherAtRisk(row, projection) : [];
  const more = row && projection ? projection.products.filter((p) => p.product_id !== row.driving_product_id).length - others.length : 0;
  const remembered = lastComparison(network.id);
  const retail = mode === "RETAIL";

  return (
    <section aria-label={`Site panel · ${site.name}`} className="pp-panel-in grid min-w-0 content-start gap-3">
      <Button variant="ghost" size="sm" className="-ml-2 w-fit" onClick={onBack}><ArrowLeft aria-hidden="true" />Back to list</Button>
      <div className="grid gap-1">
        <h3 ref={heading} tabIndex={-1} className="font-serif text-[22px] leading-tight font-medium outline-none">{site.name}</h3>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          <span className="inline-flex items-center gap-1.5 font-medium"><SiteBandGlyph band={site.band} />{row ? BAND_LABEL[row.band] : "Not ranked"}</span>
          {row && <span className="text-muted-foreground">{scoreText(row, mode)}</span>}
          {!site.onMap && <span className="text-xs text-muted-foreground">Not on the map</span>}
        </p>
      </div>

      {!row ? <p className="font-serif text-base">{site.subtitle}</p> : (
        <>
          <p className="font-serif text-base leading-snug">{siteStory(row, site.name, days)}</p>
          {(retail || row.basis === "sales" || series?.basis === "sales") && (
            <div className="grid gap-0.5 text-xs text-muted-foreground">
              {retail && <p>{retailReason(row)}{role === "distribution_center" && <>. {DC_NOTE}.</>}</p>}
              {(row.basis === "sales" || series?.basis === "sales") && <p>Basis: {SALES_LABEL}</p>}
            </div>
          )}
          {!current && <p role="status" className="text-sm text-muted-foreground">Loading the projection…</p>}
          {current?.status === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
              Projection unavailable ({current.code.replaceAll("_", " ").toLowerCase()}).
              <Button variant="outline" size="sm" onClick={() => { setLoad(null); setAttempt((n) => n + 1); }}>Retry</Button>
            </div>
          )}
          {projection && !series && <p className="text-sm text-muted-foreground">No daily projection for {row.driving_product_id} in this run.</p>}
          {series && (
            <>
              <DayChart series={series} product={row.driving_product_id} asTable={asTable} />
              <Button variant="link" size="sm" className="h-auto w-fit p-0 text-xs" onClick={() => setAsTable((t) => !t)}>{asTable ? "Show as chart" : "Show as table"}</Button>
            </>
          )}
        </>
      )}

      <Link href={remembered ? `/decisions?${new URLSearchParams({ comparison_id: remembered.comparisonId, method: remembered.method })}` : "/scenarios"}
        className={cn(buttonVariants({ size: "sm" }), "w-fit")}>
        {remembered ? "See what to do" : "Plan transfers in Scenario Lab"}<ArrowRight aria-hidden="true" />
      </Link>

      {others.length > 0 && (
        <ul aria-label="Other products at risk" className="grid text-sm">
          {others.map((o) => (
            <li key={o.productCode} className="flex justify-between gap-3 border-t border-border py-1.5"><span className="font-medium">{o.productCode}</span><span className="tabular-nums">{o.line}</span></li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {more > 0 && <Button variant="link" size="sm" className="h-auto p-0" onClick={(e) => onDetails(e.currentTarget)}>{more} more product{more === 1 ? "" : "s"}</Button>}
        {forecastRunId && <Button variant="link" size="sm" className="h-auto p-0" onClick={(e) => onDetails(e.currentTarget)}>Site details</Button>}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        {/* At an end the step stays focusable (aria-disabled, a no-op): disabling the focused button would drop focus to the page. */}
        <Button variant="ghost" size="sm" aria-label="Previous site" aria-disabled={index === 0 || undefined} className="aria-disabled:opacity-50"
          onClick={() => { if (index > 0) onStep(-1); }}><ChevronLeft aria-hidden="true" />Prev</Button>
        <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">{index + 1} of {count}</span>
        <Button variant="ghost" size="sm" aria-label="Next site" aria-disabled={index === count - 1 || undefined} className="aria-disabled:opacity-50"
          onClick={() => { if (index < count - 1) onStep(1); }}>Next<ChevronRight aria-hidden="true" /></Button>
      </div>
    </section>
  );
}

/** The driving product's 7 days: bars of projected unmet (or expiring unsold) in its unit. A null day draws no bar and
 *  is labelled "no data", never 0. No quantiles: the projection carries none (spec §6). */
function DayChart({ series, product, asTable }: { series: Series; product: string; asTable: boolean }) {
  const caption = `${product} · ${pluralize(series.unit)} ${series.kind === "short" ? "short" : "expiring unsold"} per day, next ${series.dates.length} days (projection)`;
  // The axis names the month once (the first day, and any 1st), then day numbers: full dates run together at 390 px.
  // The table and the chart's text alternative keep every full date.
  const data = series.dates.map((date, i) => ({ date, day: shortDate(date), tick: i === 0 || date.endsWith("-01") ? shortDate(date) : String(Number(date.slice(8))), value: series.values[i] ?? null }));
  return (
    <figure className="grid gap-1">
      <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>
      {asTable ? (
        <table className="w-full border-collapse text-left text-xs tabular-nums">
          <thead className="text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Day</th><th scope="col" className="py-1 font-medium">{pluralize(series.unit)}</th></tr></thead>
          <tbody>
            {data.map((d) => <tr key={d.date} className="border-t border-border"><th scope="row" className="py-1 pr-3 font-medium">{d.day}</th><td className="py-1">{shown(d.value)}</td></tr>)}
          </tbody>
        </table>
      ) : (
        <div role="img" aria-label={`${caption}: ${data.map((d) => `${d.day}: ${shown(d.value)}`).join(", ")}`} className="h-36">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 300, height: 144 }}>
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} accessibilityLayer={false}>
              <XAxis dataKey="day" interval={0} height={30} tickLine={false} axisLine={{ stroke: "var(--border)" }}
                tick={({ x, y, payload }: { x: number | string; y: number | string; payload: { value: string } }) => {
                  const d = data.find((e) => e.day === payload.value);
                  return (
                  <g transform={`translate(${x},${y})`}>
                    <text data-day-label dy={10} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">{d?.tick ?? payload.value}</text>
                    {d?.value === null && <text data-day-label dy={22} textAnchor="middle" fontSize={9} fill="var(--muted-foreground)">no data</text>}
                  </g>
                  );
                }} />
              <YAxis width={32} tickLine={false} axisLine={false} allowDecimals={false} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
              <Bar dataKey="value" isAnimationActive={false}
                shape={(props: unknown) => {
                  const { x, y, width, height, payload } = props as { x: number; y: number; width: number; height: number; payload: (typeof data)[number] };
                  return payload.value === null ? <g /> : <rect data-day={payload.date} x={x} y={y} width={width} height={height} rx={2} fill="var(--pp-danger)" />;
                }} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}
