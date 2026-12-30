// covers: V1-A20
import { expect, test, type Locator, type Page } from "@playwright/test";
import { envelope, example, mockV1, publishedRun, type Schemas } from "./v1-mocks";

// W5A-10a M2, spec §4.1 and §4.2: picking a site (list row, marker, Prev/Next) flies the map to it and fades the other
// markers; a site with no coordinates never moves the map (Review Focus 2). Mocked from packages/contracts/examples/v1
// (DangerRanking, NetworkList, LocationList, RouteList), cloned to five sites: proves UI behavior, not the connected app.
const base = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === base.network_id)!;
const [archer, eastside] = base.rows; // P-12 (no coordinates) and P-07
const ranking: Schemas["DangerRanking"] = { ...base, rows: [
  { ...archer, location_id: "P-21", rank: 1 },
  { ...archer, rank: 2 },
  { ...archer, location_id: "P-20", rank: 3, band: "medium", score_ratio: "0.30" },
  { ...eastside, rank: 4 },
] };
const locations = example("LocationList");
const [hub] = locations.locations; // H-1, not ranked
locations.locations.push(
  { ...hub, location_id: "P-20", name: "Southgate Pantry", role: "pantry", latitude: "29.620000", longitude: "-82.370000" },
  { ...hub, location_id: "P-21", name: "Westgate Pantry", role: "pantry", latitude: "29.700000", longitude: "-82.400000" },
);
const [entry] = example("RouteList").routes;
const routes: Schemas["RouteList"] = { ...example("RouteList"), network_id: network.id, routes: [
  { ...entry, from_location_id: "H-1", to_location_id: "P-07", road_miles: "4.1", travel_days: 1, method: "routes_csv", disabled: false },
  { ...entry, from_location_id: "P-07", to_location_id: "P-21", road_miles: "9.0", travel_days: 1, method: "routes_csv", disabled: true },
] };
const name = Object.fromEntries(locations.locations.map((l) => [l.location_id, l.name]));
const BAND: Record<string, string> = { "H-1": "not ranked", "P-07": "Low danger", "P-20": "Medium danger", "P-21": "High danger" };

async function open(page: Page, { reduce = true, viewport = { width: 1440, height: 900 }, routeList = routes } = {}) {
  await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: ranking },
    [`GET networks/${network.id}/locations`]: { body: locations },
    [`GET networks/${network.id}/routes`]: { body: routeList },
    [`GET networks/${network.id}/projection`]: { status: 404, body: envelope("NOT_FOUND") },
  });
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
  await page.goto("/overview");
  await expect(marker(page, "P-21")).toBeVisible();
}
const map = (page: Page) => page.getByRole("region", { name: `Map of ${network.name}` });
const view = (page: Page) => map(page).getByRole("group", { name: /^Map view/ });
const marker = (page: Page, id: string) => map(page).getByRole("button", { name: `${name[id]} (${id}), ${BAND[id]}` });
const row = (page: Page, id: string) => page.getByRole("region", { name: "Sites" }).getByRole("button", { name: new RegExp(`^${name[id]},`) });
const panel = (page: Page, id: string) => page.getByRole("region", { name: `Site panel · ${name[id]}` });
const transform = (page: Page) => view(page).getAttribute("data-transform");
const middle = async (l: Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; };
/** How far a marker's centre is from the map's centre, as a share of the map's width or height (the larger). */
const offCentre = async (page: Page, id: string) => {
  const [m, v] = [await middle(marker(page, id)), await middle(view(page))];
  return Math.max(Math.abs(m.x - v.x) / v.w, Math.abs(m.y - v.y) / v.h);
};
const glyphOpacity = (m: Locator) => m.locator("svg[data-band-shape]").evaluate((el) => Number(getComputedStyle(el).opacity));

test("@V1-A20 picking an off-centre site from the list flies the map until its marker is near the map's centre", async ({ page }) => {
  await open(page, { reduce: false });
  expect(await offCentre(page, "P-21"), "the check is not vacuous").toBeGreaterThan(0.1);
  await row(page, "P-21").click();
  await expect(panel(page, "P-21")).toBeVisible();
  await expect.poll(() => offCentre(page, "P-21")).toBeLessThanOrEqual(0.1);
});

test("@V1-A20 Prev and Next move the map to each placed site; a site with no coordinates leaves it still", async ({ page }) => {
  await open(page);
  await row(page, "P-21").click();
  await expect.poll(() => offCentre(page, "P-21")).toBeLessThanOrEqual(0.1);
  const atWestgate = await transform(page);
  await panel(page, "P-21").getByRole("button", { name: "Next site" }).click();
  await expect(panel(page, "P-12").getByText("Not on the map")).toBeVisible();
  expect(await transform(page), "P-12 has no coordinates: the map stays").toBe(atWestgate);
  await panel(page, "P-12").getByRole("button", { name: "Next site" }).click();
  await expect(panel(page, "P-20")).toBeVisible();
  await expect.poll(() => offCentre(page, "P-20")).toBeLessThanOrEqual(0.1);
  expect(await transform(page)).not.toBe(atWestgate);
  const atSouthgate = await transform(page);
  await panel(page, "P-20").getByRole("button", { name: "Previous site" }).click();
  await expect(panel(page, "P-12")).toBeVisible();
  expect(await transform(page)).toBe(atSouthgate);
  await panel(page, "P-12").getByRole("button", { name: "Previous site" }).click();
  await expect(panel(page, "P-21")).toBeVisible();
  await expect.poll(() => offCentre(page, "P-21")).toBeLessThanOrEqual(0.1);
});

test("@V1-A20 picking a site that is not on the map leaves a panned map exactly where it was", async ({ page }) => {
  await open(page);
  const first = await transform(page);
  await view(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => transform(page)).not.toBe(first);
  const panned = await transform(page);
  const east = await middle(marker(page, "P-07"));
  await row(page, "P-12").click();
  await expect(panel(page, "P-12").getByText("Not on the map")).toBeVisible();
  expect(await transform(page)).toBe(panned);
  expect(await middle(marker(page, "P-07"))).toEqual(east);
});

test("@V1-A20 with a site picked, other markers fade but stay clickable; the site and its route partners stay full", async ({ page }) => {
  await open(page);
  for (const id of ["H-1", "P-07", "P-20", "P-21"]) expect(await glyphOpacity(marker(page, id))).toBe(1);
  // The pick zooms to the hub and its one partner (W5A-11); Fit all, below, brings the faded markers back in view to click.
  await marker(page, "H-1").click();
  await expect(panel(page, "H-1")).toBeVisible();
  // H-1 supplies P-07; the P-07 → P-21 route is disabled, so P-21 is no partner.
  for (const id of ["H-1", "P-07"]) {
    await expect(marker(page, id)).not.toHaveAttribute("data-faded");
    expect(await glyphOpacity(marker(page, id))).toBe(1);
  }
  for (const id of ["P-20", "P-21"]) {
    await expect(marker(page, id)).toHaveAttribute("data-faded", "true");
    const opacity = await glyphOpacity(marker(page, id));
    expect(opacity).toBeGreaterThan(0.5);
    expect(opacity).toBeLessThan(1);
  }
  await map(page).getByRole("button", { name: "Fit all" }).click();
  await marker(page, "P-20").click();
  await expect(panel(page, "P-20")).toBeVisible();
  await expect(marker(page, "P-20")).not.toHaveAttribute("data-faded");
  for (const id of ["H-1", "P-07", "P-21"]) await expect(marker(page, id)).toHaveAttribute("data-faded", "true");
  await page.keyboard.press("Escape");
  await expect(panel(page, "P-20")).toHaveCount(0);
  for (const id of ["H-1", "P-07", "P-20", "P-21"]) await expect(marker(page, id)).not.toHaveAttribute("data-faded");
});

// W5A-11 S1: a pick fits the site and all its route partners, so a partner never falls off the edge. Westgate (P-21,
// the far west) supplies Eastside (P-07, the far east): centring Westgate alone pushes Eastside out of the map.
const across: Schemas["RouteList"] = { ...routes, routes: [...routes.routes, { ...routes.routes[1], from_location_id: "P-21", to_location_id: "P-07", disabled: false }] };
const inside = async (page: Page, id: string) => {
  const [m, v] = [(await marker(page, id).boundingBox())!, (await view(page).boundingBox())!];
  return m.x >= v.x && m.y >= v.y && m.x + m.width <= v.x + v.width && m.y + m.height <= v.y + v.height;
};
for (const viewport of [{ width: 1024, height: 768 }, { width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`@V1-A20 picking a site fits it and every route partner inside the map at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await open(page, { viewport, routeList: across });
    const first = await transform(page);
    await row(page, "P-21").click();
    await expect(panel(page, "P-21")).toBeVisible();
    await expect.poll(() => transform(page), "the pick moves the map").not.toBe(first);
    for (const id of ["P-21", "P-07"]) expect(await inside(page, id), `${id} lies inside the map`).toBe(true);
  });
}

test("@V1-A20 turning All supply routes on fits every site again", async ({ page }) => {
  await open(page);
  const first = await transform(page);
  await row(page, "P-21").click();
  await expect.poll(() => transform(page)).not.toBe(first);
  await map(page).getByRole("button", { name: "Layers" }).click();
  await map(page).getByRole("checkbox", { name: "All supply routes" }).check();
  await expect.poll(() => transform(page)).toBe(first);
});
