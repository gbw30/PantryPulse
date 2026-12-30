import type { Schema } from "@/lib/planning-api";
import { formatUnits } from "@/lib/units";
import type { Band } from "./cluster";
import { dayCount } from "./site-story";

type DangerRow = Schema["DangerRow"];
type Location = Schema["LocationSummary"];

export type SiteGroup = "attention" | "watch" | "ok" | "not_ranked";
export type SiteSort = "danger" | "soonest" | "name";
export type SiteRow = { locationId: string; name: string; group: SiteGroup; band: Band; rank: number | null; subtitle: string; productCode: string | null; firstDate: string | null; onMap: boolean };

const GROUP: Record<DangerRow["band"], SiteGroup> = { high: "attention", medium: "watch", low: "ok" };
const NO_FORECAST = "No forecast yet";
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "ICECRM · 18 each short over the next 7 days, from Nov 15": the driving product, its total over the projection's `days` in its
 *  own unit, and the first day. `days` is the projection's day count; null while unknown, which says "in total". */
export function rowSubtitle(row: DangerRow, days: number | null): string {
  // A null first day means nothing runs short in the ranking's horizon; never shown as 0 (Review Focus 3).
  if (!row.first_deficit_date) return `${row.driving_product_id} · no shortfall ${days ? `in the next ${dayCount(days)}` : "in this projection"}`;
  const what = row.reason === "expiry" ? "expiring" : "short";
  return `${row.driving_product_id} · ${formatUnits(row.driving_units, row.unit)} ${what} ${days ? `over the next ${dayCount(days)}` : "in total"}, from ${shortDate(row.first_deficit_date)}`;
}

/** The list's horizon line: "Next 7 days" from the projection's day count, or no number while it loads. */
export const horizonText = (days: number | null) => (days ? `Next ${dayCount(days)}` : "This projection");

/** Why the ranking gave a location no row (spec §4.12): unknown is never zero. */
export function notRankedReason(loc: Location, hasForecast: boolean): "Hub: no demand of its own" | "No forecast yet" | "Not scored" {
  if (loc.role === "hub") return "Hub: no demand of its own";
  return hasForecast ? "Not scored" : NO_FORECAST;
}

/** One row per location: ranked rows in their band's group, the rest in not_ranked with the reason. A ranked row whose
 *  location isn't listed (the location list failed) keeps its ID as its name and is off the map. */
export function buildSiteRows({ locations, ranking, hasForecast, days = null }: { locations: Location[]; ranking: DangerRow[] | null; hasForecast: boolean; days?: number | null }): SiteRow[] {
  const byId = new Map(locations.map((l) => [l.location_id, l]));
  const onMap = (l: Location | undefined) => !!l && l.latitude !== null && l.longitude !== null;
  const ranked = new Set<string>();
  const rows: SiteRow[] = [...(ranking ?? [])].sort((a, b) => a.rank - b.rank).map((r) => {
    ranked.add(r.location_id);
    const l = byId.get(r.location_id);
    return {
      locationId: r.location_id, name: l?.name ?? r.location_id, group: GROUP[r.band], band: r.band, rank: r.rank,
      subtitle: rowSubtitle(r, days), productCode: r.driving_product_id, firstDate: r.first_deficit_date, onMap: onMap(l),
    };
  });
  for (const l of locations) {
    if (ranked.has(l.location_id)) continue;
    rows.push({ locationId: l.location_id, name: l.name, group: "not_ranked", band: null, rank: null, subtitle: notRankedReason(l, hasForecast), productCode: null, firstDate: null, onMap: onMap(l) });
  }
  return rows;
}

const ORDER: Record<SiteSort, (a: SiteRow, b: SiteRow) => number> = {
  // Not-ranked rows have no rank; the stable sort keeps them in the location list's order.
  danger: (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity),
  soonest: (a, b) => (a.firstDate ?? "￿").localeCompare(b.firstDate ?? "￿") || (a.rank ?? Infinity) - (b.rank ?? Infinity),
  name: (a, b) => a.name.localeCompare(b.name, "en-US", { sensitivity: "base" }),
};

/** The rows each group shows: matching the query (site name or product code, any case), in the chosen order. */
export function arrangeSites(rows: SiteRow[], { sort, query }: { sort: SiteSort; query: string }): Record<SiteGroup, SiteRow[]> {
  const q = query.trim().toLowerCase();
  const match = (r: SiteRow) => !q || r.name.toLowerCase().includes(q) || (r.productCode?.toLowerCase().includes(q) ?? false);
  const groups: Record<SiteGroup, SiteRow[]> = { attention: [], watch: [], ok: [], not_ranked: [] };
  for (const r of rows) if (match(r)) groups[r.group].push(r);
  for (const list of Object.values(groups)) list.sort(ORDER[sort]);
  return groups;
}

const sites = (n: number) => `${n} ${n === 1 ? "site" : "sites"}`;

/** "3 sites need attention", plus "2 sites have no forecast" only when a non-hub site lacks a forecast (spec §4.12). */
export function summaryLine(rows: SiteRow[]): { headline: string; note: string | null } {
  const attention = rows.filter((r) => r.group === "attention").length;
  const missing = rows.filter((r) => r.group === "not_ranked" && r.subtitle === NO_FORECAST).length;
  return {
    headline: attention === 0 ? "No sites need attention" : `${sites(attention)} ${attention === 1 ? "needs" : "need"} attention`,
    note: missing === 0 ? null : `${sites(missing)} ${missing === 1 ? "has" : "have"} no forecast`,
  };
}
