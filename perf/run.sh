#!/usr/bin/env bash
# One benchmark, N runs, one line per run. Usage: perf/run.sh <target> [runs] [out-dir]
# Targets: pantry retail import backend browser. Needs .env.lane (own *_test database).
set -euo pipefail
cd "$(dirname "$0")/.."
target=$1; runs=${2:-3}; out=$(realpath -m "${3:-artifacts/perf}"); mkdir -p "$out"
set -a; . ./.env.lane; set +a
unset DATABASE_URL  # tests/test_health.py requires it unset
PY=$PWD/apps/api/.venv/bin/python
exec 9>/tmp/pp-perf-bench.lock; flock 9  # one benchmark at a time on this machine, across worktrees
for i in $(seq "$runs"); do
  t0=$(date +%s.%N)
  case $target in
    pantry|retail) (cd apps/api && taskset -c 0-5 "$PY" ../../perf/bench_compare.py --mode "$target" --out "$out") ;;
    import) (cd apps/api && taskset -c 0-5 "$PY" scripts/bench_import.py --out "$out/import.json" >/dev/null && "$PY" -c "import json,sys;print(json.load(open(sys.argv[1]))['seconds'])" "$out/import.json") ;;
    backend) (cd apps/api && uv run --frozen pytest -q --junitxml="$out/backend.xml" ${PYTEST_EXTRA:-} > "$out/backend.log" 2>&1 || echo "backend FAILED"; tail -1 "$out/backend.log") ;;
    browser) (cd apps/web && PP_E2E_PRODUCTION=1 PLAYWRIGHT_JUNIT_OUTPUT_FILE="$out/browser.xml" npx playwright test ${PW_EXTRA:---workers=1} --reporter=line,junit > "$out/browser.log" 2>&1 || echo "browser FAILED"; grep -E "^ +[0-9]+ (passed|failed|flaky|skipped)" "$out/browser.log" | tr '\n' ' ') ;;
  esac
  echo "$target run $i: $(python3 -c "import time;print(round(time.time()-$t0,1))") s"
done
