// covers: V1-A20
import { expect, test, type Page } from "@playwright/test";
import { envelope, example, mockV1, publishedRun, type Routes } from "./v1-mocks";

// W5A-08, the Overview's frame (spec §4.1, §4.6, §4.9, §4.14): the forecast line and Run forecast in the context bar,
// "No forecast yet", a failed ranking with Retry, the refresh after a run, List | Table, and the first view at each
// designed size. Mocked against packages/contracts/examples/v1: proves UI behavior, not the connected app.
const ranking = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const locations = example("LocationList");
const accepted = example("ForecastAccepted");
const published = example("ForecastRunList").runs[1]; // recorded 2026-11-06
const overview = (page: Page) => page.getByRole("region", { name: `Overview · ${network.name}` });
const bar = (page: Page) => page.getByRole("banner").locator("[data-slot='context-bar']");
const map = (page: Page) => page.getByRole("region", { name: `Map of ${network.name}` });
const marker = (page: Page, id: string, band: string) =>
  map(page).getByRole("button", { name: `${locations.locations.find((l) => l.location_id === id)!.name} (${id}), ${band}` });
const job = (state: string) => ({ body: { job_id: accepted.job_id, current_attempt_id: accepted.attempt_id, state, attempts: [] } });
const runsOf = (forecastRunId: string) =>
  ({ body: { network_id: network.id, runs: [{ ...published, forecast_run_id: forecastRunId, dataset_version_id: network.dataset_version_id! }] } });

async function open(page: Page, routes: Routes = {}) {
  const calls = await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: ranking },
    [`GET networks/${network.id}/locations`]: { body: locations },
    // The horizon is the projection's day count (spec §4.14); every example product has 7 days.
    [`GET networks/${network.id}/projection`]: { body: example("LocationProjection") },
    ...routes,
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  return calls;
}

test("@V1-A20 the context bar names the forecast run and its horizon, beside the presenter's Run forecast", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await expect(bar(page).getByText("Forecast run Nov 6, 2026 · next 7 days", { exact: true })).toBeVisible();
  await expect(bar(page).getByRole("group", { name: "Presenter controls" }).getByRole("button", { name: "Run forecast" })).toBeVisible();
  // One control: none in the page itself.
  await expect(page.getByRole("button", { name: "Run forecast" })).toHaveCount(1);
  await expect(overview(page).getByRole("region", { name: "Sites" })).toBeVisible();
});

test("@V1-A20 Run forecast keeps its labels and keeps focus while busy (aria-disabled)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, { [`POST networks/${network.id}/forecasts`]: { status: 202, body: accepted }, [`GET jobs/${accepted.job_id}`]: job("RUNNING") });
  const run = bar(page).getByRole("button", { name: "Run forecast" });
  await run.focus();
  await page.keyboard.press("Enter");
  await expect(bar(page).getByText("Forecast running…", { exact: true })).toBeVisible();
  await expect(run).toHaveAttribute("aria-disabled", "true");
  await expect(run).toBeFocused();
});

test("@V1-A20 with no forecast run, the list says No forecast yet with Run forecast, and the map shows the sites as not ranked", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await open(page, { [`GET networks/${network.id}/forecasts`]: { body: { network_id: network.id, runs: [] } } });
  const empty = overview(page).getByRole("region", { name: "No forecast yet" });
  await expect(empty.getByRole("button", { name: "Run forecast" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run forecast" })).toHaveCount(1);
  // Not an empty map: both placed sites are there, as not ranked (P-12 has no coordinates).
  await expect(marker(page, "H-1", "not ranked")).toBeVisible();
  await expect(marker(page, "P-07", "not ranked")).toBeVisible();
  await expect(bar(page).getByText(/^Forecast run/)).toHaveCount(0);
  expect(calls.filter((c) => c.path.endsWith("/danger")), "no ranking is asked for without a run").toEqual([]);
});

test("@V1-A20 with no forecast run, every site is listed under Not ranked with its reason, and a row opens its panel (spec §4.12, §7)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await open(page, { [`GET networks/${network.id}/forecasts`]: { body: { network_id: network.id, runs: [] } } });
  await expect(overview(page).getByRole("region", { name: "No forecast yet" })).toBeVisible();
  const sites = overview(page).getByRole("region", { name: "Sites" });
  const group = sites.getByRole("list", { name: "Not ranked" });
  await expect(sites.getByRole("button", { name: /^Not ranked\b/ })).toHaveAttribute("aria-expanded", "true");
  await expect(group.getByRole("button")).toHaveCount(locations.locations.length);
  for (const l of locations.locations) {
    const reason = l.role === "hub" ? "Hub: no demand of its own" : "No forecast yet";
    await expect(group.getByRole("button", { name: new RegExp(`^${l.name}, Not ranked\\. ${reason}`) })).toBeVisible();
  }
  // No all-clear: without a forecast nothing is said about attention.
  await expect(sites.getByText(/need attention/)).toHaveCount(0);
  const pantry = locations.locations.find((l) => l.role !== "hub")!;
  await group.getByRole("button", { name: new RegExp(`^${pantry.name},`) }).click();
  const panel = overview(page).getByRole("region", { name: `Site panel · ${pantry.name}` });
  await expect(panel.getByText("No forecast yet")).toBeVisible();
  await expect(panel.getByRole("figure")).toHaveCount(0);
  expect(calls.filter((c) => c.path.endsWith("/danger") || c.path.endsWith("/projection")), "no ranking or projection without a run").toEqual([]);
});

// W5A-10d U2: "Site details still works" with no forecast (spec §4.12): the place and its routes, and "No forecast yet"
// where projected days would go, never 0 or an empty chart, and no projection is asked for.
test("@V1-A20 with no forecast run, Site details opens from a Not ranked site with its place, its routes and No forecast yet", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pantry = locations.locations.find((l) => l.role !== "hub" && l.latitude !== null)!;
  const routeList = example("RouteList");
  const calls = await open(page, {
    [`GET networks/${network.id}/forecasts`]: { body: { network_id: network.id, runs: [] } },
    [`GET networks/${network.id}/routes`]: { body: { ...routeList, routes: [{ ...routeList.routes[1], from_location_id: "H-1", to_location_id: pantry.location_id }] } },
  });
  const sites = overview(page).getByRole("region", { name: "Sites" });
  await sites.getByRole("list", { name: "Not ranked" }).getByRole("button", { name: new RegExp(`^${pantry.name},`) }).click();
  const panel = overview(page).getByRole("region", { name: `Site panel · ${pantry.name}` });
  const details = panel.getByRole("button", { name: "Site details" });
  await expect(details).toBeVisible();
  await details.click();
  const inspector = overview(page).getByRole("region", { name: `Site inspector · ${pantry.name}` });
  await expect(inspector.getByRole("heading", { name: pantry.name })).toBeFocused();
  await expect(inspector.getByText(`Pantry · ${pantry.location_id} · Gainesville, FL · ${pantry.latitude}, ${pantry.longitude}`, { exact: true })).toBeVisible();
  await expect(inspector.getByText("No forecast yet", { exact: true })).toBeVisible();
  await expect(inspector.getByRole("list", { name: "Supply routes" }).getByRole("listitem"))
    .toHaveText([`${locations.locations[0].name} (H-1) to ${pantry.name} (${pantry.location_id}): 61.8 mi · 1 day`]);
  await expect(inspector.getByRole("table")).toHaveCount(0);
  await expect(inspector.getByRole("figure")).toHaveCount(0);
  await expect(inspector.getByText("Loading the projection…")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(details).toBeFocused();
  expect(calls.filter((c) => c.path.endsWith("/danger") || c.path.endsWith("/projection")), "no ranking or projection without a run").toEqual([]);
});

test("@V1-A20 a failed ranking request shows an error with Retry, and Retry asks again", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let fail = true;
  const calls = await open(page, { [`GET networks/${network.id}/danger`]: () => (fail ? { status: 500, body: envelope("INTERNAL_ERROR") } : { body: ranking }) });
  const alert = overview(page).getByRole("alert").filter({ hasText: "Danger ranking unavailable" });
  await expect(alert).toContainText("internal error");
  await expect(marker(page, "P-07", "not ranked")).toBeVisible(); // the sites stay on the map
  const asked = () => calls.filter((c) => c.path.endsWith("/danger")).length;
  const before = asked();
  fail = false;
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect.poll(asked).toBeGreaterThan(before);
  await expect(overview(page).getByRole("region", { name: "Sites" })).toBeVisible();
  await expect(marker(page, "P-07", "Low danger")).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test("@V1-A20 when a forecast finishes, the list and map refresh without a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const next = "71829304-5e7f-4091-8c2d-4e5f60718294";
  const fresh = { ...ranking, forecast_run_id: next, rows: [
    { ...ranking.rows[1], rank: 1, band: "high" as const, score_ratio: "0.70" }, { ...ranking.rows[0], rank: 2 },
  ] };
  let ran = false;
  await open(page, {
    [`GET networks/${network.id}/forecasts`]: () => runsOf(ran ? next : ranking.forecast_run_id),
    [`POST networks/${network.id}/forecasts`]: () => { ran = true; return { status: 202, body: accepted }; },
    [`GET jobs/${accepted.job_id}`]: job("SUCCEEDED"),
    [`GET networks/${network.id}/danger`]: (call) => ({ body: call.query.get("forecast_run_id") === next ? fresh : ranking }),
  });
  await expect(marker(page, "P-07", "Low danger")).toBeVisible();
  await page.evaluate(() => { (window as unknown as { samePage: boolean }).samePage = true; });
  await bar(page).getByRole("button", { name: "Run forecast" }).click();
  await expect(marker(page, "P-07", "High danger")).toBeVisible();
  await expect(overview(page).getByRole("list", { name: "Needs attention" }).getByRole("button", { name: /^Eastside Pantry,/ })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { samePage?: boolean }).samePage), "no page reload").toBe(true);
});

test("@V1-A20 List | Table: the table replaces the list and map, and a site's name opens its panel", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const view = overview(page).getByRole("group", { name: "Ranking view" });
  await view.getByRole("button", { name: "Table", exact: true }).click();
  await expect(view.getByRole("button", { name: "Table", exact: true })).toHaveAttribute("aria-pressed", "true");
  const table = overview(page).getByRole("table", { name: /Danger ranking/ });
  await expect(table.getByRole("columnheader")).toHaveText(["Location", "Rank", "Band", "Score", "Driving product", "Units (that product)", "First deficit"]);
  await expect(map(page)).toHaveCount(0);
  await expect(overview(page).getByRole("region", { name: "Sites" })).toHaveCount(0);
  const name = table.getByRole("button", { name: "Archer Road Pantry (P-12)", exact: true });
  await name.click();
  const panel = page.getByRole("region", { name: "Site panel · Archer Road Pantry" });
  await expect(panel.getByRole("heading", { name: "Archer Road Pantry" })).toBeFocused();
  await expect(map(page)).toBeVisible();
  // Back returns to the table it came from, with focus on that name.
  await panel.getByRole("button", { name: "Back to list" }).click();
  await expect(name).toBeFocused();
  await expect(view.getByRole("button", { name: "Table", exact: true })).toHaveAttribute("aria-pressed", "true");
});

for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
  test(`@V1-A20 at ${width}x${height} the first row and the whole map show without scrolling, the map beside the list`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const first = overview(page).getByRole("list", { name: "Needs attention" }).getByRole("listitem").first();
    await expect(first).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const row = (await first.boundingBox())!;
    expect(row.y + row.height, "first row in the first view").toBeLessThanOrEqual(height);
    const box = (await map(page).boundingBox())!;
    expect(box.y, "map top in view").toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, "map bottom in view").toBeLessThanOrEqual(height);
    expect(box.x + box.width, "map right edge in view").toBeLessThanOrEqual(width);
    // The map is the big part of the screen (spec §4.1), to the right of the list.
    expect(box.width).toBeGreaterThan(width / 2);
    expect(box.height).toBeGreaterThan(height / 2);
    const list = (await overview(page).getByRole("region", { name: "Sites" }).boundingBox())!;
    expect(list.x + list.width).toBeLessThanOrEqual(box.x);
  });
}

test("@V1-A20 at 390x844 the list comes first, then the map, with no horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const list = overview(page).getByRole("region", { name: "Sites" });
  await expect(list).toBeVisible();
  await expect(map(page)).toBeVisible();
  const l = (await list.boundingBox())!;
  const m = (await map(page).boundingBox())!;
  expect(l.y + l.height, "the list ends above the map").toBeLessThanOrEqual(m.y);
  expect(m.x + m.width).toBeLessThanOrEqual(390);
  // The context bar has no room for Run forecast's status here, so the control sits in the page, above the list.
  await expect(overview(page).getByRole("button", { name: "Run forecast" })).toBeVisible();
  await expect(overview(page).getByText("Forecast run Nov 6, 2026 · next 7 days", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
