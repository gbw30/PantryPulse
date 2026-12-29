// covers: V1-A13
import { describe, expect, it } from "vitest";
import { arrangeSites, buildSiteRows, notRankedReason, rowSubtitle, summaryLine, type SiteRow } from "@/components/overview/site-rows";
import type { Schema } from "@/lib/planning-api";

type Row = Schema["DangerRow"];
type Location = Schema["LocationSummary"];

const dangerRow = (over: Partial<Row>): Row => ({
  location_id: "P-1", rank: 1, score_ratio: "0.6", band: "high", reason: "unmet",
  driving_product_id: "ICECRM", driving_units: 18, unit: "each", first_deficit_date: "2026-11-15", ...over,
});
const place = (location_id: string, name: string, over: Partial<Location> = {}): Location => ({
  location_id, name, role: "pantry", city: "Gainesville", state: "FL",
  latitude: "29.65", longitude: "-82.32", coordinates_source: "user", ...over,
});

describe("rowSubtitle", () => {
  // W5A-10d U3: a one-day horizon says "1 day", never "1 days".
  it("a horizon of 1 says 1 day, of 7 says 7 days", () => {
    expect(rowSubtitle(dangerRow({}), 1)).toBe("ICECRM · 18 each short over the next 1 day, from Nov 15");
    expect(rowSubtitle(dangerRow({ first_deficit_date: null, driving_units: 0 }), 1)).toBe("ICECRM · no shortfall in the next 1 day");
    expect(rowSubtitle(dangerRow({ first_deficit_date: null, driving_units: 0 }), 7)).toBe("ICECRM · no shortfall in the next 7 days");
  });
  it("names the product, its units and the first day short", () => {
    expect(rowSubtitle(dangerRow({}), 7)).toBe("ICECRM · 18 each short over the next 7 days, from Nov 15");
  });

  it("says expiring in the window from the first day for an expiry row", () => {
    expect(rowSubtitle(dangerRow({ reason: "expiry", driving_product_id: "BEEF-GR", driving_units: 595, unit: "lb" }), 7)).toBe("BEEF-GR · 595 lbs expiring over the next 7 days, from Nov 15");
  });

  it("names the projection's own day count, and says in total while that count is unknown", () => {
    expect(rowSubtitle(dangerRow({}), 14)).toBe("ICECRM · 18 each short over the next 14 days, from Nov 15");
    expect(rowSubtitle(dangerRow({}), null)).toBe("ICECRM · 18 each short in total, from Nov 15");
    expect(rowSubtitle(dangerRow({ first_deficit_date: null, driving_units: 0 }), null)).toBe("ICECRM · no shortfall in this projection");
  });

  it("a null first_deficit_date reads as no shortfall in the next 7 days, never 0 (Review Focus 3)", () => {
    expect(rowSubtitle(dangerRow({ first_deficit_date: null, driving_units: 0 }), 7)).toBe("ICECRM · no shortfall in the next 7 days");
  });

  it("formats quantities through formatUnits", () => {
    expect(rowSubtitle(dangerRow({ driving_product_id: "WATER-24", driving_units: 1, unit: "case" }), 7)).toBe("WATER-24 · 1 case short over the next 7 days, from Nov 15");
    expect(rowSubtitle(dangerRow({ driving_product_id: "WATER-24", driving_units: 1200, unit: "case" }), 7)).toBe("WATER-24 · 1,200 cases short over the next 7 days, from Nov 15");
  });
});

describe("notRankedReason", () => {
  it("names a hub by its role, then a missing forecast, else not scored", () => {
    expect(notRankedReason(place("H-1", "Hub", { role: "hub" }), true)).toBe("Hub: no demand of its own");
    expect(notRankedReason(place("H-1", "Hub", { role: "hub" }), false)).toBe("Hub: no demand of its own");
    expect(notRankedReason(place("P-1", "Pantry"), false)).toBe("No forecast yet");
    expect(notRankedReason(place("P-1", "Pantry"), true)).toBe("Not scored");
  });
});

describe("buildSiteRows", () => {
  const locations = [
    place("H-1", "Gainesville Hub", { role: "hub" }),
    place("P-07", "Eastside Pantry"),
    place("P-12", "Archer Road Pantry", { latitude: null, longitude: null, coordinates_source: null }),
    place("P-20", "Southgate Pantry"),
    place("P-30", "Northside Pantry"),
  ];
  const ranking = [
    dangerRow({ location_id: "P-12", rank: 1, band: "high", driving_product_id: "WATER-24", driving_units: 55, unit: "case", first_deficit_date: "2026-11-08" }),
    dangerRow({ location_id: "P-20", rank: 2, band: "medium", driving_product_id: "BEANS", driving_units: 9, unit: "can", first_deficit_date: "2026-11-10" }),
    dangerRow({ location_id: "P-07", rank: 3, band: "low", driving_product_id: "RICE-5", driving_units: 4, unit: "bag", first_deficit_date: null }),
  ];

  it("groups high as attention, medium as watch and low as ok, with rank, product and first date", () => {
    const rows = buildSiteRows({ locations, ranking, hasForecast: true, days: 7 });
    const byId = new Map(rows.map((r) => [r.locationId, r]));
    expect(byId.get("P-12")).toEqual({
      locationId: "P-12", name: "Archer Road Pantry", group: "attention", band: "high", rank: 1,
      subtitle: "WATER-24 · 55 cases short over the next 7 days, from Nov 8", productCode: "WATER-24", firstDate: "2026-11-08", onMap: false,
    });
    expect(byId.get("P-20")).toMatchObject({ group: "watch", band: "medium", rank: 2, onMap: true });
    expect(byId.get("P-07")).toMatchObject({ group: "ok", band: "low", rank: 3, firstDate: null, subtitle: "RICE-5 · no shortfall in the next 7 days" });
  });

  it("puts a location with no ranking row in not_ranked with its reason, unranked and with no product", () => {
    const rows = buildSiteRows({ locations, ranking, hasForecast: true });
    expect(rows.find((r) => r.locationId === "H-1")).toEqual({
      locationId: "H-1", name: "Gainesville Hub", group: "not_ranked", band: null, rank: null,
      subtitle: "Hub: no demand of its own", productCode: null, firstDate: null, onMap: true,
    });
    expect(rows.find((r) => r.locationId === "P-30")).toMatchObject({ group: "not_ranked", subtitle: "Not scored" });
  });

  it("with no forecast, every site is not ranked and a non-hub says no forecast yet", () => {
    const rows = buildSiteRows({ locations, ranking: null, hasForecast: false });
    expect(rows).toHaveLength(locations.length);
    expect(rows.every((r) => r.group === "not_ranked")).toBe(true);
    expect(rows.find((r) => r.locationId === "P-07")!.subtitle).toBe("No forecast yet");
    expect(rows.find((r) => r.locationId === "H-1")!.subtitle).toBe("Hub: no demand of its own");
  });

  it("a location with null coordinates has onMap false (Review Focus 2)", () => {
    const rows = buildSiteRows({ locations, ranking: null, hasForecast: false });
    expect(rows.filter((r) => !r.onMap).map((r) => r.locationId)).toEqual(["P-12"]);
  });

  it("keeps every location exactly once", () => {
    const rows = buildSiteRows({ locations, ranking, hasForecast: true });
    expect(rows.map((r) => r.locationId).sort()).toEqual(locations.map((l) => l.location_id).sort());
  });

  it("keeps a ranked row whose location is not listed, by its ID and off the map", () => {
    const rows = buildSiteRows({ locations: [], ranking, hasForecast: true });
    expect(rows.find((r) => r.locationId === "P-12")).toMatchObject({ name: "P-12", group: "attention", onMap: false });
    expect(rows).toHaveLength(ranking.length);
  });
});

describe("arrangeSites", () => {
  const row = (locationId: string, over: Partial<SiteRow>): SiteRow => ({
    locationId, name: locationId, group: "attention", band: "high", rank: 1, subtitle: "", productCode: null, firstDate: null, onMap: true, ...over,
  });
  const rows: SiteRow[] = [
    row("a", { name: "Westgate Pantry", rank: 1, productCode: "ICECRM", firstDate: "2026-11-12" }),
    row("b", { name: "archer Road Pantry", rank: 2, productCode: "WATER-24", firstDate: null }),
    row("c", { name: "Midtown Pantry", rank: 3, productCode: "BEANS", firstDate: "2026-11-09" }),
    row("d", { name: "Eastside Pantry", group: "ok", band: "low", rank: 4, productCode: "RICE-5", firstDate: "2026-11-10" }),
    row("e", { name: "Gainesville Hub", group: "not_ranked", band: null, rank: null }),
  ];
  const ids = (list: SiteRow[]) => list.map((r) => r.locationId);

  it("danger keeps rank order within each group", () => {
    const shuffled = [rows[2], rows[0], rows[4], rows[1], rows[3]];
    const groups = arrangeSites(shuffled, { sort: "danger", query: "" });
    expect(ids(groups.attention)).toEqual(["a", "b", "c"]);
    expect(ids(groups.ok)).toEqual(["d"]);
    expect(ids(groups.watch)).toEqual([]);
    expect(ids(groups.not_ranked)).toEqual(["e"]);
  });

  it("soonest orders by first date with nulls last", () => {
    expect(ids(arrangeSites(rows, { sort: "soonest", query: "" }).attention)).toEqual(["c", "a", "b"]);
  });

  it("name orders A–Z, ignoring case", () => {
    expect(ids(arrangeSites(rows, { sort: "name", query: "" }).attention)).toEqual(["b", "c", "a"]);
  });

  it("the query matches a site name or product code, case-insensitive", () => {
    expect(ids(arrangeSites(rows, { sort: "danger", query: "icecrm" }).attention)).toEqual(["a"]);
    expect(ids(arrangeSites(rows, { sort: "danger", query: "  PANTRY " }).attention)).toEqual(["a", "b", "c"]);
  });

  it("a query leaves the groups it empties empty", () => {
    const groups = arrangeSites(rows, { sort: "danger", query: "rice" });
    expect(ids(groups.ok)).toEqual(["d"]);
    expect(groups.attention).toEqual([]);
    expect(groups.watch).toEqual([]);
    expect(groups.not_ranked).toEqual([]);
  });
});

describe("summaryLine", () => {
  const rows = (groups: SiteRow["group"][], subtitle = "Not scored") => groups.map((group, i): SiteRow => ({
    locationId: `s${i}`, name: `Site ${i}`, group, band: null, rank: null, subtitle, productCode: null, firstDate: null, onMap: true,
  }));

  it("counts the sites that need attention", () => {
    expect(summaryLine(rows(["attention", "attention", "attention", "watch"])).headline).toBe("3 sites need attention");
    expect(summaryLine(rows(["attention", "ok"])).headline).toBe("1 site needs attention");
    expect(summaryLine(rows(["watch", "ok"])).headline).toBe("No sites need attention");
  });

  it("notes non-hub sites with no forecast, and only those", () => {
    expect(summaryLine(rows(["not_ranked", "not_ranked"], "No forecast yet")).note).toBe("2 sites have no forecast");
    expect(summaryLine(rows(["not_ranked"], "No forecast yet")).note).toBe("1 site has no forecast");
    expect(summaryLine(rows(["not_ranked"], "Hub: no demand of its own")).note).toBeNull();
    expect(summaryLine(rows(["not_ranked", "attention"], "Not scored")).note).toBeNull();
  });
});
