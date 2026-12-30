"""Time one full or-comparison.v3 per mode and write its complete result for comparison.

    cd apps/api && taskset -c 0-5 .venv/bin/python ../../perf/bench_compare.py --mode pantry --out DIR
    ... --measure UNITS    # Retail only: half the run

--products below 500 is not repeatable: larger capacity shares push some solves past the 5 s cap.

Prints wall seconds per measure and the SHA-256 of the full ComparisonResultV3 JSON. The hash is
only comparable when no product ended FEASIBLE (a solve cut off by the 5 s wall-clock cap).
"""

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "apps/api"), str(ROOT / "scripts/or")]

import bench_v1  # noqa: E402

from app.services.optimization.compare import compare_methods  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--mode", choices=("pantry", "retail"), required=True)
parser.add_argument("--products", type=int, default=500)
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("--measure", choices=("UNITS", "USD"))
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
scenario = bench_v1.generate(100, args.products, args.mode)
record = {"mode": args.mode, "products": args.products, "seconds": {}, "sha256": {}, "feasible": {}}
measures = ("UNITS", "USD") if args.mode == "retail" else ("UNITS",)
for measure in (args.measure,) if args.measure else measures:
    t0 = time.perf_counter()
    result = compare_methods(scenario, bench_v1.METHODS[args.mode], measure,
                             scenario_id="00000000-0000-4000-8000-00000000b005",
                             scenario_hash="0" * 64)
    record["seconds"][measure] = round(time.perf_counter() - t0, 2)
    assert all(m.verified for m in result.methods), [m.failure_reason for m in result.methods]
    text = result.model_dump_json(indent=1)
    (args.out / f"{args.mode}-{args.products}-{measure}.json").write_text(text)
    record["sha256"][measure] = hashlib.sha256(text.encode()).hexdigest()[:16]
    record["feasible"][measure] = sum(p.native_status == "FEASIBLE" for m in result.methods
                                      for p in m.products)
record["total"] = round(sum(record["seconds"].values()), 2)
record["peak_rss_mb"] = bench_v1.peak_rss_mb()
print(json.dumps(record))
