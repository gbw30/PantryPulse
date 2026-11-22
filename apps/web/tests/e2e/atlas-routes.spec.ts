// covers: V1-A20
import { expect, test, type Locator, type Page } from "@playwright/test";
import { example, mockV1, publishedRun, type Schemas } from "./v1-mocks";

// W5A-07, supply routes on the Overview map (spec §4.5): none until a site is picked, then that site's routes, static and
// labelled; Layers → "All supply routes" draws the network, static; "Animate all supply routes" (Settings) brings back the
// flow with its pause control. Mocked against packages/contracts/examples/v1 (DangerRanking, NetworkList, LocationList,
// RouteList, LocalSettings), with two extra pantries: proves UI behavior, not the connected app.
const ranking = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const locations = example("LocationList");
const pantry = locations.locations.find((l) => l.location_id === "P-07")!;
locations.locations.push(
  { ...pantry, location_id: "P-20", name: "Northgate Pantry", latitude: "29.720000", longitude: "-82.400000" },
  { ...pantry, location_id: "P-21", name: "Southgate Pantry", latitude: "29.580000", longitude: "-82.400000" },
);
ranking.rows.push(
  { ...ranking.rows[0], location_id: "P-20", rank: 3 },
  { ...ranking.rows[1], location_id: "P-21", rank: 4, band: "medium", score_ratio: "0.30" },
);
const [entry] = example("RouteList").routes;
// Measured (routes.csv) unless a test says otherwise: a straight-line estimate is labelled as one (W5A-08).
const route = (from: string, to: string, road_miles: string | null, travel_days: number, disabled = false,
  method: Schemas["RouteEntry"]["method"] = "routes_csv"): Schemas["RouteEntry"] =>
  ({ ...entry, from_location_id: from, to_location_id: to, road_miles, travel_days, disabled, method });
const routes: Schemas["RouteList"] = { ...example("RouteList"), network_id: network.id, routes: [
  route("H-1", "P-07", "42.3", 1),
  route("H-1", "P-20", null, 2),
  route("H-1", "P-21", "30.5", 3),
  route("H-1", "P-12", "18.0", 1), // P-12 has no coordinates: listed, never drawn
  route("P-07", "P-21", "12.0", 1, true), // disabled: never drawn
] };
const marker = (id: string) => {
  const site = locations.locations.find((l) => l.location_id === id)!;
  const row = ranking.rows.find((r) => r.location_id === id);
  return `${site.name} (${id}), ${row ? `${row.band[0].toUpperCase()}${row.band.slice(1)} danger` : "not ranked"}`;
};

const FLOW = "pp-supply-flow";
const flowRunning = (page: Page) => page.evaluate((flow) => document.getAnimations()
  .filter((a) => (a as CSSAnimation).animationName === flow && a.playState === "running").length, FLOW);
const looping = (page: Page) => page.evaluate(() => document.getAnimations()
  .filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations === Infinity).length);

async function open(page: Page, { reducedMotion = "no-preference" as "reduce" | "no-preference", routeList = routes } = {}) {
  const calls = await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: ranking },
    [`GET networks/${network.id}/locations`]: { body: locations },
    [`GET networks/${network.id}/routes`]: { body: routeList },
    "GET settings": { body: example("LocalSettings") },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion });
  await page.goto("/overview");
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  await expect(map.getByRole("button", { name: marker("P-07") })).toBeVisible();
  return { map, calls };
}

const lines = (map: Locator) => map.locator("[data-route]");
const drawn = async (map: Locator) => (await lines(map).evaluateAll((els) => els.map((e) => e.getAttribute("data-route")))).sort();
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("@V1-A20 no route is drawn until a site is picked; then only its enabled routes, each with a distance and days label", async ({ page }) => {
  const { map, calls } = await open(page);
  await expect(lines(map)).toHaveCount(0);
  const routeReads = () => calls.filter((c) => c.path === `networks/${network.id}/routes`).length;
  const firstReads = routeReads(); // dev StrictMode mounts twice, dropping the first answer

  await map.getByRole("button", { name: marker("P-20") }).click();
  await expect(lines(map)).toHaveCount(1);
  expect(await drawn(map)).toEqual(["H-1→P-20"]);
  await expect(map.locator('[data-route-label="H-1→P-20"]')).toHaveText("2 days"); // no road miles: days only

  // P-07's disabled route to P-21 is not drawn.
  await map.getByRole("button", { name: marker("P-07") }).click();
  await expect(lines(map)).toHaveCount(1);
  expect(await drawn(map)).toEqual(["H-1→P-07"]);
  await expect(map.locator('[data-route-label="H-1→P-07"]')).toHaveText("42.3 mi · 1 day");

  // The hub: its three placed routes (P-12 has no coordinates), each with a direction mark, no label over a marker.
  await map.getByRole("button", { name: marker("H-1") }).click();
  await expect(lines(map)).toHaveCount(3);
  expect(await drawn(map)).toEqual(["H-1→P-07", "H-1→P-20", "H-1→P-21"]);
  await expect(map.locator('[data-route-label="H-1→P-21"]')).toHaveText("30.5 mi · 3 days");
  for (const line of await lines(map).all()) await expect(line).toHaveAttribute("marker-mid", /^url\(#/);
  const markers = await map.getByRole("group", { name: /^Map view/ }).getByRole("button").all();
  const markerBoxes = await Promise.all(markers.map(async (m) => (await m.boundingBox())!));
  for (const label of await map.locator("[data-route-label]").all()) {
    const box = (await label.boundingBox())!;
    expect(markerBoxes.filter((m) => overlaps(box, m)), `label "${await label.textContent()}" covers no marker`).toEqual([]);
  }
  expect(routeReads(), "picking sites never re-reads the routes: one read per network").toBe(firstReads);
});

test("@V1-A20 Layers → All supply routes draws every enabled route, static", async ({ page }) => {
  const { map } = await open(page);
  await map.getByRole("button", { name: "Layers" }).click();
  await expect(map.getByText("Routes arrive with the next update")).toHaveCount(0);
  const all = map.getByRole("checkbox", { name: "All supply routes" });
  await expect(all).not.toBeChecked();
  await all.check();
  await expect(lines(map)).toHaveCount(3);
  await expect(map.locator(`.${FLOW}`)).toHaveCount(0);
  expect(await looping(page)).toBe(0);
  await expect(map.getByRole("button", { name: "Pause link animation" })).toHaveCount(0);
  await all.uncheck();
  await expect(lines(map)).toHaveCount(0);
});

test("@V1-A20 with the default settings no animation loops, with a site picked and every route shown", async ({ page }) => {
  const { map } = await open(page);
  await map.getByRole("button", { name: marker("H-1") }).click();
  await map.getByRole("button", { name: "Layers" }).click();
  await map.getByRole("checkbox", { name: "All supply routes" }).check();
  await expect(lines(map)).toHaveCount(3);
  expect(await looping(page)).toBe(0);
});

test("@V1-A20 Settings → Map → Animate all supply routes (off by default) brings the flow back with a pause control that is remembered", async ({ page }) => {
  await open(page);
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Map" });
  const animate = section.getByRole("checkbox", { name: "Animate all supply routes" });
  await expect(animate).not.toBeChecked();
  await animate.check();

  await page.goto("/overview");
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  await expect(lines(map)).toHaveCount(3); // the flow covers the whole network
  const pause = map.getByRole("button", { name: "Pause link animation" });
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => flowRunning(page)).toBeGreaterThan(0);
  await pause.focus();
  await page.keyboard.press("Enter");
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => flowRunning(page)).toBe(0);
  expect(await looping(page)).toBe(0);
  await expect(lines(map)).toHaveCount(3); // paused, the routes stay as static lines

  await page.reload();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await expect(lines(map)).toHaveCount(3);
  expect(await flowRunning(page)).toBe(0);
  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => flowRunning(page)).toBeGreaterThan(0);

  await page.goto("/settings");
  // The server renders the box unchecked (it can't read localStorage); wait for the stored "on" before unchecking,
  // or uncheck() is a no-op on the pre-hydration box and the setting stays on (W5A-10c R3).
  const stored = page.getByRole("region", { name: "Map" }).getByRole("checkbox", { name: "Animate all supply routes" });
  await expect(stored).toBeChecked();
  await stored.uncheck();
  await expect(stored).not.toBeChecked();
  await page.goto("/overview");
  await expect(map.getByRole("button", { name: marker("P-07") })).toBeVisible();
  await expect(map.getByRole("button", { name: "Pause link animation" })).toHaveCount(0);
  await expect(lines(map)).toHaveCount(0);
  expect(await looping(page)).toBe(0);
});

test("@V1-A20 under reduced motion nothing animates, even with Animate all supply routes on", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("pp-atlas-routes-animate", "1"));
  const { map } = await open(page, { reducedMotion: "reduce" });
  await expect(lines(map)).toHaveCount(3);
  await expect(map.getByRole("button", { name: "Pause link animation" })).toBeVisible();
  expect(await flowRunning(page)).toBe(0);
  expect(await looping(page)).toBe(0);
});

test("@V1-A20 a straight-line estimate reads as approximate (≈) on the map and is named in the routes list; measured ones are not", async ({ page }) => {
  const { map } = await open(page, { routeList: { ...routes, routes: [
    route("H-1", "P-07", "55", 2, false, "straight_line_estimate"),
    route("H-1", "P-21", "30.5", 3, false, "google_road"),
    route("H-1", "P-20", "12", 1, false, "routes_csv"),
  ] } });
  await map.getByRole("button", { name: marker("H-1") }).click();
  await expect(map.locator('[data-route-label="H-1→P-07"]')).toHaveText("≈ 55 mi · 2 days");
  await expect(map.locator('[data-route-label="H-1→P-21"]')).toHaveText("30.5 mi · 3 days");
  await expect(map.locator('[data-route-label="H-1→P-20"]')).toHaveText("12.0 mi · 1 day"); // measured: one decimal
  const listed = map.getByRole("list", { name: "Supply routes on the map" }).getByRole("listitem");
  await expect(listed.filter({ hasText: "(P-07)" })).toHaveText(/: 55 mi · 2 days, straight-line estimate$/);
  await expect(listed.filter({ hasText: "(P-21)" })).toHaveText(/: 30\.5 mi · 3 days$/);
  await expect(listed.filter({ hasText: "(P-20)" })).toHaveText(/: 12\.0 mi · 1 day$/);
});

test("@V1-A20 a site pair listed in both directions draws one line and one label; no label shows more than one decimal", async ({ page }) => {
  const { map } = await open(page, { routeList: { ...routes, routes: [
    route("H-1", "P-07", "41.222", 1, false, "straight_line_estimate"),
    route("P-07", "H-1", "41.222", 1, false, "straight_line_estimate"),
    route("H-1", "P-21", "30.46", 3, false, "google_road"),
    route("P-21", "H-1", "30.46", 3, false, "google_road"),
    route("H-1", "P-20", "12.04", 1),
    route("P-20", "H-1", "12.04", 2), // a different travel time back: both directions stay
  ] } });
  await map.getByRole("button", { name: marker("H-1") }).click();
  await expect(map.locator("[data-route-label]")).toHaveCount(4);
  expect(await drawn(map)).toEqual(["H-1→P-07", "H-1→P-20", "H-1→P-21", "P-20→H-1"]);
  await expect(map.locator('[data-route-label="H-1→P-07"]')).toHaveText("≈ 41 mi · 1 day");
  await expect(map.locator('[data-route-label="H-1→P-21"]')).toHaveText("30.5 mi · 3 days");
  for (const text of await map.locator("[data-route-label]").allTextContents()) expect(text).not.toMatch(/\d\.\d{2}/);
  // The screen-reader list still names each direction.
  await expect(map.getByRole("list", { name: "Supply routes on the map" }).getByRole("listitem")).toHaveCount(6);
});
