// covers: V1-A13
import { expect, test, type Page } from "@playwright/test";
import { example, mockV1, publishedRun } from "./v1-mocks";

// Mocked against packages/contracts/examples/v1 (DangerRanking, NetworkList, LocationList), cloned to reach one site per
// group and one without coordinates: proves UI behavior, not the connected app.
const ranking = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const [archer, eastside] = ranking.rows; // P-12 (no coordinates) and P-07
// Served out of rank order, and named so A–Z differs from rank order.
ranking.rows = [
  { ...archer, rank: 2 },
  { ...eastside, rank: 4 },
  { ...archer, location_id: "P-21", rank: 1, driving_product_id: "ICECRM", driving_units: 18, unit: "each", first_deficit_date: "2026-11-09" },
  { ...archer, location_id: "P-20", rank: 3, band: "medium", score_ratio: "0.30", driving_product_id: "BEANS", driving_units: 9, unit: "can", first_deficit_date: "2026-11-10" },
];
const locations = example("LocationList");
const [hub] = locations.locations; // H-1, a hub with coordinates: not ranked
locations.locations.push(
  { ...hub, location_id: "P-20", name: "Southgate Pantry", role: "pantry", latitude: "29.620000", longitude: "-82.370000" },
  { ...hub, location_id: "P-21", name: "Westgate Pantry", role: "pantry", latitude: "29.700000", longitude: "-82.400000" },
);
const name = Object.fromEntries(locations.locations.map((l) => [l.location_id, l.name]));

async function open(page: Page, served = ranking) {
  await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: served },
    [`GET networks/${network.id}/locations`]: { body: locations },
    // The horizon (rows say "in 7 days") is the projection's day count; every example product has 7 days.
    [`GET networks/${network.id}/projection`]: { body: example("LocationProjection") },
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  const sites = page.getByRole("region", { name: "Sites" });
  await expect(sites).toBeVisible();
  return sites;
}

const GROUPS = [["Needs attention", "true", 2], ["Watch", "false", 1], ["OK", "false", 1], ["Not ranked", "false", 1]] as const;

test("@V1-A13 the list groups sites by band: Needs attention open, the rest collapsed with a count", async ({ page }) => {
  const sites = await open(page);
  await expect(sites.getByText("2 sites need attention", { exact: true })).toBeVisible();
  const headers = sites.getByRole("button", { name: new RegExp(`^(${GROUPS.map(([g]) => g).join("|")})\\b`) });
  await expect(headers).toHaveCount(GROUPS.length);
  for (const [i, [group, expanded, count]] of GROUPS.entries()) {
    const header = headers.nth(i);
    await expect(header).toHaveAccessibleName(new RegExp(`^${group}`));
    await expect(header).toHaveAttribute("aria-expanded", expanded);
    await expect(header).toContainText(String(count));
    await expect(sites.getByRole("list", { name: group })).toBeVisible({ visible: expanded === "true" });
  }
});

test("@V1-A13 Needs attention follows the API's rank order, with each row's band, product and first day", async ({ page }) => {
  const sites = await open(page);
  const rows = sites.getByRole("list", { name: "Needs attention" }).getByRole("button");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAccessibleName(`${name["P-21"]}, High danger. ICECRM · 18 each short over the next 7 days, from Nov 9`);
  await expect(rows.nth(1)).toHaveAccessibleName(`${name["P-12"]}, High danger. WATER-24 · 55 cases short over the next 7 days, from Nov 8. Not on the map`);
  await expect(rows.nth(0).locator("svg[data-band-shape]")).toHaveAttribute("data-band-shape", "diamond");
});

test("@V1-A13 searching a product code filters the list and dims the other markers, which stay focusable", async ({ page }) => {
  const sites = await open(page);
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  const marker = (id: string, band: string) => map.getByRole("button", { name: `${name[id]} (${id}), ${band}` });
  await expect(marker("P-07", "Low danger")).toHaveCSS("opacity", "1");
  await sites.getByRole("searchbox", { name: "Search sites or product codes" }).fill("icecrm");
  await expect(sites.getByRole("listitem")).toHaveCount(1);
  await expect(sites.getByRole("listitem")).toContainText(name["P-21"]);
  await expect(sites.getByRole("button", { name: /^Watch\b/ })).toHaveCount(0);
  await expect(marker("P-21", "High danger")).toHaveCSS("opacity", "1");
  for (const [id, band] of [["P-07", "Low danger"], ["P-20", "Medium danger"], ["H-1", "not ranked"]]) await expect(marker(id, band)).toHaveCSS("opacity", "0.35");
  await marker("P-07", "Low danger").focus();
  await expect(marker("P-07", "Low danger")).toBeFocused();
  await sites.getByRole("searchbox", { name: "Search sites or product codes" }).fill("");
  await expect(marker("P-07", "Low danger")).toHaveCSS("opacity", "1");
});

test("@V1-A13 a site without coordinates is in the list with Not on the map", async ({ page }) => {
  const sites = await open(page);
  const row = sites.getByRole("button", { name: new RegExp(`^${name["P-12"]},`) });
  await expect(row).toContainText("Not on the map");
  await expect(sites.getByRole("button", { name: new RegExp(`^${name["P-21"]},`) })).not.toContainText("Not on the map");
  await row.click();
  await expect(page.getByRole("region", { name: `Site panel · ${name["P-12"]}` })).toBeVisible();
});

test("@V1-A13 at 1280x720 each row's subtitle takes at most two lines in the 23rem column, the longest form included, and never splits its date", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  // The longest form: an expiry row, a long product code and a four-digit quantity in a plural unit. The other row just
  // overflows one line, where a plain wrap leaves "Nov" and its day on different lines.
  const served = { ...ranking, mode: "RETAIL" as const, rows: ranking.rows.map((r) => (r.location_id === "P-21"
    ? { ...r, reason: "expiry" as const, driving_product_id: "BEEF-GR-80", driving_units: 1200, unit: "lb" }
    : r.location_id === "P-12" ? { ...r, driving_product_id: "ICECRM", driving_units: 18, unit: "each" } : r)) };
  const sites = await open(page, served);
  const rows = sites.getByRole("list", { name: "Needs attention" }).getByRole("button");
  await expect(rows.first()).toContainText("BEEF-GR-80 · 1,200 lbs expiring over the next 7 days, from Nov 9");
  const lines = await rows.evaluateAll((buttons) => buttons.map((b) => {
    const subtitle = b.querySelector(":scope > span:last-child > span:last-child") as HTMLElement;
    const text = subtitle.firstChild!, date = document.createRange();
    date.setStart(text, text.textContent!.search(/[A-Z][a-z]{2} \d+$/));
    date.setEnd(text, text.textContent!.length);
    return { lines: Math.round(subtitle.getBoundingClientRect().height / parseFloat(getComputedStyle(subtitle).lineHeight)), dateLines: date.getClientRects().length };
  }));
  expect(lines).toEqual([{ lines: 2, dateLines: 1 }, { lines: 2, dateLines: 1 }]);
});

test("@V1-A13 every location is reachable from the list", async ({ page }) => {
  const sites = await open(page);
  const collapsed = sites.getByRole("button", { expanded: false });
  await expect(collapsed).toHaveCount(3);
  while (await collapsed.count()) await collapsed.first().click();
  await expect(sites.getByRole("listitem").getByRole("button")).toHaveCount(locations.locations.length);
  await expect(sites.getByRole("list", { name: "Not ranked" }).getByRole("button")).toHaveAccessibleName(`${name["H-1"]}, Not ranked. Hub: no demand of its own`);
  await sites.getByRole("button", { name: new RegExp(`^${name["H-1"]},`) }).click();
  await expect(page.getByRole("region", { name: `Site panel · ${name["H-1"]}` })).toBeVisible();
});
