// covers: V1-A20
import { expect, test, type Page } from "@playwright/test";
import { example, mockV1, publishedRun, type Schemas } from "./v1-mocks";

// W5A-12: Site details narrows the map, which fits its sites anew. The view must follow: a kept pan and zoom would show
// empty paper. Mocked at V1's target size, 100 sites on a 10×10 grid over Florida, each joined to the next one, so a pick
// zooms in. Proves UI behavior, not the connected app.
const ranking = example("DangerRanking");
const network = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const list = example("LocationList");
const placed = list.locations.find((l) => l.latitude !== null)!;
const places: Schemas["LocationList"] = { ...list, locations: Array.from({ length: 100 }, (_, i) => ({
  ...placed, location_id: `S-${i}`, name: `Site ${i}`, role: "pantry" as const,
  latitude: (26 + Math.floor(i / 10) * 0.45).toFixed(6), longitude: (-84 + (i % 10) * 0.4).toFixed(6) })) };
const [entry] = example("RouteList").routes;
const routes: Schemas["RouteList"] = { ...example("RouteList"), network_id: network.id, routes: Array.from({ length: 99 }, (_, i) => ({
  ...entry, from_location_id: `S-${i}`, to_location_id: `S-${i + 1}`, disabled: false })) };
const PICKS = [48, 3, 95];
const served: Schemas["DangerRanking"] = { ...ranking, rows: PICKS.map((i, k) => ({ ...ranking.rows[0], location_id: `S-${i}`, rank: k + 1 })) };

async function open(page: Page, viewport: { width: number; height: number }, held?: Promise<void>) {
  await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: served },
    [`GET networks/${network.id}/locations`]: { body: places },
    [`GET networks/${network.id}/routes`]: { body: routes },
    [`GET networks/${network.id}/projection`]: { body: example("LocationProjection") },
  });
  if (held) await page.route("**/routes", async (route) => { await held; await route.fallback(); });
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  await expect(view(page).getByRole("button").first()).toBeVisible();
}
const view = (page: Page) => page.getByRole("region", { name: `Map of ${network.name}` }).getByRole("group", { name: /^Map view/ });
const transform = (page: Page) => view(page).getAttribute("data-transform");
const pick = (page: Page, i: number) => page.getByRole("region", { name: "Sites" }).getByRole("button", { name: new RegExp(`^Site ${i},`) }).click();
const details = (page: Page) => page.getByRole("button", { name: "Site details" }).click();
const inspector = (page: Page) => page.getByRole("region", { name: /^Site inspector · / });
/** The site's marker centre relative to the map's centre, in px, and whether the marker lies inside the map; null if it isn't drawn alone. */
const place = (page: Page, i: number) => view(page).evaluate((v, name) => {
  const el = [...v.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")!.startsWith(`${name} (`));
  if (!el) return null;
  const m = el.getBoundingClientRect(), r = v.getBoundingClientRect();
  return { x: (m.left + m.right - r.left - r.right) / 2, y: (m.top + m.bottom - r.top - r.bottom) / 2,
    inside: m.left >= r.left && m.right <= r.right && m.top >= r.top && m.bottom <= r.bottom };
}, `Site ${i}`);
const inside = async (page: Page, ids: number[]) => (await Promise.all(ids.map((i) => place(page, i)))).map((p) => p?.inside ?? false);

for (const viewport of [{ width: 1024, height: 768 }, { width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
  test(`@V1-A20 opening and closing Site details keeps the picked site and its route partners on the map at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await open(page, viewport);
    for (const i of PICKS) {
      const group = [i - 1, i, i + 1];
      await pick(page, i);
      await expect.poll(() => inside(page, group), `Site ${i}: after the pick`).toEqual([true, true, true]);
      const wide = (await view(page).boundingBox())!.width;
      await details(page);
      await expect.poll(async () => (await view(page).boundingBox())!.width, "Site details narrows the map").toBeLessThan(wide - 100);
      await expect.poll(() => inside(page, group), `Site ${i}: with Site details open`).toEqual([true, true, true]);
      await page.getByRole("button", { name: "Close inspector" }).click();
      await expect.poll(() => inside(page, group), `Site ${i}: with Site details closed again`).toEqual([true, true, true]);
      await page.getByRole("button", { name: "Back to list" }).click();
    }
  });
}

test("@V1-A20 a map the user has moved keeps its zoom and its middle when Site details opens, and is not fitted to the pick again", async ({ page }) => {
  await open(page, { width: 1440, height: 900 });
  await pick(page, 48);
  await expect.poll(async () => (await place(page, 48))?.inside).toBe(true);
  await view(page).focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("-");
  const before = (await place(page, 48))!;
  await details(page);
  await expect(inspector(page)).toBeVisible();
  // Same distance in px from the middle: the same place is in the middle, at the same scale.
  await expect.poll(async () => { const p = await place(page, 48); return p ? Math.hypot(p.x - before.x, p.y - before.y) : Infinity; }).toBeLessThan(2);
});

test("@V1-A20 after Fit all, the map still fits every site when Site details opens", async ({ page }) => {
  await open(page, { width: 1440, height: 900 });
  await pick(page, 48);
  await expect.poll(() => transform(page)).not.toBe("0.0 0.0 1.000");
  await page.getByRole("button", { name: "Fit all", exact: true }).click();
  await details(page);
  await expect(inspector(page)).toBeVisible();
  await expect.poll(() => transform(page)).toBe("0.0 0.0 1.000");
});

for (const moved of [false, true]) {
  test(`@V1-A20 routes that arrive after a pick ${moved ? "leave a map the user has moved alone" : "fit the route partners too"}`, async ({ page }) => {
    let release!: () => void;
    await open(page, { width: 1440, height: 900 }, new Promise((resolve) => { release = resolve; }));
    await pick(page, 48);
    await expect.poll(async () => Math.abs((await place(page, 48))?.x ?? Infinity), "with no routes yet, the pick is centred").toBeLessThan(2);
    if (moved) { await view(page).focus(); await page.keyboard.press("ArrowUp"); }
    const before = await transform(page);
    release();
    await expect(view(page).locator("[data-route]")).toHaveCount(2);
    if (moved) expect(await transform(page)).toBe(before);
    else await expect.poll(() => transform(page)).not.toBe(before);
  });
}

// With motion on, a pick flies for 200 ms. Site details opened during the flight resizes a map that is not at its view yet.
// The page's clock is stopped, so the flight is always caught halfway.
test("@V1-A20 Site details opened while the map is still flying to a pick keeps the pick on the map", async ({ page }) => {
  await page.clock.install();
  await open(page, { width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  for (const i of PICKS) {
    const before = await transform(page);
    await pick(page, i);
    await page.clock.runFor(60);
    await expect.poll(() => transform(page), "the flight has started").not.toBe(before);
    const halfway = await transform(page);
    await page.clock.runFor(20);
    await expect.poll(() => transform(page), "the flight is not over").not.toBe(halfway);
    const wide = (await view(page).boundingBox())!.width;
    await details(page);
    await expect.poll(async () => (await view(page).boundingBox())!.width, "Site details narrows the map").toBeLessThan(wide - 100);
    await page.clock.runFor(500);
    await expect.poll(() => inside(page, [i - 1, i, i + 1]), `Site ${i}`).toEqual([true, true, true]);
    await page.getByRole("button", { name: "Close inspector" }).click();
    await page.getByRole("button", { name: "Back to list" }).click();
  }
});
