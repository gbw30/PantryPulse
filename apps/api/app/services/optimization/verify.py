"""Independent physical replay/checker. Never imports CP or objective attachments."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from fractions import Fraction
from itertools import batched, chain
from types import SimpleNamespace
from typing import NamedTuple

from app.schemas.or_outputs import Candidate, VerificationReport
from app.schemas.v1_planning import BatchV3, RouteV3, TransferV3
from app.services.optimization.candidates import k_nearest, prepare_problem
from app.services.optimization.canonical import operational_hash
from app.services.optimization.metrics import evaluate
from app.services.optimization.packing import pack
from app.services.optimization.projection import DayV3, SublotV3, project_v3, simulate
from app.services.optimization.v3 import (
    HORIZON,
    HUB_ROLES,
    K_NEAREST,
    Packed,
    Shares,
    candidates,
    quantities_of,
    window_days,
)
from app.services.optimization.v3 import pack as pack_v3


def verify(problem, candidate: Candidate, method=None) -> VerificationReport:
    scenario = problem.scenario
    violations = []
    projection = metrics = None
    candidate_hash = None
    try:
        raw = (
            candidate.model_dump(warnings=False) if isinstance(candidate, Candidate) else candidate
        )
        candidate = Candidate.model_validate(raw)
        # OR-DEC-009 [PROVISIONAL]: invalid/unvalidated input has no candidate identity.
        candidate_hash = operational_hash(candidate)
        problem = prepare_problem(scenario)
        expected = pack(problem, candidate.route_quantities)
        if expected != candidate.assignments:
            violations.append("PACKING_FEFO_LINEAGE_MISMATCH")
        projection = simulate(scenario, candidate.assignments)
        package = scenario.package
        products = {p.id: p for p in package.products}
        routes = {r.id: r for r in package.routes}
        site_caps = {c.site_id: c for c in package.capacities.sites}
        route_load, source_load, receiving, incoming, outgoing = (
            defaultdict(int) for _ in range(5)
        )
        total_handling = 0
        for t in candidate.assignments:
            h = t.units * products[t.product_id].handling_coefficient
            route_load[t.route_id] += h
            source_load[t.source_id] += h
            receiving[t.destination_id, t.arrival] += h
            incoming[t.destination_id, t.product_id] += t.units
            outgoing[t.source_id, t.product_id] += t.units
            total_handling += h
        # OR-DEC-017 [PROVISIONAL]: product-coupled residual handling/storage limits.
        if total_handling > package.capacities.global_handling.residual:
            violations.append("GLOBAL_HANDLING_CAPACITY")
        for rid, load in route_load.items():
            if load > routes[rid].capacity.residual:
                violations.append("ROUTE_CAPACITY")
        for sid, load in source_load.items():
            if load > site_caps[sid].source.residual:
                violations.append("SOURCE_HANDLING_CAPACITY")
        dates = tuple(p.day for p in scenario.demand[0].days)
        for (sid, day), load in receiving.items():
            if day not in dates or load > site_caps[sid].receiving[dates.index(day)].residual:
                violations.append("RECEIVING_CAPACITY")
        for site in package.sites:
            for i, day in enumerate(dates):
                storage = sum(
                    p.on_hand * products[p.product_id].handling_coefficient
                    for p in projection.days
                    if p.site_id == site.id and p.day == day
                )
                if storage > site_caps[site.id].storage[i].residual:
                    violations.append("STORAGE_CAPACITY")
        budget = package.capacities.cost_budget_minor
        if budget is not None and sum(t.cost_minor for t in candidate.assignments) > budget:
            violations.append("TRANSPORT_COST_BUDGET")
        window = set(dates[: scenario.planning_days])
        for (site, product), units in incoming.items():
            baseline_need = sum(
                d.unmet
                for d in problem.baseline.days
                if (d.site_id, d.product_id) == (site, product) and d.day in window
            )
            if units > baseline_need:
                violations.append("BASELINE_NEED_OVERDELIVERY")
        for lot in projection.lots:
            if lot.proposed and (
                sum(lot.consumed[: scenario.planning_days]) != lot.initial_units
                or sum(lot.expired[: scenario.planning_days]) != 0
            ):
                violations.append("TRANSFER_NOT_CONSUMED_WITHIN_WINDOW")
            if sum(lot.consumed) + sum(lot.expired) + lot.end_balances[-1] != (
                lot.initial_units if lot.arrival <= dates[-1] else 0
            ):
                violations.append("LOT_CONSERVATION")
        protected = simulate(scenario, candidate.assignments, include_planned_inbound=False)
        reserves = {(r.site_id, r.product_id): r.floors for r in package.reserves}
        for key in outgoing:
            days = [d for d in protected.days if (d.site_id, d.product_id) == key]
            if any(
                d.unmet or d.on_hand < floor for d, floor in zip(days, reserves[key], strict=True)
            ):
                violations.append("DONOR_NO_INBOUND_PROTECTION")
        metrics = evaluate(scenario, projection, candidate.assignments)
        if candidate.claimed_metrics is not None and candidate.claimed_metrics != metrics:
            violations.append("CLAIMED_METRICS_MISMATCH")
    except (ValueError, KeyError, TypeError, IndexError) as exc:
        violations.append(str(exc).split("\n")[0])
    return VerificationReport(
        passed=not violations,
        violations=tuple(dict.fromkeys(violations)),
        projection=projection,
        metrics=metrics,
        operational_hash=scenario.operational_hash,
        candidate_hash=candidate_hash,
    )


# --- or-input-v3 (v1): independent plan check and union check ----------------------------------


@dataclass(frozen=True)
class PlanReport:
    passed: bool
    violations: tuple[str, ...]
    days: tuple[DayV3, ...]  # projection with the plan (empty when the plan could not be packed)
    sublots: tuple[SublotV3, ...]
    packed: tuple[Packed, ...]
    above_storage_at_baseline: tuple[tuple[str, date], ...]  # reported, never made infeasible


def cost_minor(route, units: int, handling: int) -> Fraction:
    """Exact transport cost in cents; a route without a cost column costs nothing."""
    if route.cost_per_handling_unit_usd is None:
        return Fraction(0)
    return Fraction(route.cost_per_handling_unit_usd) * 100 * units * handling


def _pack_by_product(s, quantities) -> tuple[Packed, ...]:
    """v3.pack(s, quantities), one product at a time on that product's own rows.

    pack scans every batch and route for each product. The k-nearest rule is per receiver, so
    the routes into the plan's receivers decide every wanted route.
    """
    batches, routes, wanted = defaultdict(list), defaultdict(list), defaultdict(dict)
    for b in s.batches:
        batches[b.product_id].append(b)
    for r in s.routes:
        routes[r.to_location_id].append(r)
    for key, units in quantities.items():
        wanted[key[0]][key] = units
    packed, refused = [], None
    for product_id in sorted(wanted):
        mine = wanted[product_id]
        into = [r for to in dict.fromkeys(k[2] for k in mine) for r in routes[to]]
        update = {"batches": tuple(batches[product_id]), "routes": tuple(into)}
        try:
            packed += pack_v3(s.model_copy(update=update), mine)
        except ValueError as exc:
            if str(exc) != "ROUTE_NOT_ALLOWED":
                raise
            refused = exc  # pack reports this one only after every product was drawn
    if refused:
        raise refused
    return tuple(packed)


def _series(s, keys):
    """The scenario with only these (location, product) series' rows."""

    def mine(rows):
        return tuple(r for r in rows if (r.location_id, r.product_id) in keys)

    fields = ("batches", "demand", "inbound")
    return s.model_copy(update={f: mine(getattr(s, f)) for f in fields})


def _by_series(days) -> dict[tuple[str, str], tuple[DayV3, ...]]:
    """project_v3 rows as (location, product) -> its seven days."""
    return {(d[0].location_id, d[0].product_id): d for d in batched(days, HORIZON)}


def verify_plan(scenario, transfers) -> PlanReport:
    """Replay a v1 plan from the raw frozen scenario only; never reads solver state.

    Recomputes FEFO packing, the dated projection, BD-49/BD-51 and every shared limit of the
    union plan (route per-batch, dispatch, receiving, storage, global handling, cost budget).
    Projection is per location × product: series the plan never touches keep the rows of the
    no-transfer projection made in this same call.
    """
    s = scenario
    violations: list[str] = []
    products = {p.id: p for p in s.products}
    routes = {(r.from_location_id, r.to_location_id): r for r in s.routes}
    caps = {c.location_id: c for c in s.capacities}
    for t in transfers:
        route = routes.get((t.from_location_id, t.to_location_id))
        if t.product_id not in products or route is None:
            violations.append("UNKNOWN_ROUTE_OR_PRODUCT")
            continue
        if t.quantity < 1:
            violations.append("EMPTY_TRANSFER")
        if t.ship_date != s.first_planning_date:
            violations.append("SINGLE_DISPATCH_ON_FIRST_PLANNING_DAY")
        if t.arrival_date != s.first_planning_date + timedelta(days=route.travel_days):
            violations.append("ARRIVAL_DATE_MISMATCH")
    if violations:
        return PlanReport(False, tuple(dict.fromkeys(violations)), (), (), (), ())
    try:
        packed = _pack_by_product(s, quantities_of(transfers))
    except ValueError as exc:
        return PlanReport(False, (str(exc),), (), (), (), ())
    by_key = {
        (p.transfer.product_id, p.transfer.from_location_id, p.transfer.to_location_id): p
        for p in packed
    }
    for t in transfers:
        expected = by_key[t.product_id, t.from_location_id, t.to_location_id].transfer
        if tuple(t.batch_ids) != expected.batch_ids:
            violations.append("PACKING_FEFO_MISMATCH")
    # S1: FEFO re-derived from the raw batches and routes, never from v3.pack/candidates/fefo_key
    # or the packed arrival. A lot leaves a sender only when every lot eligible for that route
    # that sorts before it (earliest expiry, non-expiring last, then batch id) has left too.
    held, left = defaultdict(list), {b.id: b.quantity for b in s.batches}
    for b in s.batches:
        held[b.location_id, b.product_id].append(b)
    for p in packed:
        for batch_id, units in p.splits:
            left[batch_id] -= units
    for p in packed:
        t = p.transfer
        route = routes[t.from_location_id, t.to_location_id]
        arrival = s.first_planning_date + timedelta(days=route.travel_days)
        stock = [
            b
            for b in held[t.from_location_id, t.product_id]
            if b.expiry_date is None or b.expiry_date >= arrival
        ]
        rank = {b.id: (b.expiry_date or date.max, b.id) for b in stock}
        for batch_id, _ in p.splits:
            if batch_id not in rank or any(
                left[b.id] and rank[b.id] < rank[batch_id] for b in stock
            ):
                violations.append("PACKING_FEFO_MISMATCH")
    senders = {(p.transfer.from_location_id, p.transfer.product_id) for p in packed}
    touched = senders | {(p.transfer.to_location_id, p.transfer.product_id) for p in packed}
    base = _by_series(project_v3(s).days)
    plan = project_v3(_series(s, touched), packed)
    changed = _by_series(plan.days)
    union = base | changed
    days = tuple(chain.from_iterable(union[key] for key in sorted(union)))
    window = window_days(s)
    for lot in plan.sublots:
        if sum(lot.consumed[:window]) != lot.units:
            violations.append("TRANSFER_NOT_CONSUMED_IN_WINDOW")  # BD-51 (relaxed in Retail)
    if s.mode == "PANTRY":
        horizon = {d for d in (s.first_planning_date + timedelta(days=i) for i in range(window))}
        incoming = defaultdict(int)
        for p in packed:
            incoming[p.transfer.to_location_id, p.transfer.product_id] += p.transfer.quantity
        if any(
            units > sum(d.unmet for d in base.get(key, ()) if d.day in horizon)
            for key, units in incoming.items()
        ):
            violations.append("BASELINE_NEED_OVERDELIVERY")
    floors = {(r.location_id, r.product_id): r.floor for r in s.reserves}
    for d in project_v3(_series(s, senders), packed, include_inbound_transfers=False).days:
        key = (d.location_id, d.product_id)
        if key in senders and (d.unmet or d.on_hand < floors.get(key, 0)):
            violations.append("DONOR_PROTECTION")  # BD-49
    # Null demand is never zero (V1-SPEC §4, W4-03): straight from the raw rows, a pantry/store
    # without a demand row for the product has no provable surplus of it.
    roles = {loc.id: loc.role for loc in s.locations}
    demand = {(d.location_id, d.product_id) for d in s.demand}
    if any(roles[loc] not in HUB_ROLES and (loc, p) not in demand for loc, p in senders):
        violations.append("UNKNOWN_DEMAND_SENDER")
    route_load, dispatch, receiving = defaultdict(int), defaultdict(int), defaultdict(int)
    handling_total, cost = 0, Fraction(0)
    for p in packed:
        t = p.transfer
        h = t.quantity * products[t.product_id].handling_units_per_unit
        route_load[t.from_location_id, t.to_location_id] += h
        dispatch[t.from_location_id] += h
        receiving[t.to_location_id, t.arrival_date] += h
        handling_total += h
        route = routes[t.from_location_id, t.to_location_id]
        cost += cost_minor(route, t.quantity, products[t.product_id].handling_units_per_unit)
    for key, load in route_load.items():
        limit = routes[key].capacity_per_batch
        if limit is not None and load > limit:
            violations.append("ROUTE_CAPACITY")
    for loc, load in dispatch.items():
        limit = caps[loc].dispatch if loc in caps else None
        if limit is not None and load > limit:
            violations.append("DISPATCH_CAPACITY")
    for (loc, _), load in receiving.items():
        limit = caps[loc].receiving if loc in caps else None
        if limit is not None and load > limit:
            violations.append("RECEIVING_CAPACITY")
    if s.global_handling is not None and handling_total > s.global_handling:
        violations.append("GLOBAL_HANDLING_CAPACITY")
    if s.cost_budget_minor is not None and cost > s.cost_budget_minor:
        violations.append("TRANSPORT_COST_BUDGET")
    limited = {loc for loc, c in caps.items() if c.storage is not None}
    stock, base_stock = defaultdict(int), defaultdict(int)
    for series, into in ((union, stock), (base, base_stock)):
        for (loc, product_id), rows in series.items():
            if loc in limited:
                for d in rows:
                    into[loc, d.day] += d.on_hand * products[product_id].handling_units_per_unit
    above = []
    for (loc, day), load in sorted(stock.items()):
        limit = caps[loc].storage
        if base_stock[loc, day] > limit:
            above.append((loc, day))
        if load > max(limit, base_stock[loc, day]):
            violations.append("STORAGE_CAPACITY")
    unique = tuple(dict.fromkeys(violations))
    return PlanReport(not unique, unique, days, plan.sublots, packed, tuple(above))


def only_product(s, product_id, locations=None):
    """The scenario restricted to one product (and optionally to some locations)."""

    def mine(rows):
        return tuple(
            r
            for r in rows
            if r.product_id == product_id and (locations is None or r.location_id in locations)
        )

    return s.model_copy(
        update={
            "products": tuple(p for p in s.products if p.id == product_id),
            "batches": mine(s.batches),
            "demand": mine(s.demand),
            "donations": mine(s.donations),
            "inbound": mine(s.inbound),
            "reserves": mine(s.reserves),
        }
    )


def residual_shares(s, packed, plan_days, base_days):
    """Each product's room in every raw shared limit, given the rest of a verified plan.

    Shared limits are sums over products, so with every other product's load fixed,
    product_violations of one product's change against these rooms (changed_sender set) is exactly
    verify_plan's verdict on the whole changed plan. Returns product id -> Shares.
    """
    h = {p.id: p.handling_units_per_unit for p in s.products}
    routes = {(r.from_location_id, r.to_location_id): r for r in s.routes}
    caps = {c.location_id: c for c in s.capacities}
    load, own = defaultdict(int), defaultdict(lambda: defaultdict(int))
    cost, own_cost = Fraction(0), defaultdict(Fraction)
    for x in packed:
        t = x.transfer
        units = t.quantity * h[t.product_id]
        for key in (
            ("route", t.from_location_id, t.to_location_id),
            ("dispatch", t.from_location_id),
            ("receiving", t.to_location_id, t.arrival_date),
            ("handling",),
        ):
            load[key] += units
            own[t.product_id][key] += units
        spent = cost_minor(
            routes[t.from_location_id, t.to_location_id], t.quantity, h[t.product_id]
        )
        cost += spent
        own_cost[t.product_id] += spent
    stock, base = defaultdict(int), defaultdict(int)
    own_stock, own_base = defaultdict(lambda: defaultdict(int)), defaultdict(dict)
    for d in plan_days:
        stock[d.location_id, d.day] += d.on_hand * h[d.product_id]
        own_stock[d.product_id][d.location_id, d.day] += d.on_hand * h[d.product_id]
    for d in base_days:
        base[d.location_id, d.day] += d.on_hand * h[d.product_id]
        own_base[d.product_id][d.location_id, d.day] = d.on_hand * h[d.product_id]
    days = sorted({day for _, day in stock} | {k[2] for k in load if k[0] == "receiving"})

    def rooms(product_id) -> Shares:
        mine = own[product_id]

        def room(limit, key):
            return None if limit is None else limit - (load[key] - mine[key])

        def cap(loc, field):
            return getattr(caps[loc], field) if loc in caps else None

        storage = {}
        for loc, day in stock:
            limit = cap(loc, "storage")
            if limit is not None:
                other = stock[loc, day] - own_stock[product_id][loc, day]
                start = own_base[product_id].get((loc, day), 0)
                storage[loc, day] = max(limit, base[loc, day]) - other - start
        return Shares(
            route={k: room(r.capacity_per_batch, ("route", *k)) for k, r in routes.items()},
            dispatch={
                loc.id: room(cap(loc.id, "dispatch"), ("dispatch", loc.id)) for loc in s.locations
            },
            receiving={
                (loc.id, day): room(cap(loc.id, "receiving"), ("receiving", loc.id, day))
                for loc in s.locations
                for day in days
            },
            storage_room=storage,
            global_handling=room(s.global_handling, ("handling",)),
            cost_minor=None
            if s.cost_budget_minor is None
            else s.cost_budget_minor - (cost - own_cost[product_id]),
        )

    return rooms


class _Lane(NamedTuple):
    """One allowed route of one product; stands in for a packed transfer in a probe's replay."""

    order: int  # position in v3.candidates' loading order
    key: tuple[str, str, str]
    id: str
    product_id: str
    from_location_id: str
    to_location_id: str
    arrival_date: date
    route: RouteV3
    batches: tuple[BatchV3, ...]


class _ProductRows(NamedTuple):
    product: object
    # Route key -> _Lane, before the full candidate set's k-nearest cut: heuristics probe full
    # candidates only, so a route outside that set never reaches a probe.
    lanes: dict
    fields: dict  # scenario field -> location -> this product's rows
    floors: dict


_probed = None  # (scenario, product id, _ProductRows): the last product probed, nothing older


def _product_rows(s, product_id) -> _ProductRows:
    """Raw rows of one product, indexed once for the many probes a heuristic makes on it.

    Reads the frozen scenario only, never a plan or a verdict; compared by identity because
    hashing a scenario walks every row. Only product_violations uses it: verify_plan does not.
    """
    global _probed
    last = _probed  # one read, so a concurrent probe can only cost a rebuild
    if last is None or last[0] is not s or last[1] != product_id:
        sub = only_product(s, product_id)
        lanes = {}
        for i, c in enumerate(candidates(sub, product_id, k=len(s.routes))):
            _, frm, to = c.key
            lanes[c.key] = _Lane(i, c.key, c.id, product_id, frm, to, c.arrival, c.route, c.batches)
        fields = {}
        for name in ("batches", "demand", "inbound"):
            fields[name] = defaultdict(list)
            for row in getattr(sub, name):
                fields[name][row.location_id].append(row)
        floors = {r.location_id: r.floor for r in sub.reserves}
        last = _probed = (s, product_id, _ProductRows(sub.products[0], lanes, fields, floors))
    return last[2]


def _draw(lanes, quantities) -> list[Packed]:
    """v3.pack for one product's probe: same order, splits and refusals, no transfer records."""
    if min(quantities.values()) < 0:
        raise ValueError("NEGATIVE_QUANTITY")
    chosen = sorted([lanes[key] for key in quantities if key in lanes])
    if max(Counter([lane.to_location_id for lane in chosen]).values(), default=0) > K_NEAREST:
        kept = {id(r) for r in k_nearest([lane.route for lane in chosen], K_NEAREST)}
        chosen = [lane for lane in chosen if id(lane.route) in kept]
    left, packed = {}, []
    for lane in chosen:
        need, splits = quantities[lane.key], []
        if not need:
            continue
        for b in lane.batches:
            held = left.get(b.id, b.quantity)
            take = held if held < need else need
            if take:
                left[b.id] = held - take
                need -= take
                splits.append((b.id, take))
        if need:
            raise ValueError("SOURCE_OVERDRAWN")
        if quantities[lane.key] > 100_000:  # Count's limit: the record refuses it, as in v3.pack
            TransferV3(
                id=lane.id,
                product_id=lane.product_id,
                from_location_id=lane.from_location_id,
                to_location_id=lane.to_location_id,
                quantity=quantities[lane.key],
                ship_date=lane.arrival_date - timedelta(days=lane.route.travel_days),
                arrival_date=lane.arrival_date,
                batch_ids=tuple(b for b, _ in splits),
            )
        packed.append(Packed(lane, tuple(splits)))
    if len(packed) != sum(1 for q in quantities.values() if q):
        raise ValueError("ROUTE_NOT_ALLOWED")
    return packed


def product_violations(
    s, product_id, quantities, shares, baseline, *, changed_sender=None
) -> tuple[str, ...]:
    """One product's plan against its pre-split shares (heuristic feasibility probe).

    Projects only the locations the plan touches (projection is per location × product), so a
    heuristic can probe many quantities cheaply. With changed_sender (the rest of the plan already
    passed), only that sender and its receivers are replayed: packing is FEFO per sender, so no
    other location's lots change. Shared limits are always summed over the whole plan. Not a
    substitute for verify_plan, which checks the union plan against the raw scenario before
    anything is published.
    """
    touched = {loc for key in quantities for loc in key[1:]}
    if not touched:
        return ()
    rows = _product_rows(s, product_id)
    try:
        packed = _draw(rows.lanes, quantities)
    except ValueError as exc:
        return (str(exc),)
    violations = []
    window = window_days(s)
    replay = touched
    if changed_sender is not None:
        replay = touched & {changed_sender, *(k[2] for k in quantities if k[1] == changed_sender)}
    moved = [
        p
        for p in packed
        if p.transfer.from_location_id in replay or p.transfer.to_location_id in replay
    ]
    near = replay | {p.transfer.from_location_id for p in moved}
    sub = SimpleNamespace(
        first_planning_date=s.first_planning_date,
        **{
            name: [row for loc in near for row in by_location.get(loc, ())]
            for name, by_location in rows.fields.items()
        },
    )
    plan = project_v3(sub, moved, locations=replay)
    for lot in plan.sublots:
        if sum(lot.consumed[:window]) != lot.units:
            violations.append("TRANSFER_NOT_CONSUMED_IN_WINDOW")
    limited = [
        (d, room)
        for d in plan.days
        if (room := shares.storage_room.get((d.location_id, d.day))) is not None
    ]
    base = {}
    if limited or s.mode == "PANTRY":  # the only two rules that read the no-transfer rows
        base = {
            (d.location_id, d.day): d
            for d in baseline
            if d.location_id in touched and d.product_id == product_id
        }
    first = s.first_planning_date
    if s.mode == "PANTRY":
        incoming = defaultdict(int)
        for p in packed:
            incoming[p.transfer.to_location_id] += quantities[p.transfer.key]
        for loc, units in incoming.items():
            need = sum(
                base[loc, first + timedelta(days=i)].unmet
                for i in range(window)
                if (loc, first + timedelta(days=i)) in base
            )
            if units > need:
                violations.append("BASELINE_NEED_OVERDELIVERY")
    senders = replay & {p.transfer.from_location_id for p in packed}
    alone = plan  # nothing arrives at these senders, so the plan's rows are the no-inbound view
    if any(p.transfer.to_location_id in senders for p in packed):
        alone = project_v3(sub, moved, include_inbound_transfers=False, locations=senders)
    for d in alone.days:
        if d.location_id in senders and (d.unmet or d.on_hand < rows.floors.get(d.location_id, 0)):
            violations.append("DONOR_PROTECTION")
    h = rows.product.handling_units_per_unit
    dispatch, receiving = defaultdict(int), defaultdict(int)
    total, cost = 0, Fraction(0)
    for p in packed:
        t, units = p.transfer, quantities[p.transfer.key]
        load = units * h
        share = shares.route.get((t.from_location_id, t.to_location_id))
        if share is not None and load > share:
            violations.append("ROUTE_CAPACITY")
        dispatch[t.from_location_id] += load
        receiving[t.to_location_id, t.arrival_date] += load
        total += load
        if shares.cost_minor is not None:
            cost += cost_minor(t.route, units, h)

    def over(loads, limits):
        return any(limits.get(k) is not None and load > limits[k] for k, load in loads.items())

    if over(dispatch, shares.dispatch):
        violations.append("DISPATCH_CAPACITY")
    if over(receiving, shares.receiving):
        violations.append("RECEIVING_CAPACITY")
    if shares.global_handling is not None and total > shares.global_handling:
        violations.append("GLOBAL_HANDLING_CAPACITY")
    if shares.cost_minor is not None and cost > shares.cost_minor:
        violations.append("TRANSPORT_COST_BUDGET")
    for d, room in limited:
        start = base[d.location_id, d.day].on_hand if (d.location_id, d.day) in base else 0
        if h * d.on_hand > h * start + room:
            violations.append("STORAGE_CAPACITY")
    return tuple(dict.fromkeys(violations))
