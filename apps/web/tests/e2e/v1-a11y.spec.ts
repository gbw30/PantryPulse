// covers: V1-A20
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./a11y";
import { moving, movingTransitions, recordMotion } from "./motion";
import { REQUIRED, csv, failedStatus, mockImport } from "./v1-import-mocks";
import { example, mockV1, publishedRun } from "./v1-mocks";

// W3-W03: the import, decisions and atlas ranking screens at three viewports. Each one is driven by the
// keyboard only (no click, fill, check or focus() call), scanned by axe with no violation of any impact,
// and run with prefers-reduced-motion: reduce, under which nothing on screen moves. Mocked against
// packages/contracts/examples/v1: proves UI behavior, not the connected app.

const VIEWPORTS = [[1440, 900], [1280, 720], [390, 844]] as const;

/** prefers-reduced-motion is on, and nothing the page started so far moved anything on screen. */
async function expectNoMotion(page: Page) {
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  expect(await moving(page)).toEqual([]);
  expect(await movingTransitions(page)).toEqual([]);
}

/** axe (WCAG 2.1 A/AA): no violation of any impact, not only serious and critical ones. */
async function expectAxeClean(page: Page, testInfo: TestInfo, label: string) {
  await expectNoSeriousA11yViolations(page, testInfo, label);
  expect(testInfo.annotations.filter((a) => a.type === "a11y-advisory" && a.description?.startsWith(`${label}:`))).toEqual([]);
}

/** Press Tab (or Shift+Tab) until `target` has focus. */
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
  for (let i = 0; i < 200; i++) {
    await page.keyboard.press(key);
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`${key} never reached ${target}`);
}

/** The first Tab reaches the skip link, and Enter moves into the main content. */
async function skipToMain(page: Page) {
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  await page.keyboard.press("Enter");
}

/** After an action replaces the focused control, focus lands somewhere, not on the page body. */
async function expectFocusKept(page: Page) {
  await expect.poll(() => page.evaluate(() => !!document.activeElement && document.activeElement !== document.body)).toBe(true);
}

const noHorizontalScroll = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

// Decisions: the SavedComparisonV3 example's network and its one action (DecisionActions).
const saved = example("SavedComparisonV3");
const decisionsNetwork = example("NetworkList").networks.find((n) => n.id === saved.network_id)!;
const METHOD = "CLASSICAL_GP";

// Atlas: the DangerRanking example's network and locations, one route between the two placed sites, and the
// LocationProjection example for any site. The atlas tests assert roles, names and focus order, not the example's
// names, counts or ranks (W5A-09).
const ranking = example("DangerRanking");
const atlasNetwork = example("NetworkList").networks.find((n) => n.id === ranking.network_id)!;
const atlasLocations = example("LocationList");
const [hubId, pantryId] = atlasLocations.locations.filter((l) => l.latitude !== null).map((l) => l.location_id);
const atlasRoutes = { ...example("RouteList"), network_id: atlasNetwork.id,
  routes: [{ ...example("RouteList").routes[0], from_location_id: hubId, to_location_id: pantryId }] };
const THEMES = ["light", "dark"] as const;

/** The Overview for the atlas network, under reduced motion in `theme`: its Sites list and map. */
async function openAtlas(page: Page, theme: (typeof THEMES)[number]) {
  await mockV1(page, {
    "GET networks": { body: { networks: [atlasNetwork] } },
    ...publishedRun(atlasNetwork, ranking.forecast_run_id),
    [`GET networks/${atlasNetwork.id}/danger`]: { body: ranking },
    [`GET networks/${atlasNetwork.id}/locations`]: { body: atlasLocations },
    [`GET networks/${atlasNetwork.id}/routes`]: { body: atlasRoutes },
    [`GET networks/${atlasNetwork.id}/projection`]: { body: example("LocationProjection") },
  });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
  await page.goto("/overview");
  // A dark run is never silently light (the theme follows prefers-color-scheme with nothing stored).
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(theme === "dark");
  const section = page.getByRole("region", { name: /^Overview · / });
  const sites = section.getByRole("region", { name: "Sites" });
  await expect(sites).toBeVisible();
  const map = section.getByRole("region", { name: /^Map of / });
  // The first row of the open group (Needs attention, ranked first).
  const firstRow = sites.getByRole("list").first().getByRole("button").first();
  return { section, sites, map, firstRow };
}

/**
 * The open Select has focused its chosen option and finished placing itself: Radix re-places the list and focuses the
 * chosen option again when its scroll buttons mount (a frame or two after opening), which would undo an earlier arrow key.
 */
async function openedOptions(page: Page) {
  await expect(page.getByRole("listbox").getByRole("option", { selected: true })).toBeFocused();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(page.getByRole("listbox").getByRole("option", { selected: true })).toBeFocused();
}

/** One Tab moves focus to `target`: an order claim, unlike tabTo, which can wrap the whole document. */
async function nextTab(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
  await page.keyboard.press(key);
  await expect(target).toBeFocused();
}

test("@V1-A20 the motion check is live: with motion allowed, it records the network switcher opening and finds layout transitions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await recordMotion(page);
  await mockImport(page, failedStatus);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/import");
  await page.getByRole("region", { name: "Current network" }).getByRole("combobox").click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect.poll(() => moving(page)).not.toEqual([]);
  // The computed-transition check is live too: with motion allowed, layout transitions are there to find.
  expect(await movingTransitions(page)).not.toEqual([]);
});

for (const [width, height] of VIEWPORTS) {
  test.describe(`${width}x${height}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
      await recordMotion(page);
    });

    test(`@V1-A20 import: keyboard only, axe clean, no motion at ${width}x${height}`, async ({ page }, testInfo) => {
      await mockImport(page, failedStatus);
      await page.goto("/import");
      await expect(page.getByRole("heading", { level: 1, name: "Import your network" })).toBeVisible();
      await expectAxeClean(page, testInfo, `import ${width}`);

      await skipToMain(page);
      await tabTo(page, page.getByLabel("Network name"));
      await page.keyboard.type("Keyboard Network");
      const pantry = page.getByRole("radio", { name: /^Pantry network/ });
      await tabTo(page, pantry);
      await page.keyboard.press("Space");
      await expect(pantry).toBeChecked();
      // As in import-upload.spec.ts A20: one listener keeps chooser interception on for the whole loop (Playwright
      // otherwise turns it off and back on, without waiting, around each waitForEvent), and each file lands first.
      const keepIntercepting = () => {};
      page.on("filechooser", keepIntercepting);
      for (const file of REQUIRED) {
        await tabTo(page, page.getByLabel(`${file}.csv (required)`));
        const chooser = page.waitForEvent("filechooser");
        await page.keyboard.press("Space");
        await (await chooser).setFiles(csv(file));
        await expect(page.getByText(new RegExp(`^${file}\\.csv · \\d+ bytes$`))).toBeVisible();
      }
      page.off("filechooser", keepIntercepting);
      await tabTo(page, page.getByRole("button", { name: "Check and import" }));
      await page.keyboard.press("Enter");
      const again = page.getByRole("button", { name: "Start a new import" });
      await expect(again).toBeVisible();
      await expectFocusKept(page);
      await expectAxeClean(page, testInfo, `import failed ${width}`);

      await tabTo(page, again);
      await page.keyboard.press("Enter");
      await expect(page.getByLabel("locations.csv (required)")).toHaveValue("");
      await expectFocusKept(page);
      await expectNoMotion(page);
      await noHorizontalScroll(page);
    });

    test(`@V1-A20 shell on these screens: network switcher${width < 768 ? " and navigation drawer" : ""} by keyboard, no motion at ${width}x${height}`, async ({ page }, testInfo) => {
      await mockImport(page, failedStatus);
      await page.goto("/import");
      await expect(page.getByRole("heading", { level: 1, name: "Import your network" })).toBeVisible();
      if (width < 768) {
        await tabTo(page, page.getByRole("button", { name: "Open navigation" }));
        await page.keyboard.press("Enter");
      }
      const switcher = page.getByRole("region", { name: "Current network" }).getByRole("combobox");
      await tabTo(page, switcher);
      await page.keyboard.press("Enter");
      const listbox = page.getByRole("listbox");
      await expect(listbox).toBeVisible();
      await expectAxeClean(page, testInfo, `network switcher ${width}`);
      await page.keyboard.press("Escape");
      await expect(listbox).toHaveCount(0);
      await expect(switcher).toBeFocused();
      await expectNoMotion(page);
    });

    test(`@V1-A20 decisions: keyboard only, axe clean, no motion at ${width}x${height}`, async ({ page }, testInfo) => {
      const base = `networks/${decisionsNetwork.id}/comparisons/${saved.id}`;
      const actions = example("DecisionActions");
      await mockV1(page, {
        "GET networks": { body: { networks: [decisionsNetwork] } },
        [`GET networks/${decisionsNetwork.id}`]: { body: decisionsNetwork },
        [`GET ${base}`]: { body: saved },
        [`GET ${base}/methods/${METHOD}/actions`]: { body: actions },
        [`POST ${base}/methods/${METHOD}/export`]: { body: "scenario_hash,note\nh,simulated plan; no stock was reserved or moved\n", contentType: "text/csv" },
      });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/decisions?comparison_id=${saved.id}&method=${METHOD}`);
      const section = page.getByRole("region", { name: `Suggested actions · ${decisionsNetwork.name}` });
      await expect(section.getByRole("article")).toHaveCount(actions.actions.length);
      await expectAxeClean(page, testInfo, `decisions ${width}`);

      await skipToMain(page);
      const include = section.getByRole("checkbox", { name: "Include in export" }).first();
      await tabTo(page, include);
      await page.keyboard.press("Space");
      await expect(include).toBeChecked();
      const exportButton = section.getByRole("button", { name: "Export CSV (1 action)" });
      await tabTo(page, exportButton);
      const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
      expect(download.suggestedFilename()).toMatch(/\.csv$/);
      await expect(exportButton).toBeFocused();
      await expectAxeClean(page, testInfo, `decisions selected ${width}`);
      await expectNoMotion(page);
      await noHorizontalScroll(page);
    });

    for (const theme of THEMES) {
      // W5A-09: the keyboard path through the Overview is Ranking view → Sort → Search → group headers → rows → the site
      // panel → map controls (Zoom in, Zoom out, Fit all) → Layers. The Sort select sits above the search (its visual order).
      test(`@V1-A20 atlas list: sort, search, groups, rows, site panel, inspector and table by keyboard, axe clean, no motion at ${width}x${height} ${theme}`, async ({ page }, testInfo) => {
        const { section, sites, firstRow } = await openAtlas(page, theme);
        await expectAxeClean(page, testInfo, `atlas list ${width} ${theme}`);

        await skipToMain(page);
        const sort = sites.getByRole("combobox", { name: /^Sort/ });
        await tabTo(page, sort);
        await expect(sort).toHaveAccessibleName(/^Sort Danger$/);
        await page.keyboard.press("Enter");
        // The open list moves focus to the chosen option; keys pressed before that would be lost (as for a person).
        await openedOptions(page);
        await page.keyboard.press("ArrowDown");
        await expect(page.getByRole("option", { name: "Soonest problem" })).toBeFocused();
        await page.keyboard.press("ArrowDown");
        await expect(page.getByRole("option", { name: "Name" })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("listbox")).toHaveCount(0);
        await expect(sort).toBeFocused();
        await expect(sort).toHaveAccessibleName(/^Sort Name$/);

        const search = sites.getByRole("searchbox", { name: "Search sites or product codes" });
        await nextTab(page, search);
        await page.keyboard.type("e");
        await expect(sites.getByRole("status")).toHaveText(/^\d+ of \d+ sites match$/);
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("Backspace");
        await expect(search).toHaveValue("");
        await expect(sites.getByRole("status")).toHaveText("");

        // Each group header is a button in an h3 that says whether its group is open; Enter toggles it.
        const header = sites.getByRole("heading", { level: 3 }).first().getByRole("button");
        await nextTab(page, header);
        const expanded = await header.getAttribute("aria-expanded");
        expect(["true", "false"]).toContain(expanded);
        const flipped = expanded === "true" ? "false" : "true";
        await page.keyboard.press("Enter");
        await expect(header).toHaveAttribute("aria-expanded", flipped);
        await page.keyboard.press("Enter");
        await expect(header).toHaveAttribute("aria-expanded", expanded!);
        if (expanded === "false") {
          await page.keyboard.press("Enter");
          await expect(header).toHaveAttribute("aria-expanded", "true");
        }
        const groupRow = sites.getByRole("list").first().getByRole("button").first();
        await nextTab(page, groupRow);

        // The list is sorted by name now; back to Danger by keyboard, so the first row is the top-ranked site again.
        await tabTo(page, sort, "Shift+Tab");
        await page.keyboard.press("Enter");
        await openedOptions(page);
        await page.keyboard.press("Home");
        await expect(page.getByRole("option", { name: "Danger" })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(sort).toHaveAccessibleName(/^Sort Danger$/);
        await tabTo(page, firstRow);
        const name = (await firstRow.getAttribute("aria-label"))!.split(",")[0];
        await page.keyboard.press("Enter");
        // W5A-06: the row opens the site panel in the list's column, with focus on its heading.
        const panel = section.getByRole("region", { name: `Site panel · ${name}` });
        await expect(panel.getByRole("heading", { level: 3, name })).toBeFocused();
        await expect(panel.getByRole("figure")).toBeVisible();
        await expectAxeClean(page, testInfo, `atlas site panel ${width} ${theme}`);
        const details = panel.getByRole("button", { name: "Site details" });
        await tabTo(page, details);
        await page.keyboard.press("Enter");
        const inspector = page.getByRole("region", { name: `Site inspector · ${name}` });
        await expect(inspector.getByRole("heading", { name })).toBeFocused();
        await expect(inspector.getByRole("table").first()).toBeVisible();
        await expectAxeClean(page, testInfo, `atlas inspector ${width} ${theme}`);
        await tabTo(page, inspector.getByRole("button", { name: "Close inspector" }));
        await page.keyboard.press("Enter");
        await expect(inspector).toHaveCount(0);
        await expect(details).toBeFocused();
        await tabTo(page, panel.getByRole("button", { name: "Back to list" }), "Shift+Tab");
        await page.keyboard.press("Enter");
        await expect(panel).toHaveCount(0);
        await expect(firstRow).toBeFocused();

        const table = section.getByRole("group", { name: "Ranking view" }).getByRole("button", { name: "Table", exact: true });
        await tabTo(page, table, "Shift+Tab");
        await page.keyboard.press("Enter");
        await expect(table).toHaveAttribute("aria-pressed", "true");
        await expect(table).toBeFocused();
        await expect(section.getByRole("table", { name: /Danger ranking/ })).toBeVisible();
        await expectAxeClean(page, testInfo, `atlas ranking table ${width} ${theme}`);
        await expectNoMotion(page);
        await noHorizontalScroll(page);
      });

      test(`@V1-A20 atlas map: from a site's panel to Zoom in, Zoom out, Fit all and Layers by keyboard, axe clean, no motion at ${width}x${height} ${theme}`, async ({ page }, testInfo) => {
        const { section, map, firstRow } = await openAtlas(page, theme);
        await skipToMain(page);
        await tabTo(page, firstRow);
        await page.keyboard.press("Enter");
        const panel = section.getByRole("region", { name: /^Site panel · / });
        await expect(panel.getByRole("heading", { level: 3 })).toBeFocused();
        // At 390 the panel sits above the map: its chart must be in before positions are measured, or it moves them.
        await expect(panel.getByRole("figure")).toBeVisible();

        // The panel's last control (Next site) is followed by the map's controls, which come before its markers.
        const control = (name: string) => map.getByRole("button", { name, exact: true });
        await tabTo(page, panel.getByRole("button", { name: "Next site" }));
        await nextTab(page, control("Zoom in"));
        await expect(panel).toBeVisible();
        const markers = map.getByRole("group", { name: /^Map view/ }).getByRole("button");
        expect(await markers.count(), "at least two placed sites to measure the zoom by").toBeGreaterThanOrEqual(2);
        const spread = async () => {
          const [a, b] = [(await markers.nth(0).boundingBox())!, (await markers.nth(1).boundingBox())!];
          return Math.hypot(a.x - b.x, a.y - b.y);
        };
        const fitted = await spread();
        await expect(control("Zoom in")).toBeFocused();
        await page.keyboard.press("Enter");
        await page.keyboard.press("Enter");
        await expect.poll(spread).toBeGreaterThan(fitted * 1.5);
        const zoomed = await spread();
        await nextTab(page, control("Zoom out"));
        await page.keyboard.press("Enter");
        await expect.poll(spread).toBeLessThan(zoomed * 0.9);
        await nextTab(page, control("Fit all"));
        await page.keyboard.press("Enter");
        await expect.poll(async () => Math.abs((await spread()) - fitted)).toBeLessThan(1);

        const layers = control("Layers");
        await nextTab(page, layers);
        await expect(layers).toHaveAttribute("aria-expanded", "false");
        await page.keyboard.press("Enter");
        await expect(layers).toHaveAttribute("aria-expanded", "true");
        const allRoutes = map.getByRole("group", { name: "Map layers" }).getByRole("checkbox", { name: "All supply routes" });
        await nextTab(page, allRoutes);
        await page.keyboard.press("Space");
        await expect(allRoutes).toBeChecked();
        await expect(map.locator("[data-route]").first()).toBeAttached();
        await expect(map.getByRole("list", { name: "Supply routes on the map" }).getByRole("listitem").first()).toBeAttached();
        await expectAxeClean(page, testInfo, `atlas layers ${width} ${theme}`);
        // Escape closes Layers back to its button and leaves the site panel open; the next Escape closes the panel.
        await page.keyboard.press("Escape");
        await expect(map.getByRole("group", { name: "Map layers" })).toHaveCount(0);
        await expect(layers).toBeFocused();
        await expect(panel).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(panel).toHaveCount(0);
        await expect(firstRow).toBeFocused();
        await expectNoMotion(page);
        await noHorizontalScroll(page);
      });
    }
  });
}
