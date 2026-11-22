// covers: V1-A20
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { CONNECTED, NEEDS_BACKEND, chooseNetwork, runForecast, seedSample, seedSamples, signIn, uniqueName } from "../connected";
import { compare, freeze } from "../connected-plan";

// W5A-09 step 3 adds the Overview capture below (its own test, fixed output dir v1-w5a-overview): run it alone with
// `-g "the Overview"`; the v1 screens capture keeps PP_EVIDENCE_DIR.

// W5-UI01 (v1-before) and W5-UI03 (v1-after): the connected app's v1 screens at the three review
// viewports, light and dark, into docs/pantrypulse/visual-evidence/$PP_EVIDENCE_DIR. Real API, database
// and worker: every forecast and comparison runs through the real queue. Reduced motion is emulated so
// no screenshot lands mid-animation. Run: RUN=<dir> PP_E2E_PRODUCTION=1 PP_EVIDENCE_DIR=v1-before
// run-e2e.sh --config tests/e2e/connected/evidence.config.ts (after `npm run build`; the dev server
// draws its own indicator over the page).

const DIR = process.env.PP_EVIDENCE_DIR ?? "";
const OUT = path.resolve(__dirname, "../../../../../docs/pantrypulse/visual-evidence", DIR);
const VIEWPORTS: readonly (readonly [number, number])[] = [[1440, 900], [1280, 720], [390, 844]];
const THEMES = ["light", "dark"] as const;
const OVERVIEW_OUT = path.resolve(__dirname, "../../../../../docs/pantrypulse/visual-evidence/v1-w5a-overview");

test.describe.configure({ timeout: 1_800_000 });

/** Each theme through the real top-bar toggle (or the same class switch where a page has none), then each viewport. */
async function capture(page: Page, name: string, ready: Locator, { out = OUT, viewports = VIEWPORTS } = {}) {
  for (const theme of THEMES) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    const toggle = page.getByRole("banner").getByRole("button", { name: `Switch to ${theme} theme` });
    if (await toggle.isVisible()) await toggle.click();
    else await page.evaluate((t) => document.documentElement.classList.toggle("dark", t === "dark"), theme);
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /(^|\s)dark(\s|$)/ : /^(?!.*\bdark\b)/);
    for (const [width, height] of viewports) {
      await page.setViewportSize({ width, height });
      await expect(ready).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500); // layout measured by ResizeObserver settles after the resize
      await page.screenshot({ path: path.join(out, `${name}-${width}x${height}-${theme}.png`), fullPage: true });
    }
  }
  // Back to desktop: at 390 the sidebar (and its network switcher) is a closed drawer, and a click on it waits forever.
  await page.setViewportSize({ width: 1440, height: 900 });
}

// W5A-09 step 3: the Overview's states at three viewports, light and dark, plus 1024×768 and 1279×800 with a site's panel
// open and with Site details open (where the map narrows to about 190 px: evidence for the ux-critic, no layout change).
test("@V1-A20 capture the Overview: signed out, no forecast yet, list, site panel, routes, all routes", async ({ page }) => {
  test.skip(!CONNECTED, NEEDS_BACKEND);
  mkdirSync(OVERVIEW_OUT, { recursive: true });
  const opts = { out: OVERVIEW_OUT };
  const narrow = { out: OVERVIEW_OUT, viewports: [[1024, 768], [1279, 800]] as const };
  await page.emulateMedia({ reducedMotion: "reduce" });

  // Signed out first: this test's page has no session cookies yet (never click Sign out; signIn caches the worker's session).
  await page.goto("/overview");
  await expect(page.getByRole("main").getByRole("heading", { level: 1, name: "Sign in to see your networks" })).toBeVisible();
  await capture(page, "overview-signed-out", page.getByRole("main").getByRole("button", { name: "Presenter sign in" }), opts);

  // A fresh sample network has no forecast run: the list area says so, and the map places its sites as not ranked.
  const samples = seedSamples();
  const pantry = samples.PANTRY.name;
  const fresh = uniqueName("Overview Sample");
  seedSample(fresh, "PANTRY", "pantry");
  await signIn(page, "/overview");
  await chooseNetwork(page, fresh);
  await page.goto("/overview");
  const empty = page.getByRole("region", { name: `Overview · ${fresh}` }).getByRole("region", { name: "No forecast yet" });
  await expect(empty.getByRole("button", { name: "Run forecast" })).toBeVisible();
  await capture(page, "overview-no-forecast", empty, opts);

  await chooseNetwork(page, pantry);
  await runForecast(page, pantry);
  const overview = page.getByRole("region", { name: `Overview · ${pantry}` });
  const sites = overview.getByRole("region", { name: "Sites" });
  const map = overview.getByRole("region", { name: `Map of ${pantry}` });
  await expect(map).toBeVisible();
  // The Sites region also holds the Not ranked list before a run (W5A-10b), so wait for what only the ranked list shows:
  // its summary headline (any ranking, even with no high site), and the horizon line once the projection's day count is in.
  await expect(sites.getByText(/^(No sites need attention|\d+ sites? needs? attention)$/)).toBeVisible();
  await expect(sites.getByText(/^Next \d+ days?\b/)).toBeVisible();
  await capture(page, "overview-list", sites, opts);

  await sites.getByRole("list").first().getByRole("button").first().click();
  const panel = overview.getByRole("region", { name: /^Site panel · / });
  await expect(panel.getByRole("heading", { level: 3 })).toBeFocused();
  await capture(page, "overview-site-panel", panel, opts);
  await capture(page, "overview-site-panel", panel, narrow);

  // The selected site's own routes: step with Next site until a site has one drawn (the list's order).
  const routes = map.locator("[data-route]");
  for (let step = 0; step < 40 && (await routes.count()) === 0; step++) {
    const next = panel.getByRole("button", { name: "Next site" });
    if (await next.isDisabled()) break;
    await next.click();
  }
  await expect(routes.first(), "a site in the list has a supply route drawn").toBeAttached();
  await capture(page, "overview-site-routes", panel, opts);

  await panel.getByRole("button", { name: "Site details" }).click();
  const inspector = overview.getByRole("region", { name: /^Site inspector · / });
  await expect(inspector).toBeVisible();
  await capture(page, "overview-site-details", inspector, narrow);
  await inspector.getByRole("button", { name: "Close inspector" }).click();
  await panel.getByRole("button", { name: "Back to list" }).click();
  await expect(panel).toHaveCount(0);

  await map.getByRole("button", { name: "Layers", exact: true }).click();
  await map.getByRole("checkbox", { name: "All supply routes" }).check();
  await expect(routes.first(), "with no site picked, only the all-routes layer draws routes").toBeAttached();
  await capture(page, "overview-all-routes", map, opts);
});

test("@V1-A20 capture the v1 screens at three viewports, light and dark", async ({ page }) => {
  test.skip(!CONNECTED || !DIR, `${NEEDS_BACKEND}, and PP_EVIDENCE_DIR`);
  mkdirSync(OUT, { recursive: true });
  const samples = seedSamples();
  const pantry = samples.PANTRY.name, retail = samples.RETAIL.name;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, "/overview");

  await page.goto("/import");
  await capture(page, "import", page.getByRole("button", { name: "Check and import" }));
  await page.goto("/settings");
  await capture(page, "settings", page.getByRole("heading", { level: 1 }));

  await chooseNetwork(page, retail);
  await runForecast(page, retail);
  const retailRanking = page.getByRole("region", { name: `Overview · ${retail}` });
  await capture(page, "atlas-ranking-retail", retailRanking.getByRole("region", { name: "Sites" }));

  await chooseNetwork(page, pantry);
  await runForecast(page, pantry);
  const ranking = page.getByRole("region", { name: `Overview · ${pantry}` });
  await capture(page, "atlas-ranking-pantry", ranking.getByRole("region", { name: "Sites" }));
  await ranking.getByRole("region", { name: "Sites" }).getByRole("listitem").first().getByRole("button").click();
  const panel = page.getByRole("region", { name: /^Site panel · / });
  await capture(page, "site-panel-pantry", panel);
  await panel.getByRole("button", { name: "Site details" }).click();
  await capture(page, "site-inspector-pantry", page.getByRole("region", { name: /^Site inspector · / }));

  await page.goto("/data");
  await capture(page, "forecast-trust-pantry", page.getByRole("region", { name: `Forecast trust · ${pantry}` }));

  await page.goto("/scenarios");
  const section = page.getByRole("region", { name: `Method comparison · ${pantry}` });
  const scenario = await freeze(section, "Hub → pantries only", "2 days");
  const results = await compare(section, scenario, "Hub → pantries only");
  await capture(page, "comparison-pantry", results);

  await results.getByRole("link", { name: "Open suggested actions for Classical GP" }).click();
  const decisions = page.getByRole("region", { name: `Suggested actions · ${pantry}` });
  await expect(decisions.getByRole("article").first()).toBeVisible({ timeout: 30_000 });
  await decisions.getByRole("button", { name: "Select all" }).click();
  await capture(page, "decisions-pantry", decisions);

  await decisions.getByRole("link", { name: /^Print page \(/ }).click();
  // The print page has no app shell (and no theme toggle): wait for it, not for the page being left.
  await expect(page).toHaveURL(/\/decisions\/print\?/);
  await expect(page.getByRole("table", { name: "Selected actions" })).toBeVisible({ timeout: 30_000 });
  await capture(page, "print-pantry", page.getByRole("table", { name: "Selected actions" }));
});
