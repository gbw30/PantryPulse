"use client";

import { SALES_LABEL } from "@/components/data-explorer/trust-panel";
import type { Schema } from "@/lib/planning-api";
import { cn } from "@/lib/utils";
import { formatUnits } from "@/lib/units";
import { DANGER_BANDS, DangerBandGlyph, DangerLegend } from "./risk-legend";
import { DC_NOTE, retailReason, scoreText } from "./site-story";

type Ranking = Schema["DangerRanking"];
type Row = Schema["DangerRow"];

const BAND_LABEL = Object.fromEntries(DANGER_BANDS.map((b) => [b.band, b.label])) as Record<Row["band"], string>;
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const unitsText = (row: Row) => `${formatUnits(row.driving_units, row.unit)} ${row.reason === "expiry" ? "expiring unsold" : "projected unmet"}`;
// W5-UI04 (V1-A08): a row built from sales history says so; demand and unknown bases say nothing.
const basisText = (row: Row) => (row.basis === "sales" ? `Basis: ${SALES_LABEL}` : null);
type Role = Schema["LocationList"]["locations"][number]["role"];

type RankingProps = {
  ranking: Ranking;
  /** "Archer Road Pantry (P-12)" once the location list has loaded; the bare ID until then. */
  label?: (locationId: string) => string;
  /** Opens the site's panel; absent for a location the list doesn't know. */
  onSelect?: (locationId: string, opener: HTMLElement) => void;
  canSelect?: (locationId: string) => boolean;
  /** The location's role, once the location list has loaded (a DC's row explains its expiry). */
  role?: (locationId: string) => Role | undefined;
  /** False when the screen shows the legend itself. */
  showLegend?: boolean;
};

/** The ranking's table view (the Overview's "Table"): band (text + shape), score, the driving product in its own unit and
 *  the first day. The list view is `SiteListPanel` (W5A-05); the screen is `OverviewScreen` (W5A-08). */
export function DangerRanking({ ranking, label = (id) => id, onSelect, canSelect = () => true, role = () => undefined, showLegend = true }: RankingProps) {
  const rows = [...ranking.rows].sort((a, b) => a.rank - b.rank);
  const retail = ranking.mode === "RETAIL";
  const why = (row: Row) => <>{retailReason(row)}{role(row.location_id) === "distribution_center" && <>. {DC_NOTE}.</>}</>;
  // data-site-id: Back from a site's panel returns focus to its name here.
  const name = (id: string, className: string) => onSelect && canSelect(id)
    ? <button type="button" data-site-id={id} className={cn(className, "text-left underline underline-offset-2 hover:text-primary")} onClick={(e) => onSelect(id, e.currentTarget)}>{label(id)}</button>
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
