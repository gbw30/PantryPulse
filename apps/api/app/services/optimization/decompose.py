"""Per-product decomposition (decisions/W0-optimizer-decomposition.md, W1-S05).

At-risk screen on the frozen no-transfer projection, and the advance split of every shared limit,
weight = need × handling_units_per_unit, times unit_value_usd in Retail USD mode (CR-w1-solver-2):
- a receiver's limits (route into it, receiving, storage) go only to the products with positive
  need at that receiver, by allot (localized split, Gabriel 2026-11-07);
- sender dispatch, global handling and the cost budget: share_p = floor(cap × weight_p / Σ weight)
  over the products that can use them.
Products whose share still can't move one unit (including storage on the days the unit waits
at the receiver for its first short day) are reported, never optimized. The union of the
per-product plans is re-checked by verify.verify_plan against the raw scenario.
"""

import ctypes
import gc
import os
import signal
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from fractions import Fraction
from math import lcm
from multiprocessing import active_children, get_context

from app.services.optimization.product_model import _unit_cost, one_unit_protected
from app.services.optimization.v3 import (
    HUB_ROLES,
    Candidate,
    Shares,
    by_product,
    dates,
    window_days,
)

PROCESSES = 6  # the worker's CPU limit (compose.compute.yaml)
MIN_PARALLEL = 24  # with fewer products the forks cost more than they save

_work = None  # set in each forked process only: solve_each's callable (closures don't pickle)


def solve_each(work, products, recheck=None) -> dict:
    """{product: work(product)}, in product order. After split the products are independent, so a
    large network runs in forked processes that read the parent's scenario in place. Every solve
    keeps its own seed, single worker and cap, so one that finishes gives the same plan at any
    process count. recheck(product, found) may replace a pooled result: it runs here, one product
    at a time, once the processes are gone."""
    products = sorted(products)
    cpus = len(os.sched_getaffinity(0)) if sys.platform == "linux" else 1
    size = min(PROCESSES, cpus)
    if size < 2 or len(products) < MIN_PARALLEL:
        return {p: work(p) for p in products}
    try:
        with ProcessPoolExecutor(size, get_context("fork"), _adopt, (work, os.getpid())) as pool:
            found = dict(zip(products, pool.map(_run, products), strict=True))
    except BaseException:
        # A fork that fails while the pool starts leaves the earlier ones, and exit waits for them.
        for child in active_children():
            child.kill()
            child.join()
        raise
    return {p: recheck(p, o) for p, o in found.items()} if recheck else found


def _adopt(work, parent) -> None:
    global _work
    _work = work
    gc.freeze()  # a full collection here would copy the parent's memory page by page
    ctypes.CDLL(None).prctl(1, signal.SIGKILL)  # PR_SET_PDEATHSIG: never outlive the method
    if os.getppid() != parent:
        os._exit(70)


def _run(product_id):
    return _work(product_id)


def floor_shares(cap: int, weights) -> dict:
    """share_p = floor(cap × weight_p / Σ weight); never sums above cap (0 when Σ weight = 0)."""
    total = sum(weights.values())
    return {p: (cap * w // total if total else 0) for p, w in weights.items()}


def allot(cap: int, weights: dict, handling: dict) -> dict:
    """Localized split of one limit (Gabriel, 2026-11-07), shares in handling units.

    Proportional floor shares, rounded down to whole units. A product whose share can't fit one
    unit gets exactly one unit's handling, largest weight then product id first, while capacity
    lasts (else 0: starved); the rest is split proportionally among the others. Never sums above
    cap; zero weight gets 0.
    """

    def proportional(room, products):
        total = sum(weights[p] for p in products)
        return {
            p: (room * weights[p] // total // handling[p] * handling[p] if total else 0)
            for p in products
        }

    positive = {p for p, w in weights.items() if w > 0}
    small: set = set()  # products held to one unit; grows until the others all fit
    while True:
        others = positive - small
        room = max(0, cap - sum(handling[p] for p in small))
        grown = {p for p, v in proportional(room, others).items() if v < handling[p]}
        if not grown:
            break
        small |= grown
    out = dict.fromkeys(weights, 0)
    left = cap
    for p in sorted(small, key=lambda p: (-weights[p], p)):
        if left >= handling[p]:
            out[p], left = handling[p], left - handling[p]
    out |= proportional(left, positive - small)
    return out


def need(s, baseline, *, by_location=False) -> dict:
    """Retail: lost sales + expired units over 7 days. Pantry: unmet inside the window.
    Keyed by product, or by (product, location)."""
    window = set(dates(s)[: window_days(s)])
    out = defaultdict(int)
    for d in baseline:
        key = (d.product_id, d.location_id) if by_location else d.product_id
        out[key] += (
            d.unmet + d.expired if s.mode == "RETAIL" else (d.unmet if d.day in window else 0)
        )
    return dict(out)


def at_risk(s, baseline) -> set[str]:
    return {p for p, units in need(s, baseline).items() if units > 0}


def protected_senders(s, baseline, product_id) -> set[str]:
    """Locations that serve their whole seven-day forecast and keep their reserve with no plan.

    A pantry or store with no demand row has unknown demand (no available forecast; never zero),
    so it has no provable surplus and never sends (W4-03). Hubs/DCs have no demand of their own.
    """
    floors = {r.location_id: r.floor for r in s.reserves if r.product_id == product_id}
    roles = {loc.id: loc.role for loc in s.locations}
    known = {d.location_id for d in s.demand if d.product_id == product_id}
    ok = defaultdict(lambda: True)
    for d in baseline:
        if d.product_id == product_id:
            ok[d.location_id] &= not d.unmet and d.on_hand >= floors.get(d.location_id, 0)
    return {
        loc for loc, good in ok.items() if good and (loc in known or roles[loc] in HUB_ROLES)
    }


@dataclass(frozen=True)
class Split:
    shares: dict[str, Shares]
    starved: frozenset[str]


def split(s, baseline, products, measure, cands: dict[str, tuple[Candidate, ...]]) -> Split:
    info = {p.id: p for p in s.products}
    needs = need(s, baseline)
    exact = {}
    for p in products:
        w = Fraction(needs.get(p, 0) * info[p].handling_units_per_unit)
        exact[p] = w * Fraction(info[p].unit_value_usd) if measure == "USD" else w
    # One common positive scale turns the rational weights into integers; floors are unchanged.
    scale = lcm(*(w.denominator for w in exact.values())) if exact else 1
    weight = {p: int(w * scale) for p, w in exact.items()}
    days = dates(s)
    local = need(s, baseline, by_location=True)
    users = defaultdict(set)  # limit key -> products that can use it
    for p in products:
        for c in cands[p]:
            frm, to = c.route.from_location_id, c.route.to_location_id
            users["dispatch", frm].add(p)
            if local.get((p, to), 0) > 0:  # a receiver's limits: products with need there
                users["route", frm, to].add(p)
                users["receiving", to, c.arrival].add(p)
                users["storage", to].add(p)

    floored: dict = {}
    allotted: dict = {}
    handling_of = {p: info[p].handling_units_per_unit for p in products}

    def share(cap, p, key=None):
        """This product's share of one limit (allot for a receiver's limits, else floor)."""
        if cap is None:
            return None
        if key and key[0] in ("route", "receiving", "storage"):
            if (key, cap) not in allotted:
                mine = users[key]
                allotted[key, cap] = allot(cap, {q: weight[q] for q in mine}, handling_of)
            return allotted[key, cap].get(p, 0)
        if (key, cap) not in floored:
            mine = users[key] if key else products
            floored[key, cap] = floor_shares(cap, {q: weight[q] for q in mine})
        return floored[key, cap].get(p, 0)

    caps = {c.location_id: c for c in s.capacities}
    routes = {(r.from_location_id, r.to_location_id): r for r in s.routes}
    handling = defaultdict(int)  # baseline stock in handling units, every product
    for d in baseline:
        handling[d.location_id, d.day] += d.on_hand * info[d.product_id].handling_units_per_unit
    rows = defaultdict(list)
    for d in baseline:
        rows[d.product_id].append(d)
    subs = by_product(s, products)
    window = days[: window_days(s)]
    shares, starved = {}, set()
    for p in sorted(products):
        h = info[p].handling_units_per_unit
        route, dispatch, receiving, storage = {}, {}, {}, {}
        for c in cands[p]:
            frm, to = c.route.from_location_id, c.route.to_location_id
            route[frm, to] = share(routes[frm, to].capacity_per_batch, p, ("route", frm, to))
            if frm not in dispatch:
                limit = caps[frm].dispatch if frm in caps else None
                dispatch[frm] = share(limit, p, ("dispatch", frm))
            if (to, c.arrival) not in receiving:
                limit = caps[to].receiving if to in caps else None
                receiving[to, c.arrival] = share(limit, p, ("receiving", to, c.arrival))
            if (to, days[0]) not in storage:
                limit = caps[to].storage if to in caps else None
                for day in days:
                    room = None if limit is None else max(0, limit - handling[to, day])
                    storage[to, day] = share(room, p, ("storage", to))
        budget = share(s.cost_budget_minor, p)
        shares[p] = Shares(
            route,
            dispatch,
            receiving,
            storage,
            share(s.global_handling, p),
            None if budget is None else Fraction(budget),
        )
        senders = protected_senders(subs[p], rows[p], p)
        usable = [  # a protected sender to a receiver with need (the localized split's users)
            c
            for c in cands[p]
            if c.route.from_location_id in senders and local.get((p, c.route.to_location_id), 0) > 0
        ]
        short = {(d.location_id, d.day) for d in rows[p] if d.unmet > 0}

        def fits(c, sh=shares[p], h=h, short=short):
            frm, to = c.route.from_location_id, c.route.to_location_id
            unit_cost = _unit_cost(c.route, h)
            # The unit sits in storage at the receiver until its first short day in the window.
            waiting = []
            for day in (d for d in window if d >= c.arrival):
                if (to, day) in short:
                    break
                waiting.append(sh.storage_room[to, day])
            return all(
                v is None or v >= h
                for v in (
                    sh.route[frm, to],
                    sh.dispatch[frm],
                    sh.receiving[to, c.arrival],
                    sh.global_handling,
                    *waiting,
                )
            ) and (sh.cost_minor is None or sh.cost_minor >= unit_cost)

        fitting = [c for c in usable if fits(c)]
        if usable and not fitting:
            starved.add(p)
        elif fitting:
            # F2: room only on routes BD-49 forbids (the model's own check) moves nothing. If no
            # route at all can send, capacity is not the reason, so the product stays unstarved.
            sends = one_unit_protected(subs[p], p)
            if not any(sends(c) for c in fitting) and any(sends(c) for c in usable):
                starved.add(p)
    return Split(shares, frozenset(starved))
