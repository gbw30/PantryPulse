# covers: V1-A17
"""Per-product work: the methods read the scenario a fixed number of times, not once per product,
every per-product rule gives the same answer on the slice as on the scenario, and the products of
a large network are planned in forked processes with the results of the serial loop."""

import multiprocessing
import os
from dataclasses import replace

import pytest

from app.services.optimization import decompose, methods
from app.services.optimization.baselines import surplus
from app.services.optimization.decompose import at_risk, protected_senders, solve_each, split
from app.services.optimization.methods import run_method
from app.services.optimization.product_model import build_product_model, one_unit_protected
from app.services.optimization.projection import project_v3
from app.services.optimization.retail import ProductOutcome
from app.services.optimization.v3 import by_product, candidates, pack
from app.services.optimization.verify import only_product
from tests.optimization.test_scale_v1 import bench_scenario

ROWS = ("batches", "demand", "donations", "inbound", "reserves")


class Counted(tuple):
    """Counts how often one of the scenario's own row tables is read from start to end."""

    passes = 0

    def __iter__(self):
        Counted.passes += 1
        return super().__iter__()


def passes(products, mode, method):
    s = bench_scenario(16, products, mode)
    risky = at_risk(s, project_v3(s).days)
    s = s.model_copy(update={f: Counted(getattr(s, f)) for f in ROWS})
    Counted.passes = 0
    assert run_method(s, method, "UNITS").verified
    return len(risky), Counted.passes


METHODS = pytest.mark.parametrize(
    ("mode", "method"),
    [
        ("pantry", "EQUAL_SHARE"),
        ("pantry", "MOST_URGENT_FIRST"),
        ("pantry", "EGP_PI_INSPIRED"),
        ("retail", "SOONEST_EXPIRY_FIRST"),
        ("retail", "RETAIL_OPTIMIZED"),
    ],
)


@METHODS
def test_scenario_passes_do_not_grow_with_products(mode, method):
    (few, small), (many, large) = passes(4, mode, method), passes(12, mode, method)
    assert few < many
    assert small == large


@pytest.mark.parametrize("mode", ("retail", "pantry"))
def test_slice_gives_every_rule_the_same_answer(mode):
    s = bench_scenario(16, 6, mode)
    baseline = project_v3(s).days
    risky = at_risk(s, baseline)
    subs = by_product(s, risky)
    assert subs == {p: only_product(s, p) for p in risky}
    cands = {p: candidates(s, p) for p in risky}
    parts = split(s, baseline, risky, "UNITS", cands)
    for p, sub in subs.items():
        rows = [d for d in baseline if d.product_id == p]
        senders = protected_senders(s, baseline, p)
        assert candidates(sub, p) == cands[p]
        assert protected_senders(sub, rows, p) == senders
        full, cut = one_unit_protected(s, p), one_unit_protected(sub, p)
        assert [cut(c) for c in cands[p]] == [full(c) for c in cands[p]]
        assert [surplus(sub, p, loc) for loc in sorted(senders)] == [
            surplus(s, p, loc) for loc in sorted(senders)
        ]
        models = [
            build_product_model(x, p, cands[p], parts.shares[p], rows, senders).model.proto
            for x in (s, sub)
        ]
        assert str(models[0]) == str(models[1])


def test_pack_uses_the_full_candidate_set_of_each_receiver():
    """pack only looks at routes into the plan's receivers; the k-nearest cut must not change."""
    s = bench_scenario(16, 6)
    every = {p.id: candidates(s, p.id, k=len(s.routes)) for p in s.products}
    kept = {c.key for p in s.products for c in candidates(s, p.id, k=2)}
    verdicts = set()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr("app.services.optimization.v3.K_NEAREST", 2)
        for c in (c for cands in every.values() for c in cands):
            if c.key in kept:
                (packed,) = pack(s, {c.key: 1})
                batch = next(b for b in c.batches if b.quantity)
                assert packed.transfer.id == c.id and packed.splits == ((batch.id, 1),)
            else:
                with pytest.raises(ValueError, match="ROUTE_NOT_ALLOWED"):
                    pack(s, {c.key: 1})
            verdicts.add(c.key in kept)
    assert verdicts == {True, False}


@pytest.mark.parametrize("key", [("P000", "H000", "nowhere"), ("none", "H000", "R001")])
def test_pack_rejects_unknown_ids(key):
    with pytest.raises(ValueError, match="ROUTE_NOT_ALLOWED"):
        pack(bench_scenario(16, 2), {key: 1})


@pytest.fixture
def forked(monkeypatch):
    """Fork two processes even for a handful of products."""
    monkeypatch.setattr(decompose, "MIN_PARALLEL", 1)
    monkeypatch.setattr(decompose, "PROCESSES", 2)


@METHODS
def test_forked_products_give_the_serial_result(mode, method, monkeypatch):
    s = bench_scenario(16, 12, mode)
    # The slowest product needs about half the 5 s cap on a fast machine. A solve that hits the cap
    # stops wherever the clock caught it, so give both runs time to finish.
    serial = run_method(s, method, "UNITS", search_seconds=100)
    monkeypatch.setattr(decompose, "MIN_PARALLEL", 1)
    assert serial.verified and serial.transfers
    assert {p.native_status for p in serial.products} <= {None, "OPTIMAL"}
    assert run_method(s, method, "UNITS", search_seconds=100) == serial


@METHODS
def test_forked_products_keep_the_method_deadline(mode, method, forked):
    s = bench_scenario(16, 12, mode)
    result = run_method(s, method, "UNITS", method_seconds=0)
    assert not result.verified and result.transfers == ()
    assert result.failure_reason.startswith("METHOD_TIME_LIMIT:P")


def test_solve_each_forks_and_leaves_no_process_behind(forked):
    found = solve_each(lambda p: (p, os.getpid()), {"b", "a", "c"})
    assert list(found) == ["a", "b", "c"]  # product order, whatever finished first
    assert all(p == q and pid != os.getpid() for p, (q, pid) in found.items())
    assert multiprocessing.active_children() == []


def test_solve_each_raises_what_a_product_raised(forked):
    def work(p):
        raise ValueError(p)

    with pytest.raises(ValueError, match="a"):
        solve_each(work, {"a", "b"})
    assert multiprocessing.active_children() == []


@pytest.mark.parametrize(
    ("mode", "method"), [("retail", "RETAIL_OPTIMIZED"), ("pantry", "CLASSICAL_GP")]
)
@pytest.mark.parametrize("crowded", ["UNKNOWN", "FEASIBLE"])
@pytest.mark.parametrize("alone", ["solved", "UNKNOWN"])
def test_a_product_capped_in_the_pool_is_solved_again_alone(
    mode, method, crowded, alone, forked, monkeypatch
):
    """The cap is wall time, so solves that share the machine get less search than a serial run."""
    s = bench_scenario(16, 12, mode)
    with monkeypatch.context() as patch:
        patch.setattr(decompose, "MIN_PARALLEL", 10**9)
        serial = run_method(s, method, "UNITS")
    name = f"solve_{mode}_product"
    real, parent = getattr(methods, name), os.getpid()

    def capped(s, product_id, *args, **kwargs):
        found = real(s, product_id, *args, **kwargs)
        status = alone if os.getpid() == parent else crowded
        if status == "UNKNOWN":
            return ProductOutcome(product_id, "UNKNOWN", {}, None, None)
        return found if status == "solved" else replace(found, native_status=status, gap="0.1")

    monkeypatch.setattr(methods, name, capped)
    result = run_method(s, method, "UNITS")
    if alone == "solved":
        assert result == serial
    elif crowded == "FEASIBLE":  # nothing better alone: the pool's plan stands
        assert result.verified and result.transfers == serial.transfers
    else:
        assert result.failure_reason.startswith("NO_SOLUTION:P")


def test_a_failed_fork_is_raised_and_leaves_no_process_behind(forked, monkeypatch):
    real, forks = os.fork, []

    def fork():
        forks.append(1)
        if len(forks) == 2:
            raise BlockingIOError("Resource temporarily unavailable")
        return real()

    monkeypatch.setattr(os, "fork", fork)
    with pytest.raises(BlockingIOError):
        solve_each(str, {"a", "b"})
    left = multiprocessing.active_children()
    for child in left:  # or this test process would wait for them when it exits
        child.kill()
    assert left == []
