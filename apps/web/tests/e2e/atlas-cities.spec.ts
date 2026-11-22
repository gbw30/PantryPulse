// covers: V1-A20
import { expect, test } from "@playwright/test";
import { envelope, example, mockV1, publishedRun, type Schemas } from "./v1-mocks";

// W5A-10a M3, spec §4.7: the default view names a few cities, and a name never covers a marker. The nine sites are the
// Pantry sample's (apps/api/app/services/samples/pantry.py), each on its town's centre, so Gainesville and Ocala sit
// under markers. Mocked from packages/contracts/examples/v1 (DangerRanking, NetworkList, LocationList): proves UI
// behavior, not the connected app.
const template = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === template.network_id)!;
const [hub, pantry] = example("LocationList").locations;
const SITES: [string, string, string, string][] = [
  ["H01", "Gainesville", "29.65", "-82.32"], ["P01", "Ocala", "29.19", "-82.14"], ["P02", "Lake City", "30.19", "-82.64"],
  ["P03", "Palatka", "29.65", "-81.64"], ["P04", "Starke", "29.94", "-82.11"], ["P05", "Live Oak", "30.29", "-82.98"],
  ["P06", "Chiefland", "29.47", "-82.86"], ["P07", "Williston", "29.39", "-82.45"], ["P08", "High Springs", "29.83", "-82.60"],
];
const locations: Schemas["LocationList"] = { ...example("LocationList"), locations: SITES.map(([id, town, lat, lon], i) => ({
  ...(i === 0 ? hub : pantry), location_id: id, name: `Sample Pantry — ${town}`, latitude: lat, longitude: lon,
})) };
const ranking: Schemas["DangerRanking"] = { ...template, rows: SITES.slice(1).map(([id], i) => ({ ...template.rows[0], location_id: id, rank: i + 1 })) };

for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
  test(`@V1-A20 the Pantry sample's default view at ${width}x${height} names at least two cities, none over a marker`, async ({ page }) => {
    await mockV1(page, {
      "GET networks": { body: { networks: [network] } },
      ...publishedRun(network, ranking.forecast_run_id),
      [`GET networks/${network.id}/danger`]: { body: ranking },
      [`GET networks/${network.id}/locations`]: { body: locations },
      [`GET networks/${network.id}/projection`]: { status: 404, body: envelope("NOT_FOUND") },
    });
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/overview");
    const map = page.getByRole("region", { name: `Map of ${network.name}` });
    await expect(map.locator("[data-layer='land'] path").first()).toBeAttached();
    const names = map.locator("[data-layer='cities'] text");
    await expect.poll(() => names.count()).toBeGreaterThanOrEqual(2);
    const markers = await Promise.all((await map.getByRole("group", { name: /^Map view/ }).getByRole("button").all()).map(async (m) => (await m.boundingBox())!));
    expect(markers).toHaveLength(SITES.length);
    for (const name of await names.all()) {
      const b = (await name.boundingBox())!;
      const covered = markers.filter((m) => b.x < m.x + m.width && m.x < b.x + b.width && b.y < m.y + m.height && m.y < b.y + b.height);
      expect(covered, `"${await name.textContent()}" at ${JSON.stringify(b)} covers no marker`).toEqual([]);
    }
  });
}
