// covers: V1-A20
import { expect, test, type Locator, type Page } from "@playwright/test";
import { BASE, example, mockV1, publishedRun } from "./v1-mocks";

// Mocked against packages/contracts/examples/v1 (DangerRanking, NetworkList, LocationList): proves the map's
// behavior, not the connected app. Two extra pantries sit 0.0005° apart, so they cluster at the first view.
const ranking = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const locations = example("LocationList");
const pantry = locations.locations.find((l) => l.location_id === "P-07")!;
locations.locations.push(
  { ...pantry, location_id: "P-20", name: "Northgate Pantry", latitude: "29.700000", longitude: "-82.300000" },
  { ...pantry, location_id: "P-21", name: "Northgate Annex", latitude: "29.700500", longitude: "-82.300500" },
);
ranking.rows.push(
  { ...ranking.rows[0], location_id: "P-20", rank: 3 },
  { ...ranking.rows[1], location_id: "P-21", rank: 4, band: "medium", score_ratio: "0.30" },
);
const names = Object.fromEntries(locations.locations.map((l) => [l.location_id, `${l.name} (${l.location_id})`]));

async function open(page: Page) {
  await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: ranking },
    [`GET networks/${network.id}/locations`]: { body: locations },
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  await expect(map.getByRole("button", { name: `${names["P-07"]}, Low danger` })).toBeVisible();
  return map;
}

const box = async (locator: Locator) => (await locator.boundingBox())!;

// W5A-11 N1: a see-through control let a city name show through it in dark mode.
for (const colorScheme of ["light", "dark"] as const) {
  test(`@V1-A20 the map's zoom, Fit all and Layers buttons are opaque in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const map = await open(page);
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(colorScheme === "dark");
    for (const name of ["Zoom in", "Zoom out", "Fit all", "Layers"]) {
      const alpha = await map.getByRole("button", { name, exact: true }).evaluate((el) => {
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.fillStyle = getComputedStyle(el).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return ctx.getImageData(0, 0, 1, 1).data[3];
      });
      expect(alpha, `${name} has an opaque background`).toBe(255);
    }
  });
}

test("@V1-A20 the map region is named and has zoom, Fit all and Layers controls", async ({ page }) => {
  const map = await open(page);
  for (const name of ["Zoom in", "Zoom out", "Fit all", "Layers"]) await expect(map.getByRole("button", { name, exact: true })).toBeVisible();
  // P-12 has no coordinates: it is counted on the map, never placed at a guessed point.
  await expect(map.getByText("1 not on the map (no coordinates)")).toBeVisible();
  await expect(map.getByRole("button", { name: /Archer Road Pantry/ })).toHaveCount(0);
  // Layers holds the "All supply routes" switch (W5A-07, atlas-routes.spec.ts).
  await map.getByRole("button", { name: "Layers" }).click();
  await expect(map.getByRole("button", { name: "Layers" })).toHaveAttribute("aria-expanded", "true");
  await expect(map.getByRole("checkbox", { name: "All supply routes" })).toBeEnabled();
});

test("@V1-A20 with the map focused, arrow keys pan, + and - zoom, and Fit all restores the first view", async ({ page }) => {
  const map = await open(page);
  const east = map.getByRole("button", { name: `${names["P-07"]}, Low danger` });
  const hub = map.getByRole("button", { name: `${names["H-1"]}, not ranked` });
  const first = { east: await box(east), hub: await box(hub) };
  const view = map.getByRole("group", { name: /^Map view/ });
  await view.focus();
  await expect(view).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await box(east)).x).toBeLessThan(first.east.x - 10);
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await box(east)).y).toBeLessThan(first.east.y - 10);
  const spread = async () => { const [a, b] = [await box(east), await box(hub)]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const before = await spread();
  await page.keyboard.press("+");
  await expect.poll(spread).toBeGreaterThan(before * 1.2);
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  await expect.poll(spread).toBeLessThan(before * 0.95);
  await map.getByRole("button", { name: "Fit all" }).click();
  for (const [marker, start] of [[east, first.east], [hub, first.hub]] as const) {
    await expect.poll(async () => { const b = await box(marker); return Math.abs(b.x - start.x) + Math.abs(b.y - start.y); }).toBeLessThan(1);
  }
});

test("@V1-A20 a marker is named by site and band; a cluster by count and worst band, and activating it zooms until it splits", async ({ page }) => {
  const map = await open(page);
  await expect(map.getByRole("button", { name: `${names["H-1"]}, not ranked` })).toBeVisible();
  const cluster = map.getByRole("button", { name: "2 sites, worst: High danger" });
  await expect(cluster).toBeVisible();
  const north = map.getByRole("button", { name: `${names["P-20"]}, High danger` });
  const annex = map.getByRole("button", { name: `${names["P-21"]}, Medium danger` });
  await expect(north).toHaveCount(0);
  await expect(annex).toHaveCount(0);
  await cluster.click();
  await expect(cluster).toHaveCount(0);
  await expect(north).toBeVisible();
  await expect(annex).toBeVisible();
  // Split markers overlap by no more than half their size.
  const [a, b] = [await box(north), await box(annex)];
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.width / 2);
});

test("@V1-A20 no request leaves the app's origin while the map loads", async ({ page }) => {
  const foreign: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).origin !== new URL(BASE).origin) foreign.push(request.url()); });
  const map = await open(page);
  // The bundled basemap has drawn its land.
  await expect(map.locator("[data-layer='land'] path").first()).toBeAttached();
  await page.waitForLoadState("networkidle");
  expect(foreign).toEqual([]);
});
