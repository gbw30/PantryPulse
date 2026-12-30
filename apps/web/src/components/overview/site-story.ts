import type { Schema } from "@/lib/planning-api";
import { formatUnits } from "@/lib/units";

type DangerRow = Schema["DangerRow"];
type Projection = Schema["LocationProjection"];

const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const percent = (ratio: string) => `${(Number(ratio) * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

/** The share the score measures, in words (V1-SPEC §6.6). */
export function scoreText(row: DangerRow, mode: Schema["DangerRanking"]["mode"]) {
  if (row.reason === "expiry") return `${percent(row.score_ratio)} of stock projected to expire unsold`;
  return `${percent(row.score_ratio)} of 7-day ${mode === "RETAIL" ? "sales" : "demand"} projected unmet`;
}
export const retailReason = (row: DangerRow) => row.reason === "expiry"
  ? "Reason: stock expiring unsold (higher than the unmet-sales share)"
  : "Reason: lost sales (higher than the expiring-stock share)";
// W3 §10: a DC sells nothing, so any stock it doesn't send out is projected to expire unsold.
export const DC_NOTE = "A DC has no sales; stock it doesn't send out counts as expiring";

/** The panel's one sentence (spec §4.3): the driving product, its total over the projection's `days` in its own unit,
 *  the problem and the first day. `days` is the projection's day count; null while unknown, which says "in total". */
export function siteStory(row: DangerRow, siteName: string, days: number | null): string {
  const product = row.driving_product_id;
  // A null first day means nothing goes wrong in the ranking's horizon; never shown as 0 (Review Focus 3).
  if (!row.first_deficit_date) {
    const within = days ? `in the next ${dayCount(days)}` : "in this projection";
    return row.reason === "expiry" ? `No ${product} is projected to expire unsold ${within}.` : `${siteName} has no ${product} shortfall ${within}.`;
  }
  const units = formatUnits(row.driving_units, row.unit);
  const over = `${days ? `over the next ${dayCount(days)}` : "in total"}, starting ${shortDate(row.first_deficit_date)}`;
  return row.reason === "expiry" ? `${units} of ${product} will expire unsold ${over}.` : `${siteName} will be ${units} short of ${product} ${over}.`;
}

/** The driving product's days for the panel's chart: unmet for an unmet row, expiring unsold for an expiry row. Null
 *  days stay null (unknown, never 0). Null when the product, or its expiring series, isn't in the projection. */
export function drivingSeries(row: DangerRow, projection: Projection): { dates: string[]; values: (number | null)[]; unit: string; kind: "short" | "expiring"; basis: "demand" | "sales" | null } | null {
  const product = projection.products.find((p) => p.product_id === row.driving_product_id);
  const values = row.reason === "expiry" ? product?.expiring_unsold : product?.unmet;
  if (!product || !values) return null;
  return { dates: product.dates, values, unit: product.unit, kind: row.reason === "expiry" ? "expiring" : "short", basis: product.basis ?? null };
}

// The known days only: a null day is unknown, never 0, so it is counted apart and named, not added.
const knownTotal = (values: (number | null)[] | null) => (values ?? []).reduce<number>((sum, v) => (v === null ? sum : sum + v), 0);
/** "1 day", "7 days". */
export const dayCount = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** The site's other products with a projected shortfall or expiry, or with days of no data: one line each, in that
 *  product's own unit. Days are added within one product only; nothing is added across products. A product with null
 *  days says how many ("48 each short (1 day no data)"), and one with no known day says "no data" (never "N more").
 *  A DC sells nothing, so its all-null unmet days don't apply; they are not missing data (W5A-12). */
export function otherAtRisk(row: DangerRow, projection: Projection, role?: Schema["LocationSummary"]["role"]): { productCode: string; line: string }[] {
  return projection.products.filter((p) => p.product_id !== row.driving_product_id).flatMap((p) => {
    const noSales = role === "distribution_center" && p.unmet.every((v) => v === null);
    const series = [[noSales ? null : p.unmet, "short"], [p.expiring_unsold, "expiring unsold"]] as const; // a null series doesn't apply
    const missing = p.dates.filter((_, i) => series.some(([values]) => values?.[i] === null)).length;
    const parts = series.flatMap(([values, what]) => (knownTotal(values) > 0 ? [`${formatUnits(knownTotal(values), p.unit)} ${what}`] : []));
    const line = parts.length > 0 ? `${parts.join(" · ")}${missing ? ` (${dayCount(missing)} no data)` : ""}`
      : missing === p.dates.length ? "no data" : missing ? `${dayCount(missing)} no data` : "";
    return line ? [{ productCode: p.product_id, line }] : [];
  });
}
