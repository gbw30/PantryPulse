# Perf sweep

Baseline code: `4e3cbd7` (`lane/w5a-web`). Benchmarks: `perf/run.sh <pantry|retail|import|backend|browser> [runs]` on branch `perf/baseline`.
Machine: Intel Core Ultra 9 285H, 16 CPUs, 15 GiB RAM, WSL2 6.18.58.1. Comparison and import are pinned to CPUs 0-5, the worker's 6-CPU ceiling. One benchmark at a time (`flock`).

## Results (2026-12-27)

Median wall seconds. Old and new code ran in turns on the same machine, with no other benchmark running. "Before" is the task base `a45d81c`.

| Change | Before | After | Speedup | Branch |
| :- | -: | -: | -: | :- |
| Comparison: replay only what a plan touches (item 1) | pantry 224.4, retail 307.9 | 168.6, 144.8 | 1.3x, 2.1x | `perf/1-E` `3394320` |
| Comparison: one slice per product, six processes (item 2) | pantry 224.4, retail 307.9 | 75.6, 118.4 | 3.0x, 2.6x | `perf/2-C` `163c38c` |
| **Items 1 and 2 together** | pantry 224.4, retail 307.9 | **37.3, 51.1** | **6.0x, 6.0x** | `perf/combined` `b292052` |
| Browser suite, 3 workers on 4 CPUs (item 3) | 175.3 | 107.0 | 1.6x | `perf/3-D` `a1e6c9c` |
| Browser suite, 1 worker on 4 CPUs, as in CI (item 3) | 298.5 | 247.6 | 1.2x | same |
| Backend suite, `--shards 3` (item 4) | 320.1 | 129.9 | 2.5x | `perf/4-E` `a96c86a` |
| Import, 4.5 M history rows (item 5) | 49.6 | 33.1 | 1.5x (row checking alone 24.0 to 7.8, 3.1x) | `perf/5-E` `18dedae` |

- **Runs:** three each, five for import. The comparison rows were measured on the final code. The browser and backend rows are from before the review fixes; one run each on the final code gave 102.1 (3 workers), 242.1 (1 worker) and 124.3, against 173.4 (3 workers) and 343.9 for the base. The 1-worker base was not repeated.
- **All five together** (`perf/combined`, one run each except the comparison): browser 100.4 with 3 workers, backend 145.2 with 67 more tests, import 25.7 against 43.8.
- **Memory:** a comparison's main process peaks lower than before. The six processes together were about 2 GiB (shared pages counted once) at 100 x 500, under the worker's 8 GiB.
- **Correctness:** all 48 comparison outputs (24 before the review fixes, 24 after) have the baseline hashes with 0 FEASIBLE. The backend runs the same 2269 tests, all passed, plus 3 new ones for `--shards`. The browser suite runs the same 275 ids, 22 skipped on both sides.
- One final 2-C retail run spanned a computer sleep. Its time is the benchmark's own 116.1 s plus the usual 2.3 s of start-up.
- **Full gate** on `perf/combined` (`node scripts/quality/run.cjs full`): all eight checks passed, 2026-12-27.

### What the reviews found

A separate reviewer who had not written the change tried to break each one.

| Change | Found | State |
| :- | :- | :- |
| 1-E | The heuristic probe no longer refused more than 100,000 units on one route | Fixed, tested. `verify_plan` was identical in 42,600 calls |
| 2-C | Six solves at once get less search into the 5 s wall-time cap, so capped products got worse plans; a failed fork left the job hanging | Fixed, tested, reviewed again. A capped product is solved again alone |
| 3-D | A job poll four times too slow passed; the canary-first order broke the sign-in limit at 3 connected workers; a frame added during a scan was missed | Fixed. First and last confirmed with the reviewer's cases; the 3-worker connected run was not repeated |
| 4-E | A skip in a child process crashed the report and hid later failures; a killed run left its shards running | Fixed, tested |
| 5-E | Nothing wrong in about 47,700 generated files | No change |

### Limits and open points

- **Networks with many capped products gain nothing from 2-C.** At 100 x 60 retail, where 11 of 24 solved products hit the cap, the method takes 69 s against 63 s with one process. At 500 products none hit it.
- **CI gains are not proven.** They need a push. CI still runs the browser suite with 1 worker.
- 2-C: a pool process killed for memory is recorded as `HANDLER_FAILED`, not `CHILD_EXITED_ABNORMALLY`. The container's own memory and CPU limits were not tested.
- 4-E: warnings from child processes are missing from the summary, and a hung shard has no timeout (nor does a hung test without shards).
- 5-E: a history file with millions of distinct dates and no as-of date can use about 340 MB instead of 34 MB.
- **Intermittent browser failures.** `presenter-session.spec.ts:98` and `atlas-routes.spec.ts:67` also fail on the base. `atlas-panel.spec.ts:245` failed once on `perf/3-D` and never on the base, but passed 270 of 270 repeats on each. It can read the recorded animation before the browser reports its start, and 3-D changes nothing that test uses. Cause not proven.
- Existing bug, not fixed: a history row dated 9999-12-31 with no as-of date raises `OverflowError` in `_default_as_of`.
- Next limit of the import: writing the rows (`staging.py`) and the database load.

### Tried and dropped

One screening run each, wall seconds. Import shows the job's `step`.

| Item | Base | Kept | Dropped |
| :- | :- | :- | :- |
| 1. Projection and verification (pantry / retail) | 180 / 267 | E 135.6 / 124.6 | B 135.6 / 128.5, C 133.1 / 133.0, D 137.0 / 142.2: about as fast. B is a larger change; C and D cache results that depend on the plan. A not timed: its second check reused a cached first check |
| 2. Per-product rescans (pantry / retail) | 180 / 267 | C 64.7 / 101.2 | A 97.0 / 225.0, B 91.4 / 129.7, D 90.4 / 126.1, E 92.7 / 131.4: slower |
| 3. Browser suite, 3 workers | 175 | D 97.8 | B 114.1, C 116.4, E 105.7: slower. A 119.8: faster than D with 1 worker (193.1 against 232.1), but it changes the sign-in helper of 22 connected tests that skip locally |
| 4. Backend suite | 320 to 334 | E 124.7 | C 119.4: within 5%, larger change. B 201.7, A 238.6, D 287.4: slower |
| 5. Import row checking | 22.3 to 22.9 | E 7.2 | A 8.0, B 8.7, D 8.7, C 13.0: slower |

No attempt reached 10x on a full run.

## Baseline (2026-12-25, wall seconds)

| Target | Runs | Median | Gate |
| :- | :- | -: | :- |
| Pantry comparison, 100 x 500 | 259.9, 255.2, 283.0 | 259.9 | sha256 UNITS `1eae4bd1fd39bc71`, 0 FEASIBLE |
| Retail comparison, 100 x 500, both measures | 325.3, 319.7, 322.9 | 322.9 | sha256 UNITS `6bc75e6f04a854d3`, USD `b24e75f6e3a03d4e`, 0 FEASIBLE |
| Import, 4.5 M history rows | 46.0, 56.2, 54.9 | 54.9 | import and staging tests |
| Backend suite | 387.5, 379.3, 372.8 | 379.3 | 2269 passed, 0 skipped |
| Browser suite, 1 worker, mocked API | about 319, 332.4, 319.5 | about 319.5 | 252 passed, 22 connected skipped, 1 known failure |

- The first browser run stopped before its wall time was printed; about 319 s is the time in its junit file.
- All three runs of each comparison gave the same hash. Hashes repeat only at 500 products: at 100, some solves hit the time cap.
- `docs/testing/evidence/bench-2026-11-15.json` has pantry 204.5 s and retail 145.6 + 151.2 s. The optimization code has not changed since, so the slower times here come from the machine or setup.
- **These baselines are too slow, so don't use them to prove a gain.** After a reboot, with little else running, the same commit took 190.1 s for pantry and 290.4 s for retail (one run each, with py-spy attached, same hashes). Other work on the machine had slowed the runs in the table. Every change must be compared with a fresh baseline run in the same quiet session. The other targets were also faster after the reboot (one run each): backend 339.2 s, browser 285.8 s, import 34.9 s in the job (py-spy attached) against 40.0 to 49.9 s before.
- Known failure on the untouched baseline: `apps/web/tests/e2e/presenter-session.spec.ts:98` finds two "Presenter sign in" buttons. It failed 8 of 10 repeats. Not caused by this sweep.
- Second intermittent failure on the untouched baseline: `apps/web/tests/e2e/atlas-routes.spec.ts:67`, where a route label covers a marker. It failed 1 of 20 repeats. Not caused by this sweep.
- CI `full` job, run 43775434125: 1135 s, of which browser 593 s (52%) and backend tests 394 s (35%).

## Bottlenecks, worst first

Shares are from py-spy at the full size. Items 1 and 2 do not double count: time under both is given to item 1.

- [x] **1. Comparison: projection and verification.** 44% of pantry, 68% of retail. Best possible 1.8x / 3.1x. Every lot and day of the whole network is rebuilt for each method, and again per product check.
      `apps/api/app/services/optimization/projection.py:177`, `kernel.py:35`, `verify.py:138,275,371`
- [x] **2. Comparison: per-product rescans.** A further 32% of pantry, 11% of retail. Best possible 1.5x / 1.1x; with item 1, 4.2x / 4.8x. Each product scans all ~70k batches and all routes again.
      `baselines.py:113,132`, `v3.py:99,140`, `packing.py:9`, `decompose.py:63,80,104`, `product_model.py:203,221` (same folder)
- [x] **3. Browser suite.** 52% of the CI job. Best possible for the job 2.1x. One worker; a single run with 4 workers took 185.0 s and passed.
      `.github/workflows/pantrypulse-ci.yml:153`, `apps/web/playwright.config.ts`, `apps/web/tests/e2e/`
- [x] **4. Backend suite.** 35% of the CI job. Best possible for the job 1.5x. Serial, about half of it waiting. The longest single test is a deliberate 31 s sleep.
      `apps/api/tests/`: test_supervisor 41 s, samples/test_seed 38 s, optimization/test_actions 32 s, test_long_solver_runtime 31 s, test_forecast_api_postgres 30 s, test_worker_slice 24 s
- [x] **5. Import: row validation.** 59% of the import. Best possible 2.4x.
      `apps/api/app/services/imports/validate.py:199,251,341,469`

Items 3 and 4 can be proven locally only. The CI gain needs a push.

## Not taken

- Forecast job, 50k series: 30-32 s under a 300 s ceiling, spread over many small parts.
- CP-SAT solving: 14-15% of a comparison, fixed by the model and seed. `audit_model`: 7-8%, a safety check.
- Import database load (24%) and load-file writing (5%): smaller than validation; look again once item 5 lands.
