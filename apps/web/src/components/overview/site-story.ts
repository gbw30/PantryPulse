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

/** The panel's one sentence (spec §4.3): the driving product, its quantity in its own unit, the problem and the day. */
export function siteStory(row: DangerRow, siteName: string): string {
  const product = row.driving_product_id;
  // A null first day means nothing goes wrong in the ranking's 7-day horizon; never shown as 0 (Review Focus 3).
  if (!row.first_deficit_date) {
    return row.reason === "expiry" ? `No ${product} is projected to expire unsold in the next 7 days.` : `${siteName} has no ${product} shortfall in the next 7 days.`;
  }
  const units = formatUnits(row.driving_units, row.unit);
  const day = shortDate(row.first_deficit_date);
  return row.reason === "expiry" ? `${units} of ${product} will expire unsold by ${day}.` : `${siteName} will be ${units} short of ${product} from ${day}.`;
}

/** The driving product's days for the panel's chart: unmet for an unmet row, expiring unsold for an expiry row. Null
 *  days stay null (unknown, never 0). Null when the product, or its expiring series, isn't in the projection. */
export function drivingSeries(row: DangerRow, projection: Projection): { dates: string[]; values: (number | null)[]; unit: string; kind: "short" | "expiring"; basis: "demand" | "sales" | null } | null {
  const product = projection.products.find((p) => p.product_id === row.driving_product_id);
  const values = row.reason === "expiry" ? product?.expiring_unsold : product?.unmet;
  if (!product || !values) return null;
  return { dates: product.dates, values, unit: product.unit, kind: row.reason === "expiry" ? "expiring" : "short", basis: product.basis ?? null };
}

const total = (values: (number | null)[] | null) => (values ?? []).reduce<number>((sum, v) => sum + (v ?? 0), 0);

/** The site's other products with a projected shortfall or expiry: one line each, in that product's own unit. Days are
 *  added within one product only; nothing is added across products. */
export function otherAtRisk(row: DangerRow, projection: Projection): { productCode: string; line: string }[] {
  return projection.products.filter((p) => p.product_id !== row.driving_product_id).flatMap((p) => {
    const parts = [[total(p.unmet), "short"], [total(p.expiring_unsold), "expiring unsold"]] as const;
    const line = parts.filter(([n]) => n > 0).map(([n, what]) => `${formatUnits(n, p.unit)} ${what}`).join(" · ");
    return line ? [{ productCode: p.product_id, line }] : [];
  });
}
