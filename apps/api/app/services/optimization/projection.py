"""OR-local network replay; no changes to the inventory service."""

from dataclasses import dataclass
from datetime import date, timedelta

from app.services.optimization.kernel import KernelLot, fefo, project_kernel


def simulate(scenario, assignments=(), *, include_planned_inbound=True):
    """Operational adapter to the shared FEFO recurrence, with frozen lot lineage."""
    from app.schemas.or_outputs import (
        Exclusion,
        LotTrajectory,
        ProjectionReport,
        TransitDay,
    )
    from app.schemas.or_outputs import (
        ProjectionDay as ORProjectionDay,
    )
    from app.services.optimization.scenario import usable

    package = scenario.package
    outgoing = {}
    for transfer in assignments:
        outgoing[transfer.original_lot_id] = (
            outgoing.get(transfer.original_lot_id, 0) + transfer.units
        )
    rows, trajectories, exclusions = [], [], []
    for series in scenario.demand:
        lots, origins, proposed = [], {}, set()
        for lot in package.inventory:
            if (lot.site_id, lot.product_id) != (series.site_id, series.product_id):
                continue
            if not usable(lot):
                exclusions.append(
                    Exclusion(resource_id=str(lot.id), code="UNUSABLE_OR_UNKNOWN_EXPIRY")
                )
                continue
            units = lot.free_units - outgoing.get(lot.id, 0)
            if units < 0:
                raise ValueError("SOURCE_LOT_OVERDRAWN")
            key = str(lot.id)
            lots.append(KernelLot(key, units, lot.available_on, lot.expires_on, False))
            origins[key] = lot.id
        for lot in package.confirmed_arrivals:
            if (lot.site_id, lot.product_id) != (series.site_id, series.product_id):
                continue
            if not usable(lot):
                exclusions.append(
                    Exclusion(resource_id=str(lot.id), code="UNUSABLE_OR_UNKNOWN_EXPIRY")
                )
                continue
            if lot.expires_on is not None and lot.expires_on < lot.available_on:
                exclusions.append(
                    Exclusion(resource_id=str(lot.id), code="ARRIVAL_EXPIRED_ON_RECEIPT")
                )
            key = str(lot.id)
            lots.append(KernelLot(key, lot.units, lot.available_on, lot.expires_on, True))
            origins[key] = lot.id
        if include_planned_inbound:
            for transfer in assignments:
                if (transfer.destination_id, transfer.product_id) != (
                    series.site_id,
                    series.product_id,
                ):
                    continue
                key = f"{transfer.original_lot_id}:{transfer.route_id}"
                lots.append(
                    KernelLot(key, transfer.units, transfer.arrival, transfer.expires_on, True)
                )
                origins[key] = transfer.original_lot_id
                proposed.add(key)
        days, flows = project_kernel(tuple((p.day, p.units) for p in series.days), tuple(lots))
        rows.extend(
            ORProjectionDay(
                site_id=series.site_id,
                product_id=series.product_id,
                day=p.day,
                demand=p.demand,
                received=p.received,
                expired=p.expired,
                served=p.served,
                unmet=p.unmet,
                on_hand=p.on_hand,
            )
            for p in days
        )
        trajectories.extend(
            LotTrajectory(
                id=t.lot.id,
                original_lot_id=origins[t.lot.id],
                site_id=series.site_id,
                product_id=series.product_id,
                arrival=t.lot.available_on,
                expires_on=t.lot.expires_on,
                initial_units=t.lot.units,
                consumed=t.consumed,
                expired=t.expired,
                end_balances=t.end_balances,
                proposed=t.lot.id in proposed,
            )
            for t in flows
        )
    dates = tuple(p.day for p in scenario.demand[0].days)
    transit = tuple(
        TransitDay(
            day=day,
            product_id=p.id,
            units=sum(
                t.units
                for t in assignments
                if t.product_id == p.id and t.departure <= day < t.arrival
            ),
        )
        for day in dates
        for p in package.products
    )
    blocked = tuple(
        (
            p.id,
            sum(
                lot.physical_units - lot.free_units
                for lot in package.inventory
                if lot.product_id == p.id
            ),
        )
        for p in package.products
    )
    return ProjectionReport(
        days=tuple(rows),
        lots=tuple(trajectories),
        transit=transit,
        exclusions=tuple(exclusions),
        blocked_units=blocked,
    )


# --- or-input-v3 (v1) -------------------------------------------------------------------------


@dataclass(frozen=True)
class DayV3:
    location_id: str
    product_id: str
    day: date
    demand: int
    served: int
    unmet: int
    expired: int  # units left unsold after expiring on this day (pre-expired stock: day 1)
    on_hand: int  # end of day, before that day's expiries are written off


@dataclass(frozen=True)
class SublotV3:
    transfer_id: str
    batch_id: str
    location_id: str
    units: int
    consumed: tuple[int, ...]  # per planning day at the receiver
    expired: int


@dataclass(frozen=True)
class ProjectionV3:
    days: tuple[DayV3, ...]
    sublots: tuple[SublotV3, ...]


def lot_ids_v3():
    """Kernel lot identities; the CP model uses the same ones so FEFO ties break identically."""
    return (
        lambda batch_id: f"b:{batch_id}",
        lambda inbound_id: f"i:{inbound_id}",
        lambda transfer_id, batch_id: f"s:{transfer_id}:{batch_id}",
    )


def project_v3(
    scenario, packed=(), *, include_inbound_transfers=True, locations=None
) -> ProjectionV3:
    """Dated FEFO replay of an or-input-v3 scenario with a packed plan (v3.pack).

    Seven planning days plus one sentinel day with no demand, so a batch expiring on day 7 is
    written off inside the horizon. include_inbound_transfers=False gives the sender-protection
    view (BD-49): outgoing debits stay, proposed arrivals are left out. locations limits the
    replay to those locations (each location × product series is independent once packed).
    """
    from app.services.optimization.v3 import dates

    bid, iid, sid = lot_ids_v3()
    days = dates(scenario)
    points = (*days, days[-1] + timedelta(days=1))
    first = scenario.first_planning_date
    demand = {
        (d.location_id, d.product_id): d.targets
        for d in scenario.demand
        if locations is None or d.location_id in locations
    }
    debit: dict[str, int] = {}
    for p in packed:
        for batch_id, units in p.splits:
            debit[batch_id] = debit.get(batch_id, 0) + units
    # Per series: (last usable day, available, lot id, units, sublot identity or None), so that
    # plain tuple order is FEFO order.
    lots: dict[tuple[str, str], list] = {}
    expiry = {}
    for b in scenario.batches:
        units, last = b.quantity, b.expiry_date or date.max
        if b.id in debit:
            expiry[b.id] = last
            units -= debit[b.id]
        if units < 0:
            raise ValueError("SOURCE_OVERDRAWN")
        if locations is None or b.location_id in locations:
            lot = (last, first, bid(b.id), units, None)
            lots.setdefault((b.location_id, b.product_id), []).append(lot)
    for i in scenario.inbound:
        if locations is None or i.location_id in locations:
            lot = (i.expiry_date or date.max, i.arrival_date, iid(i.id), i.quantity, None)
            lots.setdefault((i.location_id, i.product_id), []).append(lot)
    if include_inbound_transfers:
        for p in packed:
            t = p.transfer
            if locations is None or t.to_location_id in locations:
                own = lots.setdefault((t.to_location_id, t.product_id), [])
                for batch_id, units in p.splits:
                    key = sid(t.id, batch_id)
                    own.append((expiry[batch_id], t.arrival_date, key, units, (t.id, batch_id)))
    rows, sublots = [], []
    nothing = (0,) * len(days)
    for key in sorted(demand.keys() | lots.keys()):
        location, product = key
        own = lots.get(key, ())
        if len(own) > 1:
            if len({lot[2] for lot in own}) != len(own):
                raise ValueError("Duplicate modeled lot identity")
            own.sort()
        state = [
            [units, available, last, None if sublot is None else []]
            for last, available, _, units, sublot in own
        ]
        targets = demand.get(key, nothing)
        out = fefo(tuple(zip(points, (*targets, 0), strict=True)), state)
        written_off = out[0][2]  # stock already expired on day 1 counts on day 1
        for i, day in enumerate(days):
            served, unmet, _, on_hand = out[i]
            expired = out[i + 1][2] + written_off
            written_off = 0
            rows.append(DayV3(location, product, day, targets[i], served, unmet, expired, on_hand))
        for (_, _, _, units, sublot), (_, _, _, log) in zip(own, state, strict=True):
            if sublot is not None:
                consumed = tuple(used for used, _, _ in log[:-1])
                lost = sum(entry[1] for entry in log)
                sublots.append(SublotV3(*sublot, location, units, consumed, lost))
    return ProjectionV3(tuple(rows), tuple(sublots))
