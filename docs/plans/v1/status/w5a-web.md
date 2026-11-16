# Status — `w5a-web`


**Lane:** `w5a-web` · **Branch:** `lane/w5a-web` · **Base SHA:** `51dab11` · **Last update:** `<YYYY-MM-DD HH:MM>` · **Head:** `<sha>`

## Tasks

| Task | Status | Commit | Evidence (command → result) |
|---|---|---|---|
| W5A-L01 (lead) | done | this commit | `npm run check` → types, lint, ruff pass; 2269 API tests passed, 0 skipped. Added `d3-geo` 3.1.2, `topojson-client` 3.1.0, `us-atlas` 3.0.1 (all ISC), `@types/d3-geo` 3.1.1, `@types/topojson-client` 3.1.5; `us-cities.json` (281 places, Natural Earth, public domain) |
| W5A-01 | done | `8e2c7a0` (rename) + this commit | `vitest run tests/unit/tokens.test.ts tests/unit/ui-primitives.test.tsx` → 87 passed (red first: 37 failed on the old values); `npm run test:unit -w apps/web` → 32 files, 298 passed + 14 node tests, 0 skipped; `playwright test theme.spec.ts scaffold.spec.ts` → 6 passed (red first: 2 failed); `npm run typecheck`, `npm run lint` → pass. API suite not run (no Python change, lead call) |
| W5A-02 | done | this commit | `playwright test v1-shell.spec.ts v1-a11y.spec.ts presenter-session.spec.ts overview-layout.spec.ts --project=chromium --workers=2` → 42 passed, 0 skipped (red first: 5 of the 6 new or rewritten shell tests failed on the sidebar layout; the 390 px drawer test passed as a guard); whole e2e suite once before the last two edits → 244 passed, 23 skipped, 1 failed (`overview-layout.spec.ts:259`, fixed in the test, see Gotchas); `npm run test:unit -w apps/web` → 32 files, 299 passed + 14 node tests, 0 skipped; `npm run typecheck`, `npm run lint` → pass. API suite not run (no Python change, lead call). Look checked on local screenshots only (1440, 1280, 1024 dark, 390); the ux-critic review is still due |
| W5A-03 | done (parts a and b) | `44eb49d` (a) + this commit (b) | **Part b:** deleted the 14 orphans in `components/overview/`, their unit tests (`atlas-layout`, `site-inspector`, `static-fixture`) and `overview.spec.ts`, `overview-layout.spec.ts`, `overview-live.spec.ts` (every case tested the fixture atlas or the pre-v1 snapshot source; the v1 ranking, inspector and network switching are covered by `atlas-ranking.spec.ts`, `v1-shell.spec.ts`, `v1-connected-import.spec.ts`). `atlas-motion.ts` (kept by the plan) is now imported by nothing. Rewrote on a mocked v1 network: `scaffold.spec.ts` smoke, `theme.spec.ts` dark Overview axe (ranking + inspector, 1440 and 390). `v1-motion.spec.ts`: deleted the demo-atlas screen, the pause-control and the storage-unavailable cases (no screen draws the supply-link flow until the stage 2 map). `network-atlas.test.tsx`: fixture cases and `@ts-expect-error` lines deleted. `npm run typecheck` → exit 0; grep for each deleted module and for `W5A-03b` → no import, no mark. Whole mocked e2e suite (chromium, workers=2) → 180 passed, 0 failed, 22 skipped (all `PP_RUN_CONNECTED` gates); `npm run test:unit -w apps/web` → 30 files, 272 passed + 14 node tests, 0 skipped; `npm run check` with `.env.lane` → all checks passed, 2269 API tests passed, 0 skipped. Connected suite and `visual-evidence.capture.ts` not run (need the real API). **Part a:** Red first: `overview-states.spec.ts` 4 failed (headings not found), `units.test.ts` failed (no `lib/units`). Then `playwright test overview-states.spec.ts --project=chromium --workers=2` → 4 passed (signed out and no network, axe at 1440×900 and 390×844); whole mocked e2e suite once before the fixme marks → 170 passed, 79 failed, 23 skipped; after → 177 passed, 0 failed, 95 skipped (72 `test.fixme` "W5A-03b: fixture atlas removed" in overview, overview-layout, overview-live, scaffold, theme (dark atlas a11y) and v1-motion (demo atlas, pause control, storage unavailable) + the 23 skipped before); `npm run test:unit -w apps/web` → 33 files, 298 passed, 6 skipped (the fixture-atlas cases in `network-atlas.test.tsx`, `it.skip` with the same comment); `npm run typecheck`, `npm run lint` → exit 0. API suite not run (no API change). Part b deletes the orphans and the fixme/skip tests |
| Stage 1 gate (lead) | done | this commit | Candidate `68aad7e`. `PP_TEST_DATABASE_URL`/`PP19_TEST_DATABASE_URL`=lane DB, `PP19_TEST_SCHEMA_ISOLATION=1` `node scripts/quality/run.cjs full` → 8/8 PASS (web typecheck, web lint, api lint, api tests, web unit tests, web build, contract drift, database migrations); `uv run --frozen pytest -rs -q` (same env) → 2269 passed, 0 skipped. Production build with `.env.lane`; `RUN=/tmp/ppw5a1 stack-up.sh` (schema `ppor_demo_ppatlas_1116034750`, real API, PostgreSQL and production worker, no egress); `PP_E2E_PRODUCTION=1 PP_EVIDENCE_DIR=v1-w5a-look run-e2e.sh --config tests/e2e/connected/evidence.config.ts` → 1 passed, 54 screenshots (9 screens × 1440×900, 1280×720, 390×844 × light/dark) in `docs/pantrypulse/visual-evidence/v1-w5a-look/`; `run-e2e.sh tests/e2e/{v1-a11y,v1-full-journey,v1-connected-import}.spec.ts --project=chromium --workers=1` → 25 passed, 0 skipped. Stack stopped. The signed-out and no-network Overview states are not in the connected capture; `overview-states.spec.ts` (mocked) covers them |
| W5A-03c | done | this commit | Stage 1 review fixes. Red first: `context-bar.test.tsx` 5 failed + the print-title case in `decisions-view.test.tsx` 1 failed; new e2e in `v1-shell.spec.ts` (1280×720 context bar and menu row one line on /overview, /scenarios, /decisions, /data; visitor menu row; 390 sample label) and `overview-states.spec.ts` (one picker per page, network-list error state with Try again) failed on the search field, the wrapped bar, the hidden presenter label, the dotted green label, two pickers and the missing error state. Green: whole mocked e2e suite (chromium, workers=2) → 188 passed, 0 failed, 22 skipped (all `PP_RUN_CONNECTED` gates); `npm run test:unit -w apps/web` → 31 files, 278 passed; `npm run check` with `.env.lane` → types, lint, ruff pass, 2269 API tests passed, 0 skipped. Menu row at 1280: menu item padding px-3→px-2.5, brand gap mr-5→mr-3, inline Sign out without its icon (18 px spare measured); the visitor's read-only label still needs 1400. Spec §4.11 gap: no sample-network loader in the web app (samples come only from the install seed), so "sample networks one click away" is not met. Connected capture not re-run |
| Stage 1 re-capture (lead) | done | this commit | Candidate `55ba45c` (W5A-03c fast-forwarded onto `lane/w5a-web`). Production build with `.env.lane`; `RUN=/tmp/ppw5a2 stack-up.sh` (schema `ppor_demo_ppatlas_1116122001`, real API, PostgreSQL and production worker, no egress); `PP_E2E_PRODUCTION=1 PP_EVIDENCE_DIR=v1-w5a-look run-e2e.sh --config tests/e2e/connected/evidence.config.ts` → 1 passed, all 54 screenshots replaced (context bar one row at 1280×720, pill picker, presenter label shown); `run-e2e.sh tests/e2e/{v1-a11y,v1-full-journey,v1-connected-import}.spec.ts --project=chromium --workers=1` → 25 passed, 0 skipped. Stack stopped. Not swept (user decision pending): the boxed page panels the ux-critic flagged (finding 1) |
| W5A-04 | done (parts a and b) | `w5a-04a`; part b: this commit (`w5a-04b`) | **Part b (`AtlasMap`):** `atlas-map.tsx` exports `AtlasMap`, `MapSite` (`locationId`, `name`, `lat`/`lon` number or null, `band: Band` with null = not ranked, `role`, optional `notRankedReason`) and `MapRoute` (= `Schema["RouteEntry"]`). Props as planned plus optional `onShowAllRoutesChange`, `label` (region name) and `className`; `onSelect(id, opener)` passes the marker for focus return. SVG land (`--pp-tint`) with state lines and faint county lines over ruled paper; HTML button markers (24 px; diamond/triangle/circle via `DangerBandGlyph`, square for not ranked, "Hub"/"DC" tag on ranked hubs, selected ring); clusters at 28 px (30 px band-shaped bubble with count, "<n> sites, worst: <band>"; activating zooms ×1.5 steps until the members split, max k 64); controls 2×2 top-right (Zoom in, Zoom out, Fit all, Layers disclosure with a disabled "All supply routes" checkbox and "Routes arrive with the next update"); sites fitted left of the controls (80 px); "<n> not on the map (no coordinates)" note; arrow keys pan 60 px, +/- zoom ×1.5; no routes drawn (W5A-07). City rule replaced: `citiesForZoom` → `cityLabels(cities, at, size, markerBoxes, max = 12)`: largest places whose name fits in the view, never over a marker or a larger name. `location-map.tsx` and its unit test deleted; `danger-ranking.tsx` uses `AtlasMap` in the same layout; `location-inspector.tsx` keeps a local `Location` type. Red first: `atlas-map.spec.ts` 4 failed (no "Map of …" region); `basemap.test.ts` 3 failed (`cityLabels` missing). Green: `atlas-map.spec.ts` 4 passed; atlas-map + atlas-ranking 18 passed; full mocked e2e (chromium, 2 workers) 192 passed, 0 failed, 22 skipped (first full run: 2 failed, a marker under the controls at 1280×720, fixed by fitting left of them); `npm run test:unit -w apps/web` 35 files, 301 passed + 14 node, 0 skipped; `npm run check` with `.env.lane` exit 0 (2269 API passed); `npm run build -w apps/web` exit 0, counties in lazy chunk `3tf7tfvk1fegl.js` (842,267 B, 256,273 B gzip) and cities in `3dxcsvbiq2ez0.js` (23,029 B), neither in `overview.html`'s 12 initial scripts. Visual QA (screenshots) pending. **Part a (pure modules):** `map-projection.ts` (`fitSites`: Albers equal-area conic, parallels 29.5/45.5, rotated to the sites' circular-mean longitude, `fitExtent` on a MultiPoint; sites within 0.01° fit a 2 km box, an empty list fits the lower 48), `basemap.ts` (`loadBasemap` lazy dynamic import of `us-atlas/counties-10m.json` + `@/data/us-cities.json`, cached; `citiesForZoom`: `pop × k² ≥ 1,000,000`, largest first), `cluster.ts` (agglomerative closest-pair merge until every centre is ≥ threshold apart; stable order), `use-pan-zoom.ts` (drag, non-passive wheel, two-pointer pinch; adds `panBy` for arrow keys; `flyTo` 200 ms ease-out, one step under reduced motion). Stage 1 note C: the site card's "Inventory & Lots" link is now a pill outline button (`buttonVariants` outline sm). Red first: the four new test files failed on missing modules; `operations-board.test.tsx` failed on `min-h-11`. Green: `vitest run` of the four map test files → 23 passed; `vitest run operations-board.test.tsx context-bar.test.tsx` → 6 passed; `npm run test:unit -w apps/web` → 36 files, 302 passed + 14 node tests, 0 skipped; `npx tsc --noEmit -p apps/web` → exit 0; `npm run check` with `.env.lane` → types, lint, ruff pass, 2269 API tests passed, 0 skipped. |
| W5A-05 | done | this commit (`w5a-05`) | `site-rows.ts` with the plan's signatures (`buildSiteRows` also keeps a ranked row whose location isn't listed, by its ID, off the map); `SiteListPanel` (`rows`, controlled `query`/`onQueryChange`, `selectedId`, `onSelect(id, opener)`, optional `canSelect`): summary (serif) + "Next 7 days" line with the Sort select (Danger, Soonest shortfall, Name; localStorage `pp-overview-sort`, try/catch), search (`type=search`, "Search sites or product codes"; typing opens every group), groups as `h3 > button[aria-expanded]` with counts (empty groups hidden), rows as buttons named "<site>, <band>. <subtitle>[. Not on the map]". `AtlasMap` gains `dimmedIds?: ReadonlySet<string>` (opacity 0.35, still focusable and named; a cluster dims only when all members do). `danger-ranking.tsx`: the List view is `SiteListPanel` beside the map (list first below lg; with the inspector open, side by side from xl); the List/Table toggle moved to `RankingBody` unchanged; `DangerRanking` is now the table only (no `view` prop); the "Not on the map (no coordinates)" list shows in the Table view only. Red first: `site-rows.test.ts` failed (module missing); `atlas-list.spec.ts` 5 failed (no "Sites" region). Green: `vitest run site-rows.test.ts` 18 passed; atlas-list + atlas-ranking 19 passed; whole mocked e2e (chromium, 2 workers) 197 passed, 0 failed, 22 skipped (the `PP_RUN_CONNECTED` gates in data-explorer, data-input, operations-api, recommendations, scenario-lab, v1-connected-import, v1-connected-journey, v1-full-journey, v1-screens-evidence); the first full run had 1 failure (atlas-ranking "table alternative": the expand loop ran before the list rendered; fixed in the test by waiting for the collapsed headers); `npm run test:unit -w apps/web` 36 files, 318 passed + 14 node, 0 skipped; `npm run check` with `.env.lane` exit 0 (types, lint, ruff pass; 2269 API tests passed, 0 skipped). Specs moved to the new names: `atlas-ranking`, `v1-a11y`, `theme`, `v1-motion` (mocked, run) and `v1-full-journey`, `connected/visual-evidence.capture.ts` (connected, not run). The list rows no longer carry score, Retail reason, DC note or sales basis (L2); the Table view and the inspector still do, and W5A-06 puts them on the panel. `fiveRows` (atlas-ranking) now makes ranks #1–#3 high so they sit in the open group. Visual QA (screenshots) pending |
| W5A-06 | done | `2ed9eb5` (WIP) + this commit (`w5a-06b`) | `site-story.ts`, `site-panel.tsx`, `lib/last-comparison.ts` (key `pantrypulse.last-comparison`); one `rememberComparison` call each in `scenario-lab/results.tsx` and `decisions/decisions-view.tsx`. **Red first (WIP builder):** `site-story.test.ts` and `last-comparison.test.ts` failed on missing modules; `atlas-panel.spec.ts` failed (the list was not hidden, no chart). **Red (this commit):** with the `rememberComparison` call removed from `decisions-view.tsx`, `decisions-view.test.tsx` "remembers it for this network" → 1 failed, 14 passed (`expected null to deeply equal { …(2) }`); restored → 15 passed. **`/import` failures:** `import-upload.spec.ts:18,47` and `presenter-session.spec.ts:29` (390×844) failed at both `w5a-06b` and the base `bbda1dd` with the same cause, so not the W5A-06 diff: `<nextjs-portal>` (the `next dev` tools badge) intercepts the click on "Check and import" and on the drawer's "Presenter sign in". The overlay reports no app error ("No issues"); it shows one "Security Insight: Next.js 16.4.3 is affected by a known security vulnerability", which widens the badge into a "1 Insight" pill over bottom-left controls. Fixed in the tests: `tests/e2e/dev-overlay.ts` `hideNextDevOverlay` in those two specs → 10 passed. **Green:** whole mocked e2e suite alone (chromium, 2 workers) → 210 passed, 0 failed, 22 skipped (the `PP_RUN_CONNECTED` gates in the same 9 files as W5A-05); `npm run test:unit -w apps/web` → 38 files, 333 passed; `npm run check` with `.env.lane` → exit 0 (types, lint, ruff pass; 2269 API tests passed, 0 skipped). The `v1-motion` atlas case passed in the full run (no flake seen). Connected specs (`v1-full-journey`, `connected/visual-evidence.capture.ts`) not run; visual QA (screenshots) pending. CR-w5a-web-1 is open for the Next upgrade |
| W5A-07 | todo | — | — |
| W5A-08 | todo | — | — |
| W5A-09 | todo | — | — |

Status values: `todo`, `in progress`, `done`, `blocked (<reason or CR id>)`.

## Gates

| Gate | Commit | Result |
|---|---|---|
| `node scripts/quality/run.cjs quick` | | |
| `node scripts/quality/run.cjs full` (with `.env.lane`) | | |
| `/devkit:ship-check` | | |

## Decisions made inside the lane

- `--pp-action-soft` is an alias of `--pp-tint` (the prototype uses one sage for both) — W5A-01.
- New `--pp-warning-fill` `#d99a1c` for the medium marker and `--chart-3`; `--pp-warning` `#7d5a12` is the text and border color — W5A-01.
- `--pp-neutral` stays a mark-only color (icons, markers, borders), darkened to `#6f7c80` so it holds 3:1 on canvas, surface and surface-muted; never text — W5A-01.
- The neutral badge is `Badge variant="secondary"` (tint ground, ink text). Every current badge is `outline`, so none changes — W5A-01.
- `Card` loses its box, shadow and side padding; `CardTitle` is serif 19 px/500. `design-lab/layout.tsx` is unchanged: it inherits the root font variables and does not use the serif — W5A-01.

- The header is not sticky at 768 px and up (two rows are 118 px, and the prototype's header scrolls away); below 768 px the one-row bar stays sticky — W5A-02.
- At 768 px and up the header's sample label is the network switcher's badge in the context bar; the "Sample data — fictional" pill shows only below 768 px, where the switcher is in the drawer — W5A-02.
- In the menu row the session text ("Presenter session", "No account · read-only demo") is visually hidden below 1400 px so the row fits 1280 px; the button keeps its name — W5A-02.
- `PageActions` finds the slot with `header [data-slot='page-actions']` when it renders, so it only works inside `AppShell` — W5A-02.

## Gotchas

- `--pp-warning-fill` is 2.2:1 on canvas and 2.3:1 on surface (below 3:1 for marks), so a medium marker must keep its shape and text label (W5A-04).
- 35 files under `apps/web/src` draw their own `rounded-xl`/`rounded-lg border … bg-card` boxes instead of `Card` (only 8 files use `Card`), so the ruled `Card` does not reach them.

- Screen copy said "in the sidebar" or "from the sidebar" in 8 places; W5A-03a changed them to "in the menu" / "from the menu", with the three tests that assert the wording.
- Since W5A-03a the Overview is in the top bar's no-network-data set (`top-bar.tsx` `NO_NETWORK_DATA`): it no longer renders the fixture, so it has no "Simulated network" pill. `data-label.spec.ts` and `shell-labels.test.tsx` moved `/overview` into that group.
- `PresenterSignIn` (`shell/presenter-footer.tsx`) is the sign-in button and dialog, split out of `PresenterFooter` so the signed-out Overview opens the same dialog. Signed out, `/overview` has two "Presenter sign in" buttons (menu and page); `presenter-session.spec.ts` now starts on `/import` so its unscoped locators stay unique.
- The header is 118 px at 1280 and 1440, and 162 px at 1024 where the menu wraps. The fixture overview is 887 px tall, so at 1440×900 the page now scrolls 105 px (43 px before). `overview-layout.spec.ts:259` compared viewport positions across that scroll; it now scrolls to the top before the reset check. `network-atlas.tsx:385` still assumes a 3.5rem header (W5A-03 rewrites it).
- Pages render their own `<header>` inside main, so tests should find the shell header with `getByRole("banner")`, not `locator("header")`.
- `next dev` (16.4.3) checks npm's advisory API and, on some starts, prints "This command stopped to show the upgrade recommendation" and exits 1. This happens either before Playwright's web server is up ("was not able to start") or just after, when every test gets `ERR_CONNECTION_RESET`/`REFUSED`. Re-running continues. This explains the earlier "exit 1 with no summary" and "dev server died partway" (W5A-06). The same advisory adds the dev overlay's "1 Insight" badge; see `tests/e2e/dev-overlay.ts`.

## Lead carry-forward (2026-11-16, restored after a machine restart)

Review notes and open items the stage 2 tasks must honour. The stage 1 reviews were at `79340af` and `90741e7`.

- **Permissions:** Gabriel revoked the overnight grant. Push, PR and merge each need his approval again.
- **Builders** run in their own harness worktree.
  - Each one runs `git switch -c <task> <base>`, copies `.env.lane`, `apps/api/.env` and `apps/web/.env.local`, and runs `npm ci`.
  - The lead fast-forwards `lane/w5a-web` to their commit.
  - Use a free `PLAYWRIGHT_PORT`, for example 3017.
- **W5A-06** is the WIP commit `2ed9eb5` on branch `w5a-06` (worktree `.claude/worktrees/agent-a4f43d65b0ba067ac`); it is not on the lane.
  - In the mocked suite, 206 passed, 4 failed and 22 were skipped. The `v1-motion` atlas case is flaky under load; it passed alone twice.
  - `import-upload.spec.ts:18`, `import-upload.spec.ts:47` and `presenter-session.spec.ts:29` fail every time: a timeout waiting for a button on `/import`, with the Next dev "issues" badge showing. Not yet checked at `bbda1dd`.
  - The new `decisions-view` "remembers the comparison" test was written after the code (never seen red).
- **W5A-07** must restore the route-flow pause control ("Pause link animation", `aria-pressed`) and its tests. `v1-motion.spec.ts:82,86` still exempts `pp-supply-flow`, and `atlas-motion.ts` and `supply-flow.css` are imported by nothing until then (verifier N2).
- **W5A-08:**
  - **Duplicate picker:** with the mobile drawer open on the no-network Overview, the drawer's picker duplicates the page's picker ids (`overview-states.tsx:36` + `app-sidebar.tsx:54`; verifier A).
  - **Table view:** decide the ranking Table view with Gabriel. The approved design replaces `DangerRankingSection`, and removing a feature needs his OK.
  - **First-view height:** at 1280×720 the new rows must still show ranks #1–#3 in the first view.
- **Map limits (W5A-04b):** two sites at exactly the same point never split (their cluster stops at maximum zoom), so the list is the way to reach them. The counties data is a lazy 842 KB chunk (256 KB gzip).
- **List (W5A-05):** rows dropped the score, Retail reason, DC note and sales basis (L2 one-line rows). The Table view keeps them. The W5A-06 panel restores the DC note and the basis. The `atlas-ranking.spec.ts` fixture now makes ranks #1–#3 high.
- **Top bar (W5A-03c):** at 1280 the presenter row has about 1 px to spare under a classic 17 px Windows scrollbar. The visitor's menu row wraps to 2 lines at 1024; that is not a regression.
- **Not swept, Gabriel to decide:**
  - the boxed page panels (ux-critic stage 1 finding 1);
  - spec §4.11 "sample networks one click away": the web app has no sample-network loader, since samples come only from the install seed;
  - removing the leftover `.claude/worktrees/agent-*` worktrees and their branches.
- **Problems from before this lane** (ux-critic stage 1; not fixed here):
  - every ranked sample site is "High";
  - print at 390 overflows on the scenario hash;
  - the 390 inspector opens far below the tapped row;
  - inspector day labels wrap at 390;
  - the Settings routes table has no scroll hint;
  - Decisions shows a 2-day plan beside a 7-day effect;
  - Data Explorer is 48 cards with no summary.
- **Plan wording (verifier N5):** W5A-L01 says "population ≥ 100,000", but `pop` is Natural Earth's `pop_max` (metro). Fix that line at PR 2.
- **Stage 2 gate:**
  - the full gate with `PP19_TEST_SCHEMA_ISOLATION=1`, plus `pytest -rs` counts;
  - a production build and connected re-capture into `v1-w5a-overview/`;
  - the connected `v1-a11y`, `v1-full-journey` and `v1-connected-import` specs;
  - the verifier and the ux-critic;
  - then PR 2, with Gabriel's approval.

## Change requests

### CR-w5a-web-1 — Next.js 16.4.3 security advisory
- **File(s):** `package.json`, `apps/web/package.json`, `package-lock.json` (or, short of that, `apps/web/next.config.ts` `devIndicators: false`)
- **Exact change:** upgrade `next` past the advisory that npm's bulk advisory API reports for 16.4.3. The lead picks the version and checks it.
- **Why:** the `next dev` overlay reports "Next.js 16.4.3 is affected by a known security vulnerability". Its badge covered controls in 3 mocked e2e tests at `w5a-06b` and `bbda1dd`, and `next dev` sometimes exits on the upgrade nudge (W5A-06 row, Gotchas). `tests/e2e/dev-overlay.ts` is a per-spec workaround only.
- **Unblocks:** dropping `hideNextDevOverlay`; stable dev-server e2e runs
- **Status:** open

### CR-`<lane>`-1 — `<title>`
- **File(s):** `<lead-only or out-of-lane path>`
- **Exact change:** `<what>`
- **Why:** `<reason, with evidence>`
- **Unblocks:** `<task IDs>`
- **Status:** open | approved | rejected (decided by the orchestrator with Gabriel)

## Escalations

- `<date>` — `<task>` — reason ([ORCHESTRATION.md §5](../ORCHESTRATION.md#5-escalation-stop-and-report) item n) — smallest failing case: `<path or snippet>`
