// covers: V1-A20
import { expect, test, type Locator, type Page } from "@playwright/test";
import { envelope, example, mockV1, publishedRun, type Schemas } from "./v1-mocks";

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

async function open(page: Page, { reducedMotion = "no-preference" as "reduce" | "no-preference", routeList = routes, places = locations, viewport = { width: 1440, height: 900 }, ready = marker("P-07") as string | RegExp } = {}) {
  const calls = await mockV1(page, {
    "GET networks": { body: { networks: [network] } },
    ...publishedRun(network, ranking.forecast_run_id),
    [`GET networks/${network.id}/danger`]: { body: ranking },
    [`GET networks/${network.id}/locations`]: { body: places },
    [`GET networks/${network.id}/routes`]: { body: routeList },
    "GET settings": { body: example("LocalSettings") },
  });
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion });
  await page.goto("/overview");
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  await expect(map.getByRole("button", { name: ready })).toBeVisible();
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

  // P-07's disabled route to P-21 is not drawn. The pick fits P-07 and the hub (W5A-11), so their short line grows long
  // enough to hold its label.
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

test("@V1-A20 with All supply routes on, labels name only the picked site's routes, or none with no pick; the list names all", async ({ page }) => {
  const { map } = await open(page, { routeList: { ...routes, routes: [...routes.routes, route("P-20", "P-21", "9.0", 1)] } });
  await map.getByRole("button", { name: "Layers" }).click();
  await map.getByRole("checkbox", { name: "All supply routes" }).check();
  await expect(lines(map)).toHaveCount(4);
  const listed = map.getByRole("list", { name: "Supply routes on the map" }).getByRole("listitem");
  await expect(listed).toHaveCount(4);
  await expect(map.locator("[data-route-label]")).toHaveCount(0);
  await map.getByRole("button", { name: marker("P-20") }).click();
  await expect(map.locator("[data-route-label]").first()).toBeVisible();
  const labelled = await map.locator("[data-route-label]").evaluateAll((els) => els.map((e) => e.getAttribute("data-route-label")!));
  expect(labelled.filter((key) => !key.split("→").includes("P-20")), "labels only on P-20's routes").toEqual([]);
  await expect(lines(map)).toHaveCount(4);
  await expect(listed).toHaveCount(4);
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
  // The short hub → P-07 line can't hold a label on it at this zoom (W5A-11), so the labels checked ride the longer lines.
  const { map } = await open(page, { routeList: { ...routes, routes: [
    route("H-1", "P-21", "55", 2, false, "straight_line_estimate"),
    route("H-1", "P-07", "30.5", 3, false, "google_road"),
    route("H-1", "P-20", "12", 1, false, "routes_csv"),
  ] } });
  await map.getByRole("button", { name: marker("H-1") }).click();
  await expect(map.locator('[data-route-label="H-1→P-21"]')).toHaveText("≈ 55 mi · 2 days");
  await expect(map.locator('[data-route-label="H-1→P-20"]')).toHaveText("12.0 mi · 1 day"); // measured: one decimal
  for (const text of await map.locator("[data-route-label]").allTextContents()) expect(text).toMatch(/^(≈ 55 mi|\d+\.\d mi)/);
  const listed = map.getByRole("list", { name: "Supply routes on the map" }).getByRole("listitem");
  await expect(listed.filter({ hasText: "(P-21)" })).toHaveText(/: 55 mi · 2 days, straight-line estimate$/);
  await expect(listed.filter({ hasText: "(P-07)" })).toHaveText(/: 30\.5 mi · 3 days$/);
  await expect(listed.filter({ hasText: "(P-20)" })).toHaveText(/: 12\.0 mi · 1 day$/);
});

test("@V1-A20 a site pair listed in both directions draws one line and one label; no label shows more than one decimal", async ({ page }) => {
  const { map } = await open(page, { routeList: { ...routes, routes: [
    route("H-1", "P-20", "41.222", 1, false, "straight_line_estimate"),
    route("P-20", "H-1", "41.222", 1, false, "straight_line_estimate"),
    route("H-1", "P-21", "30.46", 3, false, "google_road"),
    route("P-21", "H-1", "30.46", 3, false, "google_road"),
    route("H-1", "P-07", "12.04", 1),
    route("P-07", "H-1", "12.04", 2), // a different travel time back: both directions stay
  ] } });
  await map.getByRole("button", { name: marker("H-1") }).click();
  expect(await drawn(map)).toEqual(["H-1→P-07", "H-1→P-20", "H-1→P-21", "P-07→H-1"]);
  // One label per merged line; the short hub ↔ P-07 line holds neither direction's label at this zoom (W5A-11).
  expect(await map.locator("[data-route-label]").evaluateAll((els) => els.map((e) => e.getAttribute("data-route-label")).sort())).toEqual(["H-1→P-20", "H-1→P-21"]);
  await expect(map.locator('[data-route-label="H-1→P-20"]')).toHaveText("≈ 41 mi · 1 day");
  await expect(map.locator('[data-route-label="H-1→P-21"]')).toHaveText("30.5 mi · 3 days");
  for (const text of await map.locator("[data-route-label]").allTextContents()) expect(text).not.toMatch(/\d\.\d{2}/);
  // The screen-reader list still names each direction.
  await expect(map.getByRole("list", { name: "Supply routes on the map" }).getByRole("listitem")).toHaveCount(6);
});

// W5A-11 B1: a star of eight routes from one site, as High Springs has in the sample network. Two pairs of spokes run
// 15° apart, one short and one long, which is where a label beside its line read as the neighbour's.
const STAR = { lat: 29.8, lon: -82.6 };
const STAR_MARKER = /^Star Pantry \(P-40\),/;
const SPOKES: [string, number, number][] = [ // id, bearing (degrees clockwise from north), distance in degrees of latitude
  ["P-41", 5, 0.35], ["P-42", 350, 0.75], ["P-43", 70, 0.5], ["P-44", 100, 1.1],
  ["P-45", 150, 0.9], ["P-46", 165, 0.45], ["P-47", 210, 0.6], ["P-48", 260, 0.8],
];
const starPlaces: Schemas["LocationList"] = example("LocationList");
starPlaces.locations.push({ ...pantry, location_id: "P-40", name: "Star Pantry", latitude: STAR.lat.toFixed(6), longitude: STAR.lon.toFixed(6) },
  ...SPOKES.map(([id, bearing, d]) => {
    const rad = (bearing * Math.PI) / 180;
    return { ...pantry, location_id: id, name: `Spoke ${id}`, latitude: (STAR.lat + d * Math.cos(rad)).toFixed(6),
      longitude: (STAR.lon + (d * Math.sin(rad)) / Math.cos((STAR.lat * Math.PI) / 180)).toFixed(6) };
  }));
const starRoutes: Schemas["RouteList"] = { ...routes, routes: SPOKES.map(([id, , d]) =>
  route("P-40", id, (d * 69).toFixed(3), 1, false, "straight_line_estimate")) };

/** Per drawn label: its centre's distance from its own line, and the other routes whose line crosses its box. */
const labelFit = (map: Locator) => map.locator("svg:has(g[data-layer=cities])").evaluate((svg) => {
  const ends = (el: Element) => {
    const pts = el.getAttribute("points")!.trim().split(/\s+/).map((p) => p.split(",").map(Number));
    return [pts[0], pts[pts.length - 1]] as [number[], number[]];
  };
  const lines = new Map([...svg.querySelectorAll("[data-route]")].map((el) => [el.getAttribute("data-route")!, ends(el)]));
  const toSegment = ([px, py]: number[], [[ax, ay], [bx, by]]: [number[], number[]]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };
  // Liang–Barsky: does the segment enter the box?
  const crosses = ([[ax, ay], [bx, by]]: [number[], number[]], b: DOMRect) => {
    let lo = 0, hi = 1;
    const dx = bx - ax, dy = by - ay;
    for (const [p, q] of [[-dx, ax - b.x], [dx, b.x + b.width - ax], [-dy, ay - b.y], [dy, b.y + b.height - ay]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const r = q / p;
      if (p < 0) lo = Math.max(lo, r); else hi = Math.min(hi, r);
      if (lo > hi) return false;
    }
    return true;
  };
  return [...svg.querySelectorAll<SVGGraphicsElement>("[data-route-label]")].map((label) => {
    const key = label.getAttribute("data-route-label")!, box = label.getBBox();
    const [from, to] = key.split("→");
    return {
      key,
      offLine: toSegment([box.x + box.width / 2, box.y + box.height / 2], lines.get(key)!),
      crossedBy: [...lines].filter(([k, seg]) => k !== key && k !== `${to}→${from}` && crosses(seg, box)).map(([k]) => k),
    };
  });
});

// `labels`: how many of the 8 fit at that size, so a change that drops one more label fails.
for (const { labels, ...viewport } of [{ width: 1024, height: 768, labels: 3 }, { width: 1280, height: 720, labels: 4 }, { width: 1440, height: 900, labels: 5 }]) {
  test(`@V1-A20 in a star of eight routes each distance label sits on its own line, crossed by no other, at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    const { map } = await open(page, { reducedMotion: "reduce", routeList: starRoutes, places: starPlaces, viewport, ready: STAR_MARKER });
    await map.getByRole("button", { name: STAR_MARKER }).click();
    await expect(lines(map)).toHaveCount(8);
    const fits = await labelFit(map);
    expect(fits.length, "spokes that keep their label").toBeGreaterThanOrEqual(labels);
    for (const fit of fits) {
      expect(fit.offLine, `${fit.key}'s label centre lies on its own line`).toBeLessThanOrEqual(3);
      expect(fit.crossedBy, `no other route crosses ${fit.key}'s label`).toEqual([]);
    }
  });
}

// W5A-12: at 1024 only 3 of the star's 8 distances fit on the map, so Site details names them all on screen.
test("@V1-A20 Site details lists the distance of every route, the ones with no room for a label on the map included", async ({ page }) => {
  const { map } = await open(page, { reducedMotion: "reduce", routeList: starRoutes, places: starPlaces, viewport: { width: 1024, height: 768 }, ready: STAR_MARKER });
  await map.getByRole("button", { name: STAR_MARKER }).click();
  await expect(lines(map)).toHaveCount(8);
  expect(await map.locator("[data-route-label]").count(), "some labels don't fit").toBeLessThan(8);
  await expect(page.getByText("Site details lists them all")).toBeVisible();
  await page.getByRole("button", { name: "Site details" }).click();
  const listed = page.getByRole("region", { name: "Site inspector · Star Pantry" }).getByRole("list", { name: "Supply routes" }).getByRole("listitem");
  await expect(listed).toHaveText(SPOKES.map(([id, , d]) => `To Spoke ${id} (${id}): ${Math.round(d * 69)} mi · 1 day, straight-line estimate`));
});

// The legend says a line with no arrow runs both ways, so its flow must not claim one direction (W5A-12 recheck).
test("@V1-A20 with the flow on, a two-way route's dashes run both ways and a one-way route's from the supplier", async ({ page }) => {
  await open(page, { routeList: { ...routes, routes: [route("H-1", "P-20", "41.2", 1), route("P-20", "H-1", "41.2", 1), route("H-1", "P-21", "30.5", 3)] } });
  await page.goto("/settings");
  await page.getByRole("region", { name: "Map" }).getByRole("checkbox", { name: "Animate all supply routes" }).check();
  await page.goto("/overview");
  const map = page.getByRole("region", { name: `Map of ${network.name}` });
  await expect(lines(map)).toHaveCount(2);
  const ends = await map.locator("svg:has(g[data-layer=routes])").evaluate((svg, flow) => {
    const text = (...p: number[]) => p.map((n) => n.toFixed(1)).join(" ");
    const line = (key: string) => { const p = svg.querySelector(`[data-route="${key}"]`)!.getAttribute("points")!.split(/[ ,]/).map(Number); return [p[0], p[1], p[4], p[5]]; };
    const [a, b, c, d] = line("H-1→P-20");
    return { flows: [...svg.querySelectorAll(`line.${flow}`)].map((l) => text(...["x1", "y1", "x2", "y2"].map((n) => Number(l.getAttribute(n))))).sort(),
      expected: [text(a, b, c, d), text(c, d, a, b), text(...line("H-1→P-21"))].sort() };
  }, FLOW);
  expect(ends.flows).toEqual(ends.expected);
});

test("@V1-A20 Site details leaves out a disabled route, and tells loading routes from unavailable ones", async ({ page }) => {
  let answer!: (status: number) => void;
  const { map } = await open(page);
  const inspector = page.getByRole("region", { name: "Site inspector · " });
  const openDetails = async () => { await map.getByRole("button", { name: marker("P-07") }).click(); await page.getByRole("button", { name: "Site details" }).click(); };
  await openDetails();
  await expect(inspector.getByRole("list", { name: "Supply routes" }).getByRole("listitem")).toHaveText([/\(H-1\): 42\.3 mi · 1 day$/]); // P-07 → P-21 is disabled

  const status = new Promise<number>((resolve) => { answer = resolve; });
  await page.route(`**/networks/${network.id}/routes`, async (r) => { await r.fulfill({ status: await status, json: envelope("INTERNAL_ERROR") }); });
  await page.reload();
  await openDetails();
  await expect(inspector.getByText("Loading supply routes…")).toBeVisible();
  await expect(inspector.getByText("Supply routes unavailable.")).toHaveCount(0);
  answer(500);
  await expect(inspector.getByText("Supply routes unavailable.")).toBeVisible();
  await expect(inspector.getByText("Loading supply routes…")).toHaveCount(0);
});

test("@V1-A20 a long route list in Site details scrolls from the keyboard", async ({ page }) => {
  const back = starRoutes.routes.map((r) => ({ ...r, from_location_id: r.to_location_id, to_location_id: r.from_location_id, travel_days: 2 }));
  const { map } = await open(page, { reducedMotion: "reduce", routeList: { ...starRoutes, routes: [...starRoutes.routes, ...back] }, places: starPlaces, ready: STAR_MARKER });
  await map.getByRole("button", { name: STAR_MARKER }).click();
  await page.getByRole("button", { name: "Site details" }).click();
  const inspector = page.getByRole("region", { name: "Site inspector · Star Pantry" });
  const items = inspector.getByRole("list", { name: "Supply routes" }).getByRole("listitem");
  await expect(items).toHaveCount(16);
  const scroller = inspector.getByRole("region", { name: "Supply routes, scrolls vertically" });
  // Chromium makes a scroll area focusable by itself when it holds nothing focusable; other browsers need the tabindex.
  await expect(scroller).toHaveAttribute("tabindex", "0");
  await inspector.getByRole("button", { name: "Close inspector" }).focus();
  await page.keyboard.press("Tab");
  await expect(scroller).toBeFocused();
  await expect(items.last()).not.toBeInViewport();
  await page.keyboard.press("End");
  await expect(items.last()).toBeInViewport();
});
