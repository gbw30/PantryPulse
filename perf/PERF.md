# Perf sweep

Baseline code: `4e3cbd7` (`lane/w5a-web`). Benchmarks: `perf/run.sh <pantry|retail|import|backend|browser> [runs]` on branch `perf/baseline`.
Machine: Intel Core Ultra 9 285H, 16 CPUs, 15 GiB RAM, WSL2 6.18.58.1. Comparison and import are pinned to CPUs 0-5, the worker's 6-CPU ceiling. One benchmark at a time (`flock`).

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

- [ ] **1. Comparison: projection and verification.** 44% of pantry, 68% of retail. Best possible 1.8x / 3.1x. Every lot and day of the whole network is rebuilt for each method, and again per product check.
      `apps/api/app/services/optimization/projection.py:177`, `kernel.py:35`, `verify.py:138,275,371`
- [ ] **2. Comparison: per-product rescans.** A further 32% of pantry, 11% of retail. Best possible 1.5x / 1.1x; with item 1, 4.2x / 4.8x. Each product scans all ~70k batches and all routes again.
      `baselines.py:113,132`, `v3.py:99,140`, `packing.py:9`, `decompose.py:63,80,104`, `product_model.py:203,221` (same folder)
- [ ] **3. Browser suite.** 52% of the CI job. Best possible for the job 2.1x. One worker; a single run with 4 workers took 185.0 s and passed.
      `.github/workflows/pantrypulse-ci.yml:153`, `apps/web/playwright.config.ts`, `apps/web/tests/e2e/`
- [ ] **4. Backend suite.** 35% of the CI job. Best possible for the job 1.5x. Serial, about half of it waiting. The longest single test is a deliberate 31 s sleep.
      `apps/api/tests/`: test_supervisor 41 s, samples/test_seed 38 s, optimization/test_actions 32 s, test_long_solver_runtime 31 s, test_forecast_api_postgres 30 s, test_worker_slice 24 s
- [ ] **5. Import: row validation.** 59% of the import. Best possible 2.4x.
      `apps/api/app/services/imports/validate.py:199,251,341,469`

Items 3 and 4 can be proven locally only. The CI gain needs a push.

## Not taken

- Forecast job, 50k series: 30-32 s under a 300 s ceiling, spread over many small parts.
- CP-SAT solving: 14-15% of a comparison, fixed by the model and seed. `audit_model`: 7-8%, a safety check.
- Import database load (24%) and load-file writing (5%): smaller than validation; look again once item 5 lands.
