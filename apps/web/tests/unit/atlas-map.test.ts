// covers: V1-A20
import { describe, expect, it } from "vitest";
import { mergeRoutePairs, routeLabel, type MapRoute } from "@/components/overview/atlas-map";

const route = (from: string, to: string, road_miles: string | null, travel_days: number, method: MapRoute["method"] = "routes_csv"): MapRoute =>
  ({ from_location_id: from, to_location_id: to, road_miles, travel_days, method, fetched_at: null, override: false, disabled: false });

describe("routeLabel", () => {
  it("shows a straight-line estimate in whole miles, marked ≈", () => {
    expect(routeLabel(route("a", "b", "41.222", 1, "straight_line_estimate"))).toBe("≈ 41 mi · 1 day");
    expect(routeLabel(route("a", "b", "67.805", 2, "straight_line_estimate"))).toBe("≈ 68 mi · 2 days");
  });

  it("shows a measured route (road or routes.csv) to one decimal", () => {
    expect(routeLabel(route("a", "b", "42.3", 1, "google_road"))).toBe("42.3 mi · 1 day");
    expect(routeLabel(route("a", "b", "41.256", 1, "routes_csv"))).toBe("41.3 mi · 1 day");
    expect(routeLabel(route("a", "b", "12", 3, "routes_csv"))).toBe("12.0 mi · 3 days");
  });

  it("shows days only when the route has no miles", () => {
    expect(routeLabel(route("a", "b", null, 2, "straight_line_estimate"))).toBe("2 days");
    expect(routeLabel(route("a", "b", null, 1, "google_road"))).toBe("1 day");
  });
});

describe("mergeRoutePairs", () => {
  const ends = (pairs: MapRoute[][]) => pairs.map((p) => p.map((r) => `${r.from_location_id}→${r.to_location_id}`));

  it("keeps one entry per site pair when both directions have the same method, miles and days", () => {
    const pairs = mergeRoutePairs([route("a", "b", "41.222", 1, "straight_line_estimate"), route("b", "a", "41.2220", 1, "straight_line_estimate"), route("a", "c", "9.5", 1)]);
    expect(ends(pairs)).toEqual([["a→b", "b→a"], ["a→c"]]);
  });

  it("keeps both directions apart when their method, miles or days differ", () => {
    expect(ends(mergeRoutePairs([route("a", "b", "41.2", 1), route("b", "a", "41.2", 1, "google_road")]))).toEqual([["a→b"], ["b→a"]]);
    expect(ends(mergeRoutePairs([route("a", "b", "41.2", 1), route("b", "a", "42.0", 1)]))).toEqual([["a→b"], ["b→a"]]);
    expect(ends(mergeRoutePairs([route("a", "b", null, 1), route("b", "a", null, 2)]))).toEqual([["a→b"], ["b→a"]]);
    expect(ends(mergeRoutePairs([route("a", "b", null, 2), route("b", "a", null, 2)]))).toEqual([["a→b", "b→a"]]);
  });
});
