// covers: V1-A13
import { describe, expect, it } from "vitest";
import { drivingSeries, otherAtRisk, siteStory } from "@/components/overview/site-story";
import type { Schema } from "@/lib/planning-api";

type Row = Schema["DangerRow"];
type Product = Schema["ProductProjection"];

const dangerRow = (over: Partial<Row>): Row => ({
  location_id: "P-1", rank: 1, score_ratio: "0.6", band: "high", reason: "unmet",
  driving_product_id: "ICECRM", driving_units: 18, unit: "each", first_deficit_date: "2026-11-15", ...over,
});
const DATES = ["2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21"];
const product = (product_id: string, unit: string, over: Partial<Product> = {}): Product => ({
  product_id, unit, dates: DATES, target: DATES.map(() => 5), served: DATES.map(() => 5), unmet: DATES.map(() => 0),
  eligible_stock_now: 10, expiring_unsold: DATES.map(() => 0), donation_forecast: null, ...over,
});
const projection = (...products: Product[]): Schema["LocationProjection"] => ({
  network_id: "8b2f4c1e-3a5d-4e6f-9a7b-1c2d3e4f5a60", forecast_run_id: "61829304-5e7f-4091-8c2d-4e5f60718293", location_id: "P-1", mode: "PANTRY", products,
});

describe("siteStory", () => {
  // W5A-10d U3: a one-day horizon says "1 day", never "1 days".
  it("a horizon of 1 says 1 day, of 7 says 7 days", () => {
    expect(siteStory(dangerRow({}), "Haines City", 1)).toBe("Haines City will be 18 each short of ICECRM over the next 1 day, starting Nov 15.");
    expect(siteStory(dangerRow({ first_deficit_date: null, driving_units: 0 }), "Haines City", 1)).toBe("Haines City has no ICECRM shortfall in the next 1 day.");
    expect(siteStory(dangerRow({}), "Haines City", 7)).toBe("Haines City will be 18 each short of ICECRM over the next 7 days, starting Nov 15.");
  });
  it("an expiry row: the quantity in its own unit, the product and the day", () => {
    expect(siteStory(dangerRow({ reason: "expiry", driving_product_id: "BEEF-GR", driving_units: 595, unit: "lb" }), "Orlando DC", 7)).toBe("595 lbs of BEEF-GR will expire unsold over the next 7 days, starting Nov 15.");
  });

  it("an unmet row: the site, the quantity in its own unit, the product and the first day", () => {
    expect(siteStory(dangerRow({}), "Haines City", 7)).toBe("Haines City will be 18 each short of ICECRM over the next 7 days, starting Nov 15.");
  });

  it("names the projection's own day count, and says in total while that count is unknown", () => {
    expect(siteStory(dangerRow({}), "Haines City", 14)).toBe("Haines City will be 18 each short of ICECRM over the next 14 days, starting Nov 15.");
    expect(siteStory(dangerRow({}), "Haines City", null)).toBe("Haines City will be 18 each short of ICECRM in total, starting Nov 15.");
    expect(siteStory(dangerRow({ first_deficit_date: null, driving_units: 0 }), "Haines City", null)).toBe("Haines City has no ICECRM shortfall in this projection.");
  });

  it("a null first day is never a zero or a date (Review Focus 3)", () => {
    expect(siteStory(dangerRow({ first_deficit_date: null, driving_units: 0 }), "Haines City", 7)).toBe("Haines City has no ICECRM shortfall in the next 7 days.");
    expect(siteStory(dangerRow({ reason: "expiry", first_deficit_date: null, driving_units: 0 }), "Haines City", 7)).toBe("No ICECRM is projected to expire unsold in the next 7 days.");
  });
});

describe("drivingSeries", () => {
  const unmet = [0, 5, null, 11, 13, 12, 15];
  const expiring = [40, null, 0, 0, 3, 0, 0];
  const data = projection(product("RICE-5", "bag"), product("ICECRM", "each", { unmet, expiring_unsold: expiring, basis: "sales" }));

  it("an unmet row charts the driving product's unmet days, nulls kept as null", () => {
    expect(drivingSeries(dangerRow({}), data)).toEqual({ dates: DATES, values: unmet, unit: "each", kind: "short", basis: "sales" });
  });

  it("an expiry row charts expiring unsold", () => {
    expect(drivingSeries(dangerRow({ reason: "expiry" }), data)).toEqual({ dates: DATES, values: expiring, unit: "each", kind: "expiring", basis: "sales" });
  });

  it("a product without a basis says null", () => {
    expect(drivingSeries(dangerRow({ driving_product_id: "RICE-5" }), data)?.basis).toBeNull();
  });

  it("is null when the driving product isn't in the projection, or it has no expiring series", () => {
    expect(drivingSeries(dangerRow({ driving_product_id: "MILK" }), data)).toBeNull();
    expect(drivingSeries(dangerRow({ reason: "expiry", driving_product_id: "RICE-5" }), projection(product("RICE-5", "bag", { expiring_unsold: null })))).toBeNull();
  });
});

describe("otherAtRisk", () => {
  it("lists the other products with a positive unmet or expiring total, each in its own unit, never summed", () => {
    const data = projection(
      product("ICECRM", "each", { unmet: [0, 5, 5, 0, 0, 0, 0] }),
      product("MILK-WH", "each", { unmet: [10, 20, null, 18, 0, 0, 0] }),
      product("RICE-5", "bag"),
      product("BEEF-GR", "lb", { expiring_unsold: [0, 0, 12, null, 0, 0, 0] }),
      product("WATER-24", "case", { unmet: [1, 0, 0, 0, 0, 0, 0], expiring_unsold: [0, 0, 0, 0, 0, 0, 2] }),
    );
    expect(otherAtRisk(dangerRow({}), data)).toEqual([
      { productCode: "MILK-WH", line: "48 each short (1 day no data)" },
      { productCode: "BEEF-GR", line: "12 lbs expiring unsold (1 day no data)" },
      { productCode: "WATER-24", line: "1 case short · 2 cases expiring unsold" },
    ]);
  });

  it("a null day is never added as 0: the known sum says how many days have no data", () => {
    const data = projection(product("MILK-WH", "each", { unmet: [10, null, null, 18, 0, 0, 0], expiring_unsold: null }));
    expect(otherAtRisk(dangerRow({}), data)).toEqual([{ productCode: "MILK-WH", line: "28 each short (2 days no data)" }]);
  });

  it("a product whose days are all null says no data and stays listed (unknown is never zero)", () => {
    const data = projection(product("MILK", "each", { unmet: DATES.map(() => null), expiring_unsold: DATES.map(() => null) }));
    expect(otherAtRisk(dangerRow({}), data)).toEqual([{ productCode: "MILK", line: "no data" }]);
    expect(otherAtRisk(dangerRow({}), projection(product("MILK", "each", { unmet: DATES.map(() => null), expiring_unsold: null }))))
      .toEqual([{ productCode: "MILK", line: "no data" }]);
  });

  it("known zeros with some null days are listed by their missing days, with no 0 printed", () => {
    const data = projection(product("RICE-5", "bag", { unmet: [0, 0, null, 0, 0, 0, 0], expiring_unsold: null }));
    expect(otherAtRisk(dangerRow({}), data)).toEqual([{ productCode: "RICE-5", line: "1 day no data" }]);
  });

  // W5A-12: a DC sells nothing, so the API sends its unmet days as null. That is "doesn't apply", not missing data.
  describe("at a distribution center", () => {
    const none = DATES.map(() => null);
    const line = (over: Partial<Product>, role: "distribution_center" | "store" = "distribution_center") =>
      otherAtRisk(dangerRow({ reason: "expiry" }), projection(product("YOGURT-6", "each", over)), role).map((o) => o.line);

    it("a known expiry is listed with no missing days, and a known zero is not at risk", () => {
      expect(line({ unmet: none, expiring_unsold: [0, 596, 0, 0, 0, 0, 0] })).toEqual(["596 each expiring unsold"]);
      expect(line({ unmet: none })).toEqual([]);
      expect(line({ unmet: none, expiring_unsold: null })).toEqual([]);
    });

    it("an expiry that is itself unknown still says no data", () => {
      expect(line({ unmet: none, expiring_unsold: [0, 5, null, 0, 0, 0, 0] })).toEqual(["5 each expiring unsold (1 day no data)"]);
      expect(line({ unmet: none, expiring_unsold: none })).toEqual(["no data"]);
    });

    it("a center that does have sales keeps its shortage, and a store's null sales stay unknown", () => {
      expect(line({ unmet: [0, 4, 0, null, 0, 0, 0] })).toEqual(["4 each short (1 day no data)"]);
      expect(line({ unmet: none }, "store")).toEqual(["no data"]);
    });
  });

  it("a product with only zero days, or no expiring series, is not at risk", () => {
    expect(otherAtRisk(dangerRow({}), projection(product("RICE-5", "bag", { expiring_unsold: null })))).toEqual([]);
  });
});
