// covers: V1-A13, V1-A20
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./a11y";
import { envelope, example, mockV1, publishedRun } from "./v1-mocks";

// Mocked against packages/contracts/examples/v1 (DangerRanking, NetworkList, LocationList, LocationProjection):
// proves UI behavior, not the connected app. The forecast run is the network's newest published run (W4-02).
// The projection route is a 501 stub until W3-F05; only P-12 has an example projection.
const ranking = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const names = Object.fromEntries(example("LocationList").locations.map((l) => [l.location_id, `${l.name} (${l.location_id})`]));
const siteName = Object.fromEntries(example("LocationList").locations.map((l) => [l.location_id, l.name]));
/** A site's row in the list view (W5A-05): a button named "<site name>, <band>. <subtitle>". */
const siteRow = (page: Page, id: string) => page.getByRole("region", { name: "Sites" }).getByRole("button", { name: new RegExp(`^${siteName[id] ?? id},`) });
/** W5A-06: a row or marker opens the site panel in the list's column; its "Site details" opens the per-product inspector. */
const panelOf = (page: Page, id: string) => page.getByRole("region", { name: `Site panel · ${siteName[id]}` });
async function openDetails(page: Page, id: string) {
  await siteRow(page, id).click();
  await panelOf(page, id).getByRole("button", { name: "Site details" }).click();
}

async function open(page: Page, served = ranking, extra: Parameters<typeof mockV1>[1] = {}, net = network) {
  const calls = await mockV1(page, {
    ...extra,
    "GET networks": { body: { networks: [net] } },
    ...publishedRun(net, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: (call) => call.query.get("forecast_run_id") === ranking.forecast_run_id
      ? { body: served } : { status: 404, body: { error: { code: "NOT_FOUND", message: "not found", details: {} } } },
    [`GET networks/${network.id}/locations`]: { body: example("LocationList") },
    ...extra,
    [`GET networks/${network.id}/projection`]: (call) =>
      call.query.get("forecast_run_id") === ranking.forecast_run_id && call.query.get("location_id") === "P-12"
        ? { body: example("LocationProjection") } : { status: 404, body: envelope("NOT_FOUND") },
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  return calls;
}

test("@V1-A13 table alternative lists the same ranking", async ({ page }) => {
  await open(page);
  const section = page.getByRole("region", { name: `Overview · ${network.name}` });
  const sites = section.getByRole("region", { name: "Sites" });
  const collapsed = sites.getByRole("button", { expanded: false });
  await expect(collapsed).toHaveCount(2); // OK and Not ranked; also waits for the list to render
  while (await collapsed.count()) await collapsed.first().click();
  // Every location is a row; the ranked ones come first, in rank order (groups follow the bands), then Not ranked.
  const list = sites.getByRole("listitem");
  await expect(list).toHaveCount(example("LocationList").locations.length);
  const listed = (await list.getByRole("button").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")!.split(",")[0]))).slice(0, ranking.rows.length);
  expect(listed).toEqual(ranking.rows.map((r) => siteName[r.location_id]));
  await section.getByRole("button", { name: "Table", exact: true }).click();
  await expect(section.getByRole("button", { name: "Table", exact: true })).toHaveAttribute("aria-pressed", "true");
  const rows = section.getByRole("table", { name: /Danger ranking/ }).locator("tbody tr");
  await expect(rows).toHaveCount(ranking.rows.length);
  expect(await rows.evaluateAll((trs) => trs.map((tr) => tr.querySelector("td")!.textContent))).toEqual(ranking.rows.map((r) => names[r.location_id]));
});

test("@V1-A13 selecting a row opens the site panel, and Site details the site inspector", async ({ page }) => {
  const calls = await open(page);
  await openDetails(page, "P-12");
  const inspector = page.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  await expect(inspector.getByRole("heading", { name: "Archer Road Pantry" })).toBeFocused();
  await expect(inspector.getByRole("table", { name: "WATER-24 in cases" })).toBeVisible();
  await expect(inspector.getByRole("table", { name: "RICE-5 in bags" })).toBeVisible();
  await expect(inspector.getByRole("table", { name: "WATER-24 in cases" }).getByRole("row", { name: /Nov 10/ })).toContainText("unknown");
  await expect(inspector).not.toContainText(/total/i);
  // The dev server's StrictMode mounts effects twice, so count only what was asked for, not how often.
  const asked = calls.filter((c) => c.path.endsWith("/projection")).map((c) => Object.fromEntries(c.query));
  expect(asked.length).toBeGreaterThan(0);
  for (const query of asked) expect(query).toEqual({ forecast_run_id: ranking.forecast_run_id, location_id: "P-12" });
  await inspector.getByRole("button", { name: "Close inspector" }).click();
  await expect(inspector).toHaveCount(0);
  await expect(panelOf(page, "P-12").getByRole("button", { name: "Site details" })).toBeFocused();
  await panelOf(page, "P-12").getByRole("button", { name: "Back to list" }).click();
  await expect(siteRow(page, "P-12")).toBeFocused();
});

test("@V1-A13 locations are placed by their coordinates, and one without coordinates is listed, not guessed", async ({ page }) => {
  await open(page);
  const section = page.getByRole("region", { name: `Overview · ${network.name}` });
  const map = section.getByRole("region", { name: `Map of ${network.name}` });
  // Every placed location is a marker named "<site>, <band>"; the map's other buttons are its controls.
  await expect(map.getByRole("button", { name: /, (not ranked|\w+ danger)$/ })).toHaveCount(2);
  const hub = (await map.getByRole("button", { name: `${names["H-1"]}, not ranked` }).boundingBox())!;
  const east = (await map.getByRole("button", { name: `${names["P-07"]}, Low danger` }).boundingBox())!;
  expect(hub.x).toBeLessThan(east.x);
  expect(hub.y).toBeGreaterThan(east.y);
  await expect(siteRow(page, "P-12")).toContainText("Not on the map");
  await expect(map.getByText("1 not on the map (no coordinates)")).toBeVisible();
  // The table view (it replaces the list and map, W5A-08) names it under the table.
  await section.getByRole("button", { name: "Table", exact: true }).click();
  await expect(section.getByRole("list", { name: "Not on the map (no coordinates)" })).toHaveText(names["P-12"]);
  // The table's name opens the site panel beside the map; its Site details opens the inspector, which says the same.
  await section.getByRole("table", { name: /Danger ranking/ }).getByRole("button", { name: names["P-07"], exact: true }).click();
  await expect(panelOf(page, "P-07").getByRole("alert")).toHaveText(/Projection unavailable \(not found\)\./);
  await panelOf(page, "P-07").getByRole("button", { name: "Site details" }).click();
  const inspector = page.getByRole("region", { name: "Site inspector · Eastside Pantry" });
  await expect(inspector.getByRole("alert")).toHaveText(/Projection unavailable \(not found\)\./);
  // The list view: the marker opens the site panel too.
  await panelOf(page, "P-07").getByRole("button", { name: "Back to list" }).click();
  await section.getByRole("button", { name: "List", exact: true }).click();
  await map.getByRole("button", { name: `${names["P-07"]}, Low danger` }).click();
  await expect(panelOf(page, "P-07").getByRole("alert")).toHaveText(/Projection unavailable \(not found\)\./);
});

for (const [width, height] of [[1440, 900], [1280, 720], [390, 844]] as const) {
  test(`@V1-A20 axe clean at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const section = page.getByRole("region", { name: `Overview · ${network.name}` });
    await expect(section.getByRole("region", { name: "Sites" })).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo, `atlas ranking list ${width}`);
    await siteRow(page, "P-12").click();
    await expect(panelOf(page, "P-12").getByRole("figure")).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo, `atlas site panel ${width}`);
    await panelOf(page, "P-12").getByRole("button", { name: "Site details" }).click();
    await expect(page.getByRole("table", { name: "WATER-24 in cases" })).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo, `atlas inspector ${width}`);
    await section.getByRole("button", { name: "Table", exact: true }).click();
    await expectNoSeriousA11yViolations(page, testInfo, `atlas ranking table ${width}`);
    // Keyboard: the view toggle is reachable and operable.
    await section.getByRole("button", { name: "List", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(section.getByRole("button", { name: "List", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

// W5-UI02.5 (W4-03 ux-critic #5): the Overview's first view. Five ranked rows, so #3 is a real third row.
// W5A-05: ranks #1–#3 are high, so all three are rows of the open "Needs attention" group (Watch and OK start collapsed).
function fiveRows(mode: "PANTRY" | "RETAIL" = "PANTRY") {
  const served = example("DangerRanking");
  served.mode = mode;
  const [high, low] = served.rows;
  served.rows = [high, ...[2, 3].map((rank) => ({ ...high, location_id: `P-9${rank}`, rank })), { ...low, rank: 4 }, { ...low, location_id: "P-95", rank: 5 }];
  // Retail from sales history is the longest line: the reason and the sales basis (W5-UI04) on every row.
  if (mode === "RETAIL") served.rows = served.rows.map((row) => ({ ...row, basis: "sales" as const }));
  return served;
}

// The presenter's view after a run, as on the connected stack (W5 v1-after evidence): the "Forecast finished" status
// under the header (a sample network's long name pushes it below the header) and, for Retail, a DC on #1 whose row
// carries the DC note.
const SAMPLE_NAME = { PANTRY: "Sample Pantry Network (North Central Florida)", RETAIL: "Heronfield Market — sample retail network" } as const;
const accepted = example("ForecastAccepted");
function presenterRun(mode: "PANTRY" | "RETAIL") {
  const locations = example("LocationList");
  if (mode === "RETAIL") locations.locations = locations.locations.map((l) => (l.location_id === "P-12" ? { ...l, role: "distribution_center" as const } : l));
  return {
    [`POST networks/${network.id}/forecasts`]: { status: 202, body: accepted },
    [`GET jobs/${accepted.job_id}`]: { body: { job_id: accepted.job_id, current_attempt_id: accepted.attempt_id, state: "SUCCEEDED", attempts: [] } },
    [`GET networks/${network.id}/locations`]: { body: locations },
  };
}

for (const [width, height, mode] of [[1440, 900, "PANTRY"], [1280, 720, "PANTRY"], [1440, 900, "RETAIL"], [1280, 720, "RETAIL"]] as const) {
  test(`@V1-A20 ranks #1–#3 show without scrolling at ${width}x${height} (${mode}), after a presenter's run`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const served = fiveRows(mode);
    if (mode === "RETAIL") served.rows[0] = { ...served.rows[0], reason: "expiry" };
    await open(page, served, presenterRun(mode), { ...network, name: SAMPLE_NAME[mode] });
    await page.getByRole("group", { name: "Presenter controls" }).getByRole("button", { name: "Run forecast" }).click();
    await expect(page.getByText("Forecast finished. The views below use the new run.")).toBeVisible();
    const items = page.getByRole("list", { name: "Needs attention" }).getByRole("listitem");
    await expect(items).toHaveCount(3);
    // The list row is one line (L2); the DC note stays in the table view (danger-ranking.test.tsx).
    if (mode === "RETAIL") await expect(items.first()).toContainText("WATER-24 · 55 cases expiring over the next 7 days, from Nov 8");
    await page.evaluate(() => window.scrollTo(0, 0));
    // At least 24 px under #3, so a small change in copy or data doesn't push it out of the first view.
    for (const i of [0, 1, 2]) {
      const box = (await items.nth(i).boundingBox())!;
      expect(box.y + box.height, `rank #${i + 1} ends 24 px inside the first view`).toBeLessThanOrEqual(height - 24);
    }
    // W5A-08: the map fills the screen beside the list, wholly in the first view, with its caption and legend under it.
    const map = (await page.getByRole("region", { name: /^Map of / }).boundingBox())!;
    const caption = (await page.getByText(/^Placed from each location/).boundingBox())!;
    expect(map.y + map.height, "the whole map in the first view").toBeLessThanOrEqual(height);
    expect(caption.y, "caption under the map").toBeGreaterThanOrEqual(map.y + map.height);
  });
}

// ux-critic (wave end): with the inspector open, the column beside the map was squeezed and its text ran under the
// inspector, cut mid-word. The legend then sits under the map, inside the ranking column.
test("@V1-A20 with the inspector open at 1440x900, no legend text overflows its box", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const section = page.getByRole("region", { name: `Overview · ${network.name}` });
  await openDetails(page, "P-12");
  const inspector = page.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  await expect(inspector).toBeVisible();
  const legend = section.getByRole("list", { name: "Danger bands" }).locator("..");
  const overflow = await legend.evaluate((box) => {
    const outer = box.getBoundingClientRect();
    return [box, ...box.querySelectorAll("*")].filter((el) => {
      const r = el.getBoundingClientRect();
      return el.scrollWidth > el.clientWidth + 1 || r.left < outer.left - 1 || r.right > outer.right + 1;
    }).map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`);
  });
  expect(overflow, "legend elements wider than their box").toEqual([]);
  const legendBox = (await legend.boundingBox())!;
  const inspectorBox = (await inspector.boundingBox())!;
  expect(legendBox.x + legendBox.width, "legend clear of the inspector").toBeLessThanOrEqual(inspectorBox.x);
  expect(legendBox.width, "legend keeps a readable width").toBeGreaterThanOrEqual(320);
});

test("@V1-A20 Run forecast sits outside the ranking, labeled for presenters", async ({ page }) => {
  await open(page);
  const section = page.getByRole("region", { name: `Overview · ${network.name}` });
  await expect(section.getByRole("region", { name: "Sites" })).toBeVisible();
  await expect(section.getByRole("button", { name: "Run forecast" })).toHaveCount(0);
  // W5A-08: in the context bar (spec §4.6), in a group named for presenters.
  const controls = page.getByRole("banner").getByRole("group", { name: "Presenter controls" });
  await expect(controls.getByRole("button", { name: "Run forecast" })).toBeVisible();
});

test("@V1-A20 a focused map marker shows its site name", async ({ page }) => {
  await open(page);
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  const marker = map.getByRole("button", { name: `${names["P-07"]}, Low danger` });
  const name = map.getByText(names["P-07"], { exact: true });
  await expect(name).toBeHidden();
  await marker.focus();
  await expect(name).toBeVisible();
});

test("@V1-A20 Escape closes the live inspector, then the site panel, and returns focus to each opener", async ({ page }) => {
  await open(page);
  const opener = siteRow(page, "P-12");
  await openDetails(page, "P-12");
  const inspector = page.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  await expect(inspector.getByRole("table", { name: "WATER-24 in cases" })).toBeVisible();
  await inspector.getByRole("table", { name: "WATER-24 in cases" }).click(); // focus elsewhere in the inspector
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(panelOf(page, "P-12").getByRole("button", { name: "Site details" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panelOf(page, "P-12")).toHaveCount(0);
  await expect(opener).toBeFocused();

  const marker = page.getByRole("region", { name: `Map of ${network.name}` }).getByRole("button", { name: `${names["P-07"]}, Low danger` });
  await marker.click();
  await expect(panelOf(page, "P-07")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panelOf(page, "P-07")).toHaveCount(0);
  await expect(marker).toBeFocused();
});
