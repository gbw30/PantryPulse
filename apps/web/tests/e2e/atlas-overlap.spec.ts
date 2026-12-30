// covers: V1-A13, V1-A20
import { expect, test, type Page } from "@playwright/test";
import { envelope, example, mockV1, publishedRun, type Schemas } from "./v1-mocks";

// W5A-09, Review Focus 1: about 100 sites in one metro area. At the default view no two single markers overlap by more
// than half their size (clusters are allowed), and every site is in the list. Mocked from packages/contracts/examples/v1
// (DangerRanking, NetworkList, LocationList), cloned to 100 sites: proves UI behavior, not the connected app.
// Every site has its own coordinate: two sites at exactly one point never split (by design), and the list reaches them.

const template = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === template.network_id)!;
const [hub, pantry] = example("LocationList").locations;
const BANDS = ["high", "medium", "low"] as const;
const SITES = 100;

// A 9 × 9 grid about 0.05° apart over ~40 × 33 km, with a small fixed jitter, and 19 more sites each ~20 m from a grid
// site: those pairs sit a pixel apart at the default view, so only clustering keeps them from overlapping.
const coords: [number, number][] = [];
for (let row = 0; row < 9; row++) for (let col = 0; col < 9; col++) {
  const jitter = (((row * 9 + col) * 7) % 5 - 2) * 0.002;
  coords.push([29.5 + row * 0.0375 + jitter, -82.55 + col * 0.05 - jitter]);
}
for (let i = 0; coords.length < SITES; i++) coords.push([coords[i * 4][0] + 0.0002, coords[i * 4][1] + 0.0002]);

const id = (i: number) => `S-${String(i + 1).padStart(3, "0")}`;
// Site 1 is a hub (not ranked); the other 99 are pantries with a ranking row, in all three bands.
const locations: Schemas["LocationList"] = { ...example("LocationList"), locations: coords.map(([lat, lon], i) => ({
  ...(i === 0 ? hub : pantry), location_id: id(i), name: `Metro Site ${i + 1}`, latitude: lat.toFixed(6), longitude: lon.toFixed(6),
})) };
const ranking: Schemas["DangerRanking"] = { ...template, rows: coords.slice(1).map((_, i) => ({
  ...template.rows[0], location_id: id(i + 1), rank: i + 1, band: BANDS[i % 3], score_ratio: (0.9 - i * 0.008).toFixed(2),
})) };

async function open(page: Page) {
  await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: ranking },
    [`GET networks/${network.id}/locations`]: { body: locations },
    [`GET networks/${network.id}/projection`]: { status: 404, body: envelope("NOT_FOUND") },
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  await expect(map.getByRole("group", { name: /^Map view/ }).getByRole("button").first()).toBeVisible();
  return map;
}

for (const [width, height] of [[1440, 900], [1280, 720], [390, 844]] as const) {
  test(`@V1-A20 100 sites in one metro area at ${width}x${height}: no two single markers overlap by more than half at the first view`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const map = await open(page);
    const markers = await map.getByRole("group", { name: /^Map view/ }).getByRole("button").evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { name: el.getAttribute("aria-label")!, x: r.x, y: r.y, w: r.width, h: r.height };
    }));
    const clusterSize = (name: string) => Number(/^(\d+) sites, worst: /.exec(name)?.[1] ?? 0);
    const singles = markers.filter((m) => clusterSize(m.name) === 0);
    // Every site is on the map once, alone or in a cluster, and the check is not vacuous.
    expect(singles.length + markers.reduce((n, m) => n + clusterSize(m.name), 0)).toBe(SITES);
    expect(singles.length).toBeGreaterThanOrEqual(2);
    const overlaps: string[] = [];
    for (let i = 0; i < singles.length; i++) for (let j = i + 1; j < singles.length; j++) {
      const [a, b] = [singles[i], singles[j]];
      const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ix > 0 && iy > 0 && ix * iy > Math.min(a.w * a.h, b.w * b.h) / 2) overlaps.push(`${a.name} / ${b.name}`);
    }
    expect(overlaps).toEqual([]);
  });
}

test("@V1-A13 100 sites in one metro area: the list holds all 100, collapsed groups included", async ({ page }) => {
  await open(page);
  const sites = page.getByRole("region", { name: "Sites" });
  // Rows in collapsed groups are in the DOM under a hidden list; count them all, once each.
  await expect(sites.getByRole("button", { expanded: false }).first()).toBeVisible();
  const ids = await sites.locator("li [data-site-id]").evaluateAll((els) => els.map((el) => el.getAttribute("data-site-id")));
  expect(ids).toHaveLength(SITES);
  expect(new Set(ids)).toEqual(new Set(locations.locations.map((l) => l.location_id)));
  // And each one is reachable: open every collapsed group, and every row is an enabled button.
  const collapsed = sites.getByRole("button", { expanded: false });
  while (await collapsed.count()) await collapsed.first().click();
  await expect(sites.getByRole("listitem").getByRole("button")).toHaveCount(SITES);
  for (const row of await sites.getByRole("listitem").getByRole("button").all()) await expect(row).toBeEnabled();
});
