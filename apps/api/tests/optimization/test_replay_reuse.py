"""The verifier and the heuristic probe replay only what a plan touches; the results must equal a
plain lot-by-lot replay of the whole network, on good and bad plans, and never come from another
scenario's rows."""

import random
from collections import defaultdict
from datetime import date, timedelta

import pytest

from app.schemas.v1_planning import BatchV3, InboundV3
from app.services.optimization import projection, verify
from app.services.optimization.baselines import heuristic
from app.services.optimization.projection import project_v3
from app.services.optimization.v3 import Shares, candidates, pack, quantities_of
from app.services.optimization.verify import product_violations, verify_plan
from tests.optimization.test_scale_v1 import bench_scenario

NO_LIMITS = Shares({}, {}, {}, {}, None, None)


def reference(s, packed=(), inbound_transfers=True):
    """Written from the rules, one lot and one day at a time: (day rows, sublot rows)."""
    first = s.first_planning_date
    points = [first + timedelta(days=i) for i in range(8)]
    out = defaultdict(int)
    for p in packed:
        for batch_id, units in p.splits:
            out[batch_id] += units
    lots = defaultdict(list)  # [expiry, available, id, units, sublot]
    for b in s.batches:
        lots[b.location_id, b.product_id].append(
            [b.expiry_date or date.max, first, f"b:{b.id}", b.quantity - out[b.id], None]
        )
    for i in s.inbound:
        lots[i.location_id, i.product_id].append(
            [i.expiry_date or date.max, i.arrival_date, f"i:{i.id}", i.quantity, None]
        )
    expiry = {b.id: b.expiry_date for b in s.batches}
    for p in packed if inbound_transfers else ():
        t = p.transfer
        for batch_id, units in p.splits:
            lots[t.to_location_id, t.product_id].append(
                [expiry[batch_id] or date.max, t.arrival_date, f"s:{t.id}:{batch_id}", units]
                + [(t.id, batch_id)]
            )
    demand = {(d.location_id, d.product_id): d.targets for d in s.demand}
    days, sublots = [], []
    for loc, product in sorted(set(demand) | set(lots)):
        own = sorted(lots[loc, product], key=lambda x: x[:3])
        left = {x[2]: x[3] for x in own}
        used, lost = defaultdict(list), defaultdict(int)
        rows, waste = [], []
        for day, want in zip(points, (*demand.get((loc, product), (0,) * 7), 0), strict=True):
            unmet = want
            for x in own:
                usable = x[1] <= day <= x[0]
                take = min(left[x[2]], unmet) if usable else 0
                left[x[2]] -= take
                unmet -= take
                used[x[2]].append(take)
            gone = [x[2] for x in own if x[1] <= day and x[0] < day]
            waste.append(sum(left[i] for i in gone))
            for i in gone:
                lost[i] += left[i]
                left[i] = 0
            held = sum(left[x[2]] for x in own if x[1] <= day)
            rows.append((loc, product, day, want, want - unmet, unmet, held))
        waste[1] += waste[0]  # stock that expired before day 1 is written off on day 1
        days += [(*r[:6], w, r[6]) for r, w in zip(rows[:7], waste[1:], strict=True)]
        sublots += [
            (*x[4], loc, x[3], tuple(used[x[2]][:7]), lost[x[2]]) for x in own if x[4]
        ]
    return days, sublots


def flat(rows):
    return [tuple(vars(r).values()) for r in rows]


def network(mode, seed=0):
    """The small bench network plus deliveries, pre-expired stock and a receiver with no rows."""
    rng = random.Random(seed)
    s = bench_scenario(16, 6, mode)
    first = s.first_planning_date
    extra = [
        BatchV3(id=f"old{i}", location_id=loc.id, product_id="P001", quantity=rng.randint(1, 9),
                expiry_date=first + timedelta(days=rng.randint(-2, 6)), non_expiring=False)
        for i, loc in enumerate(s.locations)
    ]
    inbound = tuple(
        InboundV3(id=f"in{i}", location_id=rng.choice(s.locations).id,
                  product_id=rng.choice(s.products).id, quantity=rng.randint(0, 30),
                  arrival_date=first + timedelta(days=rng.randint(0, 6)),
                  expiry_date=first + timedelta(days=rng.randint(0, 9)), non_expiring=False)
        for i in range(40)
    )
    bare = (s.locations[-1].id, "P002")

    def rows(items):
        return tuple(r for r in items if (r.location_id, r.product_id) != bare)

    return s.model_copy(update={
        "batches": rows((*s.batches, *extra)), "demand": rows(s.demand), "inbound": rows(inbound),
        "inbound_file_provided": True,
    })


def random_plan(s, rng):
    """Any packable quantities, feasible or not, on a third of the candidate routes."""
    wanted, left = {}, {b.id: b.quantity for b in s.batches}
    for p in s.products:
        for c in candidates(s, p.id):
            if c.route.to_location_id != s.locations[-1].id and rng.random() < 0.7:
                continue
            units = rng.randint(1, 12)
            if sum(left[b.id] for b in c.batches) < units:
                continue
            wanted[c.key] = units
            for b in c.batches:
                take = min(left[b.id], units)
                left[b.id] -= take
                units -= take
    return pack(s, wanted)


@pytest.mark.parametrize("mode", ("pantry", "retail"))
def test_projection_and_report_equal_a_lot_by_lot_replay(mode):
    for seed in range(4):
        s = network(mode, seed)
        packed = random_plan(s, random.Random(seed))
        assert ("P002", s.locations[-1].id) in {
            (p.transfer.product_id, p.transfer.to_location_id) for p in packed
        }  # a receiver with neither demand nor stock appears only with the plan
        days, sublots = reference(s, packed)
        assert flat(project_v3(s).days) == reference(s)[0]
        assert flat(project_v3(s, packed, include_inbound_transfers=False).days) == (
            reference(s, packed, inbound_transfers=False)[0]
        )
        some = {loc.id for loc in s.locations[::3]}
        assert flat(project_v3(s, packed, locations=some).days) == [r for r in days if r[0] in some]
        report = verify_plan(s, tuple(p.transfer for p in packed))
        assert (flat(report.days), flat(report.sublots)) == (days, sublots)
        assert report.packed == packed


def test_verifier_replays_untouched_series_once(monkeypatch):
    """One whole-network projection per verification; the plan adds only the series it touches.
    The probe's memo is out of its reach."""
    s = bench_scenario(16, 6, "retail")
    baseline = project_v3(s).days
    packed = pack(s, heuristic(s, "SOONEST_EXPIRY_FIRST", "UNITS", baseline).quantities)
    replayed = []
    original = projection.fefo
    monkeypatch.setattr(projection, "fefo", lambda *a: replayed.append(1) or original(*a))
    monkeypatch.setattr(verify, "_product_rows", None)  # a call would raise
    monkeypatch.setattr(verify, "_probed", None)
    assert verify_plan(s, tuple(p.transfer for p in packed)).passed
    assert verify._probed is None
    senders = {(p.transfer.from_location_id, p.transfer.product_id) for p in packed}
    receivers = {(p.transfer.to_location_id, p.transfer.product_id) for p in packed}
    assert len(replayed) == len(baseline) // 7 + len(senders | receivers) + len(senders)


def test_overdrawn_source_outranks_a_refused_route_of_an_earlier_product():
    s = bench_scenario(16, 6, "retail")
    first, last = s.products[0].id, s.products[-1].id
    keys = candidates(s, first)[0].key, candidates(s, last)[0].key
    refused, overdrawn = (p.transfer for p in pack(s, {k: 1 for k in keys}))
    s = s.model_copy(update={"batches": tuple(  # the first product's sender holds none of it now
        b for b in s.batches if (b.product_id, b.location_id) != keys[0][:2])})
    assert verify_plan(s, (refused, overdrawn)).violations == ("ROUTE_NOT_ALLOWED",)
    overdrawn = overdrawn.model_copy(update={"quantity": 100_000})
    assert verify_plan(s, (refused, overdrawn)).violations == ("SOURCE_OVERDRAWN",)


@pytest.mark.parametrize("mode", ("pantry", "retail"))
def test_probe_verdict_never_comes_from_another_scenario(mode):
    """Interleaved probes over a scenario, its emptied and its reserve-bound copy, and products."""
    s = network(mode)
    baseline = project_v3(s).days
    keys = [c.key for p in s.products[:3] for c in candidates(s, p.id)[::7]]
    senders = {k[1:2] + k[:1] for k in keys}
    emptied = s.model_copy(update={"batches": tuple(
        b.model_copy(update={"quantity": 0}) if (b.location_id, b.product_id) in senders else b
        for b in s.batches)})
    seen = set()
    for key in keys:
        for scenario in (s, emptied, s):
            found = product_violations(scenario, key[0], {key: 1}, NO_LIMITS, baseline)
            assert (found == ("SOURCE_OVERDRAWN",)) == (scenario is emptied), key
            t = quantities_of(p.transfer for p in pack(s, {key: 1}))
            assert product_violations(
                scenario, key[0], t, NO_LIMITS, baseline, changed_sender=key[1]
            ) == found
            seen.add(found)
    assert len(seen) > 1


def drawn(draw, *args):
    try:
        return [(p.transfer.id, p.transfer.arrival_date, p.splits) for p in draw(*args)]
    except ValueError as exc:
        return str(exc)


def test_probe_draw_equals_pack():
    """The probe draws a plan itself; splits and refusals must be v3.pack's, also when a plan uses
    more senders into one receiver than the k nearest."""
    s = network("retail")
    outcomes = set()
    for product in s.products:
        lanes = verify._product_rows(s, product.id).lanes
        routes = [(product.id, r.from_location_id, r.to_location_id) for r in s.routes]
        dense = [r.model_copy(update={"from_location_id": a.id, "to_location_id": b.id})
                 for r in s.routes[:1] for a in s.locations for b in s.locations[-2:] if a != b]
        crowded = s.model_copy(update={"routes": tuple(dense)})
        crowded_lanes = verify._product_rows(crowded, product.id).lanes
        for units in (1, 5, 400, -1):
            for scenario, known, keys in (
                (s, lanes, routes[:1]), (s, lanes, routes[::9]), (s, lanes, routes),
                (crowded, crowded_lanes, list(crowded_lanes)),
            ):
                wanted = dict.fromkeys(keys, units)
                # as the probe always packed: only the plan's own routes compete for the k nearest
                own = tuple(r for r in scenario.routes
                            if (product.id, r.from_location_id, r.to_location_id) in wanted)
                expected = drawn(pack, scenario.model_copy(update={"routes": own}), wanted)
                assert drawn(verify._draw, known, wanted) == expected, (product.id, units)
                outcomes.add(expected if isinstance(expected, str) else "PACKED")
    assert outcomes == {"PACKED", "NEGATIVE_QUANTITY", "SOURCE_OVERDRAWN", "ROUTE_NOT_ALLOWED"}


def test_probe_refuses_a_quantity_no_transfer_can_hold():
    """v3.pack refuses more units than one transfer record allows; the probe builds no record, so it
    must refuse them too, with the same words."""
    s = network("retail")
    product = s.products[0].id
    lane = next(iter(verify._product_rows(s, product).lanes.values()))
    lot = lane.batches[0].model_copy(update={"quantity": 100_000})
    s = s.model_copy(update={
        "batches": (lot, lot.model_copy(update={"id": f"{lot.id}-2"})),
        "routes": (lane.route,),
    })
    lanes = verify._product_rows(s, product).lanes
    found = [drawn(verify._draw, lanes, {lane.key: units}) for units in (100_000, 100_001)]
    assert found == [drawn(pack, s, {lane.key: units}) for units in (100_000, 100_001)]
    assert isinstance(found[0], list) and "less than or equal to 100000" in found[1]
