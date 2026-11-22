// covers: V1-A20
import { expect, test, type Page } from "@playwright/test";
import { MOTION, inlineQuiet, moving, movingTransitions, recordMotion, started } from "./motion";
import { failedStatus, mockImport } from "./v1-import-mocks";
import { envelope, example, mockV1, publishedRun } from "./v1-mocks";

// W5-UI03 (ART-DIRECTION motion contract): motion explains a change and then stops. With motion allowed, every
// animation and transition the v1 screens start ends within 1 s and none repeats forever (the supply-link flow, see FLOW
// below, runs only with Settings → Map → "Animate all supply routes" on, W5A-07); under
// prefers-reduced-motion nothing moves (opacity and colour may still change). Mocked against
// packages/contracts/examples/v1: proves UI behavior, not the connected app.

const LIMIT_MS = 1_000;
// The supply-link flow is the one loop allowed: an explicit user override (docs/pantrypulse/tasks/PP-52.md decision 4),
// kept by Gabriel on 2026-11-12 with a pause control, and an opt-in setting since W5A-07 (spec §4.5). Exempt by name, and
// only on the screen that turns the setting on; everything else stays finite and ≤ 1 s.
const FLOW = "pp-supply-flow";
const ROUTES_ON = "atlas with Animate all supply routes on";
const flowRunning = (page: Page) => page.evaluate((flow) => document.getAnimations()
  .filter((a) => (a as CSSAnimation).animationName === flow && a.playState === "running").length, FLOW);
const ranking = example("DangerRanking");
const atlasNetwork = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const P12 = example("LocationList").locations.find((l) => l.location_id === "P-12")!;
const saved = example("SavedComparisonV3");
const decisionsNetwork = example("NetworkList").networks.find((n) => n.id === saved.network_id)!;
// The example's hub is "HUB-N"; the LocationList's is H-1, so the routes join the listed sites.
const atlasRoutes = { ...example("RouteList"), network_id: atlasNetwork.id,
  routes: example("RouteList").routes.map((r) => ({ ...r, from_location_id: "H-1" })) };

/** Each screen with the interactions that start its motion. */
const SCREENS: Record<string, (page: Page) => Promise<void>> = {
  "atlas ranking and site inspector": async (page) => {
    await mockV1(page, {
      "GET networks": { body: { networks: [atlasNetwork] } },
      ...publishedRun(atlasNetwork, ranking.forecast_run_id),
      [`GET networks/${atlasNetwork.id}/danger`]: { body: ranking },
      [`GET networks/${atlasNetwork.id}/locations`]: { body: example("LocationList") },
      [`GET networks/${atlasNetwork.id}/routes`]: { body: atlasRoutes },
      [`GET networks/${atlasNetwork.id}/projection`]: (call) => call.query.get("location_id") === "P-12"
        ? { body: example("LocationProjection") } : { status: 404, body: envelope("NOT_FOUND") },
    });
    await page.goto("/overview");
    const section = page.getByRole("region", { name: `Overview · ${atlasNetwork.name}` });
    await section.getByRole("region", { name: "Sites" }).getByRole("button", { name: new RegExp(`^${P12.name},`) }).click();
    // W5A-06: the row opens the site panel (it slides in); its Site details opens the inspector.
    await page.getByRole("region", { name: `Site panel · ${P12.name}` }).getByRole("button", { name: "Site details" }).click();
    await expect(page.getByRole("table", { name: "WATER-24 in cases" })).toBeVisible();
    await section.getByRole("button", { name: "Table", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("region", { name: `Site inspector · ${P12.name}` })).toHaveCount(0);
    // W5A-08: the table replaces the list and the map, so the map is back with the list.
    await section.getByRole("button", { name: "List", exact: true }).click();
    // W5A-07: every route drawn, static unless the animate setting is on.
    const map = page.getByRole("region", { name: `Map of ${atlasNetwork.name}` });
    await map.getByRole("button", { name: "Layers" }).click();
    await map.getByRole("checkbox", { name: "All supply routes" }).check();
    await expect(map.locator("[data-route]")).toHaveCount(1); // H-1 → P-07; P-12 has no coordinates
  },
  [ROUTES_ON]: async (page) => {
    await page.addInitScript(() => window.localStorage.setItem("pp-atlas-routes-animate", "1"));
    await SCREENS["atlas ranking and site inspector"](page);
  },
  "import and its column guides": async (page) => {
    await mockImport(page, failedStatus);
    await page.goto("/import");
    await page.getByText(/^Column guide \(/).first().click();
    await page.getByRole("region", { name: "Current network" }).getByRole("combobox").click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
  },
  decisions: async (page) => {
    const base = `networks/${decisionsNetwork.id}/comparisons/${saved.id}`;
    await mockV1(page, {
      "GET networks": { body: { networks: [decisionsNetwork] } },
      [`GET networks/${decisionsNetwork.id}`]: { body: decisionsNetwork },
      [`GET ${base}`]: { body: saved },
      [`GET ${base}/methods/CLASSICAL_GP/actions`]: { body: example("DecisionActions") },
    });
    await page.goto(`/decisions?comparison_id=${saved.id}&method=CLASSICAL_GP`);
    const section = page.getByRole("region", { name: `Suggested actions · ${decisionsNetwork.name}` });
    await section.getByRole("checkbox", { name: "Include in export" }).first().check();
  },
};

/** Lets every finite animation the interactions started run out (capped), so none is read mid-flight. */
const settle = async (page: Page) => {
  await page.evaluate((limit) => Promise.race([
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
    new Promise((done) => setTimeout(done, limit)),
  ]), LIMIT_MS * 2);
  await inlineQuiet(page, LIMIT_MS * 2);
};

for (const [screen, drive] of Object.entries(SCREENS)) {
  test(`@V1-A20 every animation is finite, ≤ 1s, and absent under prefers-reduced-motion: ${screen}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await recordMotion(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await drive(page);
    await settle(page);
    const flow = screen === ROUTES_ON ? FLOW : null;
    if (flow) expect(await flowRunning(page), "the setting turns the supply-link flow on").toBeGreaterThan(0);
    const all = (await started(page)).filter((a) => !(a.kind === "css-animation" && a.name === flow));
    const tooLong = all.filter((a) => a.infinite || !(a.endMs <= LIMIT_MS)).map((a) => `${a.kind} ${a.name} on ${a.target}: ${a.endMs} ms`);
    expect(tooLong, "every animation ends within 1 s").toEqual([]);
    expect(await page.evaluate((flow) => document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity
      && (a as CSSAnimation).animationName !== flow).length, flow)).toBe(0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload(); // the recorder starts empty on each document
    await drive(page);
    await settle(page);
    expect(await moving(page), "nothing moves under reduced motion").toEqual([]);
    expect(await movingTransitions(page)).toEqual([]);
    expect(await flowRunning(page), "the supply-link flow is gone under reduced motion").toBe(0);
  });
}

// The pause control and the setting's default and storage checks: atlas-routes.spec.ts and tests/unit/atlas-motion.test.ts.

// The check is live: the inspector's entrance (W5-UI03) is recorded with motion allowed; under reduce it is instant (wave-5a Motion).
test("@V1-A20 the site inspector enters with a short fade and lift, and appears at once under reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await recordMotion(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await SCREENS["atlas ranking and site inspector"](page);
  const entrance = (await started(page)).filter((a) => a.target.includes("Site inspector"));
  expect(entrance.length, "the inspector's entrance was recorded").toBeGreaterThan(0);
  expect(entrance.every((a) => a.endMs > 0 && a.endMs <= 250)).toBe(true);
  expect(entrance.some((a) => a.props.some((p) => MOTION.test(p))), "it lifts with motion allowed").toBe(true);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await SCREENS["atlas ranking and site inspector"](page);
  expect((await started(page)).filter((a) => a.target.includes("Site inspector")), "no animation at all, not even a fade").toEqual([]);
});

// The recorder itself (W5A-10c): under load a 200 ms animation can end before its animationstart handler runs, when the
// page no longer lists it. The recorder then reads it from its CSS, so it is neither "unknown" nor 0 ms long.
test("@V1-A20 the motion recorder describes a 200 ms slide that ended before its start event was handled", async ({ page }) => {
  await recordMotion(page);
  await page.route("**/motion-probe", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><style>
    @keyframes probe-in { from { opacity: 0; transform: translateX(12px); } }
    .probe-in { animation: probe-in 200ms ease-out backwards; }
  </style><div id="probe">probe</div>` }));
  await page.goto("/motion-probe");
  const ended = await page.evaluate(() => new Promise<boolean>((done) => {
    const probe = document.getElementById("probe")!;
    // Seen apart from the recorder: whether the animation was already gone when its start event ran.
    probe.addEventListener("animationstart", () => done(probe.getAnimations().length === 0));
    probe.className = "probe-in";
    // A 400 ms long task right after the frame that starts the animation holds its start event back until after it ends.
    requestAnimationFrame(() => setTimeout(() => { const until = performance.now() + 400; while (performance.now() < until); }));
  }));
  expect(ended, "the animation had ended before its start event was handled").toBe(true);
  const [entry, ...rest] = await started(page);
  expect(rest).toEqual([]);
  expect({ ...entry, props: [...entry.props].sort() })
    .toEqual({ kind: "css-animation", name: "probe-in", props: ["opacity", "transform"], infinite: false, endMs: 200, target: "div#probe" });
});
