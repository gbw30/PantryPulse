// covers: V1-A13, V1-A20
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./a11y";
import { MOTION, recordMotion, started } from "./motion";
import { envelope, example, mockV1, publishedRun } from "./v1-mocks";

// W5A-06, the site panel (spec §4.2, §4.3, §4.12, §4.14). Mocked against packages/contracts/examples/v1 (DangerRanking,
// NetworkList, LocationList, LocationProjection), cloned to reach one site per group: proves UI behavior, not the
// connected app.
const base = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === base.network_id)!;
const [archer, eastside] = base.rows; // P-12 (WATER-24, no coordinates) and P-07
const ranking = { ...base, rows: [
  { ...archer, location_id: "P-21", rank: 1, driving_product_id: "ICECRM", driving_units: 18, unit: "each", first_deficit_date: "2026-11-09", basis: "sales" as const },
  { ...archer, rank: 2 },
  { ...archer, location_id: "P-20", rank: 3, band: "medium" as const, score_ratio: "0.30", driving_product_id: "BEANS", driving_units: 9, unit: "can", first_deficit_date: "2026-11-10" },
  { ...eastside, rank: 4 },
] };
const locations = example("LocationList");
const [hub] = locations.locations; // H-1, a hub with coordinates: not ranked
locations.locations.push(
  { ...hub, location_id: "P-20", name: "Southgate Pantry", role: "pantry", latitude: "29.620000", longitude: "-82.370000" },
  { ...hub, location_id: "P-21", name: "Westgate Pantry", role: "pantry", latitude: "29.700000", longitude: "-82.400000" },
);
const name = Object.fromEntries(locations.locations.map((l) => [l.location_id, l.name]));

// P-12: the example projection (WATER-24 unmet 0, 5, 11, null, 13, 12, 15 cases; RICE-5 never short).
// P-21: ICECRM on a sales basis, with MILK-WH also short.
const archerProjection = example("LocationProjection");
const [water] = archerProjection.products;
const westgateProjection = { ...archerProjection, location_id: "P-21", products: [
  { ...water, product_id: "ICECRM", unit: "each", basis: "sales" as const, unmet: [0, 0, 6, 6, 6, 0, 0] },
  { ...water, product_id: "MILK-WH", unit: "each", unmet: [10, 20, null, 18, 0, 0, 0] },
] };
const PROJECTIONS: Record<string, unknown> = { "P-12": archerProjection, "P-21": westgateProjection };
const COMPARISON = { comparisonId: "0d9c8b7a-6f5e-4d3c-8b2a-190817263544", method: "EGP_PI_INSPIRED" };

async function open(page: Page, { served = ranking, places = locations, remembered = null as Record<string, unknown> | null, reduce = true, projections = PROJECTIONS } = {}) {
  await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, served.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: served },
    [`GET networks/${network.id}/locations`]: { body: places },
    [`GET networks/${network.id}/projection`]: (call) => {
      const body = projections[call.query.get("location_id")!];
      return body ? { body } : { status: 404, body: envelope("NOT_FOUND") };
    },
  });
  if (remembered) await page.addInitScript((value) => window.localStorage.setItem("pantrypulse.last-comparison", value), JSON.stringify(remembered));
  await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
  await page.goto("/overview");
  const sites = page.getByRole("region", { name: "Sites" });
  await expect(sites).toBeVisible();
  return sites;
}
const row = (page: Page, id: string) => page.getByRole("region", { name: "Sites" }).getByRole("button", { name: new RegExp(`^${name[id]},`) });
const panelOf = (page: Page, id: string) => page.getByRole("region", { name: `Site panel · ${name[id]}` });
const marker = (page: Page, id: string, band: string) => page.getByRole("region", { name: `Map of ${network.name}` }).getByRole("button", { name: `${name[id]} (${id}), ${band}` });

test("@V1-A13 activating a row replaces the list with the site panel: band, story, a 7-day projection chart and its table", async ({ page }) => {
  const sites = await open(page);
  await row(page, "P-12").click();
  const panel = panelOf(page, "P-12");
  await expect(sites).toBeHidden();
  await expect(panel.getByRole("button", { name: "Back to list" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: name["P-12"], exact: true })).toBeVisible();
  await expect(panel.getByText("High danger", { exact: true })).toBeVisible();
  await expect(panel.locator("svg[data-band-shape]").first()).toHaveAttribute("data-band-shape", "diamond");
  await expect(panel.getByText(`${name["P-12"]} will be 55 cases short of WATER-24 over the next 7 days, starting Nov 8.`)).toBeVisible();
  await expect(panel.getByText("Not on the map")).toBeVisible();
  const chart = panel.getByRole("figure");
  await expect(chart.locator("figcaption")).toContainText("WATER-24");
  await expect(chart.locator("figcaption")).toContainText("cases");
  await expect(chart.locator("figcaption")).toContainText("projection");
  await expect(chart.locator("[data-day]")).not.toHaveCount(0);
  await panel.getByRole("button", { name: "Show as table" }).click();
  const table = panel.getByRole("table");
  await expect(table).toBeVisible();
  await expect(chart.locator("[data-day]")).toHaveCount(0);
  await expect(table.locator("tbody tr")).toHaveCount(7);
  expect(await table.locator("tbody td").allTextContents()).toEqual(["0", "5", "11", "no data", "13", "12", "15"]);
  await expect(panel).not.toContainText(/total/i);
});

test("@V1-A13 a null day is a gap labelled no data in the chart and no data in the table, never 0 (Review Focus 3)", async ({ page }) => {
  await open(page);
  await row(page, "P-12").click();
  const chart = panelOf(page, "P-12").getByRole("figure");
  await expect(chart.locator('[data-day="2026-11-09"]')).toHaveCount(1); // 11 cases
  await expect(chart.locator('[data-day="2026-11-10"]')).toHaveCount(0); // null: no bar
  await expect(chart.getByText("no data")).toBeVisible();
  await expect(chart.locator("div[role=img]")).toHaveAccessibleName(/Nov 10: no data/);
  await panelOf(page, "P-12").getByRole("button", { name: "Show as table" }).click();
  await expect(panelOf(page, "P-12").getByRole("row", { name: /Nov 10/ })).toContainText("no data");
});

test("@V1-A13 a sales-basis row shows the sales label, and other at-risk products keep their own units", async ({ page }) => {
  await open(page);
  await row(page, "P-21").click();
  const panel = panelOf(page, "P-21");
  await expect(panel).toContainText("Basis: sales (undercounts demand when shelves were empty)");
  await expect(panel.getByRole("list", { name: "Other products at risk" })).toHaveText(/^MILK-WH\s*48 each short \(2 days no data\)$/); // a null unmet day and a null expiring day
  await expect(panel.getByRole("link", { name: "Plan transfers in Scenario Lab" })).toHaveAttribute("href", "/scenarios");
});

test("@V1-A13 a Retail DC panel keeps the DC note", async ({ page }) => {
  const places = structuredClone(locations);
  places.locations = places.locations.map((l) => (l.location_id === "P-12" ? { ...l, role: "distribution_center" as const } : l));
  const served = { ...ranking, mode: "RETAIL" as const, rows: ranking.rows.map((r) => (r.location_id === "P-12" ? { ...r, reason: "expiry" as const } : r)) };
  const none = water.dates.map(() => null), zero = water.dates.map(() => 0);
  const center = { ...archerProjection, products: [water,
    { ...water, product_id: "MILK-WH", unit: "each", unmet: none, expiring_unsold: [0, 596, 0, 0, 0, 0, 0] },
    { ...water, product_id: "RICE-5", unit: "bag", unmet: none, expiring_unsold: zero }] };
  await open(page, { served, places, projections: { ...PROJECTIONS, "P-12": center } });
  await row(page, "P-12").click();
  const panel = panelOf(page, "P-12");
  // W5A-12: null sales at a DC don't apply, so they are never "no data"; a known zero expiry is one of the "more products".
  await expect(panel.getByRole("list", { name: "Other products at risk" })).toHaveText(/^MILK-WH\s*596 each expiring unsold$/);
  await expect(panel.getByRole("button", { name: "1 more product" })).toBeVisible();
  await expect(panel.getByText("55 cases of WATER-24 will expire unsold over the next 7 days, starting Nov 8.")).toBeVisible();
  await expect(panel).toContainText("A DC has no sales; stock it doesn't send out counts as expiring");
});

test("@V1-A13 Prev and Next follow the current sort, the map follows, and Back to list returns focus to the row left", async ({ page }) => {
  const sites = await open(page);
  await row(page, "P-21").click();
  let panel = panelOf(page, "P-21");
  await expect(panel.getByText("1 of 5")).toBeVisible();
  await expect(marker(page, "P-21", "High danger")).toHaveAttribute("aria-current", "true");
  await panel.getByRole("button", { name: "Next site" }).click();
  panel = panelOf(page, "P-12");
  await expect(panel.getByText("2 of 5")).toBeVisible();
  await panel.getByRole("button", { name: "Next site" }).click();
  panel = panelOf(page, "P-20");
  await expect(panel.getByText("3 of 5")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Next site" })).toBeFocused();
  await expect(marker(page, "P-20", "Medium danger")).toHaveAttribute("aria-current", "true");
  await expect(marker(page, "P-21", "High danger")).not.toHaveAttribute("aria-current", "true");
  await panel.getByRole("button", { name: "Back to list" }).click();
  await expect(sites).toBeVisible();
  await expect(row(page, "P-20")).toBeFocused(); // its Watch group opened to show it

  // Name A–Z within the groups: Archer Road, then Westgate.
  await sites.getByRole("combobox").click();
  await page.getByRole("option", { name: "Name" }).click();
  await row(page, "P-21").click();
  panel = panelOf(page, "P-21");
  await expect(panel.getByText("2 of 5")).toBeVisible();
  await panel.getByRole("button", { name: "Previous site" }).click();
  await expect(panelOf(page, "P-12").getByText("1 of 5")).toBeVisible();
  await expect(panelOf(page, "P-12").getByRole("button", { name: "Previous site" })).toBeDisabled();
});

test("@V1-A20 Prev and Next keep focus at the ends of the list and can't step past them", async ({ page }) => {
  await open(page);
  await row(page, "P-21").click();
  const panel = page.getByRole("region", { name: /^Site panel · / });
  const next = panel.getByRole("button", { name: "Next site" });
  await next.focus();
  for (const i of [2, 3, 4, 5]) {
    await page.keyboard.press("Enter");
    await expect(panel.getByText(`${i} of 5`)).toBeVisible();
  }
  await expect(next).toBeFocused(); // not dropped to the body as the last site comes up
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await expect(panel.getByText("5 of 5")).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);

  const prev = panel.getByRole("button", { name: "Previous site" });
  await prev.focus();
  for (const i of [4, 3, 2, 1]) {
    await page.keyboard.press("Enter");
    await expect(panel.getByText(`${i} of 5`)).toBeVisible();
  }
  await expect(prev).toBeFocused();
  await expect(prev).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await expect(panel.getByText("1 of 5")).toBeVisible();
  await expect(panelOf(page, "P-21")).toBeVisible();
});

test("@V1-A20 Escape returns to the list with focus on the row or the marker that opened the panel", async ({ page }) => {
  const sites = await open(page);
  await row(page, "P-12").click();
  await expect(panelOf(page, "P-12").getByRole("heading", { name: name["P-12"], exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panelOf(page, "P-12")).toHaveCount(0);
  await expect(sites).toBeVisible();
  await expect(row(page, "P-12")).toBeFocused();

  await marker(page, "P-07", "Low danger").click();
  await expect(panelOf(page, "P-07")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panelOf(page, "P-07")).toHaveCount(0);
  await expect(marker(page, "P-07", "Low danger")).toBeFocused();
});

test("@V1-A20 an open Layers menu and Site details each take their own Escape before the panel does", async ({ page }) => {
  await open(page);
  await row(page, "P-12").click();
  const panel = panelOf(page, "P-12");
  const layers = page.getByRole("region", { name: `Map of ${network.name}` }).getByRole("button", { name: "Layers" });
  await layers.click();
  await expect(page.getByRole("group", { name: "Map layers" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Map layers" })).toHaveCount(0);
  await expect(panel).toBeVisible();

  // RICE-5 is never short, so it is the one more product behind the per-product table.
  await panel.getByRole("button", { name: "1 more product" }).click();
  const inspector = page.getByRole("region", { name: `Site inspector · ${name["P-12"]}` });
  await expect(inspector.getByRole("table", { name: "RICE-5 in bags" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "1 more product" })).toBeFocused();
  await panel.getByRole("button", { name: "Site details" }).click();
  await expect(inspector.getByRole("table", { name: "WATER-24 in cases" })).toBeVisible();
  await inspector.getByRole("button", { name: "Close inspector" }).click();
  await expect(panel.getByRole("button", { name: "Site details" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("@V1-A13 a not-ranked site shows its reason in place of the story and chart; Site details still works", async ({ page }) => {
  const sites = await open(page);
  await sites.getByRole("button", { name: /^Not ranked\b/ }).click();
  await row(page, "H-1").click();
  const panel = panelOf(page, "H-1");
  await expect(panel.getByText("Not ranked", { exact: true })).toBeVisible();
  await expect(panel.getByText("Hub: no demand of its own")).toBeVisible();
  await expect(panel.getByRole("figure")).toHaveCount(0);
  await expect(panel.getByText("5 of 5")).toBeVisible();
  await panel.getByRole("button", { name: "Site details" }).click();
  await expect(page.getByRole("region", { name: `Site inspector · ${name["H-1"]}` }).getByRole("alert")).toHaveText(/Projection unavailable \(not found\)\./);
});

test("@V1-A13 See what to do opens Decisions for the comparison remembered for this network, else Scenario Lab", async ({ page }) => {
  await open(page, { remembered: { [network.id]: COMPARISON } });
  await row(page, "P-12").click();
  await expect(panelOf(page, "P-12").getByRole("link", { name: "See what to do" }))
    .toHaveAttribute("href", `/decisions?comparison_id=${COMPARISON.comparisonId}&method=${COMPARISON.method}`);
});

test("@V1-A13 See what to do falls back to Scenario Lab when the remembered comparison is another network's", async ({ page }) => {
  await open(page, { remembered: { "2f6e1d0c-9b8a-4765-8432-10fedcba9876": COMPARISON } });
  await row(page, "P-12").click();
  await expect(panelOf(page, "P-12").getByRole("link", { name: "Plan transfers in Scenario Lab" })).toHaveAttribute("href", "/scenarios");
  await expect(panelOf(page, "P-12").getByRole("link", { name: "See what to do" })).toHaveCount(0);
});

test("@V1-A20 the panel slides in with motion allowed, and appears without a transform under reduced motion", async ({ page }) => {
  await recordMotion(page);
  await open(page, { reduce: false });
  await row(page, "P-12").click();
  await expect(panelOf(page, "P-12")).toBeVisible();
  const slide = (await started(page)).filter((a) => a.target.includes("Site panel"));
  expect(slide.length, "the panel's entrance was recorded").toBeGreaterThan(0);
  expect(slide.every((a) => a.endMs > 0 && a.endMs <= 250)).toBe(true);
  expect(slide.some((a) => a.props.some((p) => MOTION.test(p))), "it slides with motion allowed").toBe(true);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await row(page, "P-12").click();
  await expect(panelOf(page, "P-12")).toBeVisible();
  // Instant (wave-5a Motion): no animation at all, not even a fade.
  await panelOf(page, "P-12").getByRole("button", { name: "Site details" }).click();
  await expect(page.getByRole("region", { name: `Site inspector · ${name["P-12"]}` })).toBeVisible();
  expect((await started(page)).filter((a) => /Site (panel|inspector)/.test(a.target))).toEqual([]);
});

test("@V1-A20 at 390x844 the chart's day labels keep apart, two-digit days and the no-data label included", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const late = { ...archerProjection, products: archerProjection.products.map((p) => ({ ...p, dates: p.dates.map((_, i) => `2026-11-${23 + i}`) })) };
  await open(page, { projections: { ...PROJECTIONS, "P-12": late } });
  await row(page, "P-12").click();
  const labels = panelOf(page, "P-12").getByRole("figure").locator("[data-day-label]");
  await expect(labels.filter({ hasText: "no data" })).toHaveCount(1);
  const boxes = await labels.evaluateAll((texts) => texts.map((t) => ({ text: t.textContent, ...t.getBoundingClientRect().toJSON() as DOMRect })));
  expect(boxes.length).toBeGreaterThanOrEqual(7);
  // The review's capture drew the chart narrower than this (about 270 px), where full "Nov 23" labels touched; at least 20 px
  // apart here leaves them apart there too.
  const GAP = 20; // px between labels on the same line
  const clashes = boxes.flatMap((a, i) => boxes.slice(i + 1)
    .filter((b) => a.top < b.bottom && b.top < a.bottom && a.left < b.right + GAP && b.left < a.right + GAP).map((b) => `${a.text} / ${b.text}`));
  expect(clashes, JSON.stringify(boxes.map((b) => [b.text, Math.round(b.left), Math.round(b.right)]))).toEqual([]);
  // The table keeps every full date.
  await panelOf(page, "P-12").getByRole("button", { name: "Show as table" }).click();
  await expect(panelOf(page, "P-12").getByRole("rowheader")).toHaveText(["Nov 23", "Nov 24", "Nov 25", "Nov 26", "Nov 27", "Nov 28", "Nov 29"]);
});

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`@V1-A20 the site panel is axe clean at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await row(page, "P-12").click();
    await expect(panelOf(page, "P-12").getByRole("figure")).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo, `site panel ${width}`);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
