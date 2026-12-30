"""OR-local solver-free dated FEFO recurrence; inventory service remains independent."""

from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class KernelLot:
    id: str
    units: int
    available_on: date
    expires_on: date | None
    received: bool


@dataclass(frozen=True)
class KernelDay:
    day: date
    demand: int
    received: int
    expired: int
    served: int
    unmet: int
    on_hand: int


@dataclass(frozen=True)
class KernelTrajectory:
    lot: KernelLot
    consumed: tuple[int, ...]
    expired: tuple[int, ...]
    end_balances: tuple[int, ...]


def fefo(points, lots) -> list[tuple[int, int, int, int]]:
    """The dated FEFO recurrence, one location × product at a time.

    points: (day, demand) in date order. lots: [balance, available, last usable day, log] in FEFO
    order (expiry, available, id); balances are drawn down in place. A lot's log, unless None,
    gets (used, lost, end balance) per day. Returns (served, unmet, expired, on hand) per day.
    """
    out = []
    for day, demand in points:
        remaining, expired, on_hand = demand, 0, 0
        for lot in lots:
            balance, available, last, log = lot
            used = lost = 0
            if available > day:
                balance = 0
            elif last < day:
                lost, balance = balance, 0
                expired += lost
                lot[0] = 0
            else:
                used = balance if balance < remaining else remaining
                balance -= used
                remaining -= used
                on_hand += balance
                lot[0] = balance
            if log is not None:
                log.append((used, lost, balance))
        out.append((demand - remaining, remaining, expired, on_hand))
    return out


def project_kernel(points: tuple[tuple[date, int], ...], lots: tuple[KernelLot, ...]):
    if len({lot.id for lot in lots}) != len(lots):
        raise ValueError("Duplicate modeled lot identity")
    lots = tuple(sorted(lots, key=lambda x: (x.expires_on or date.max, x.available_on, x.id)))
    logs = [[] for _ in lots]
    rows = fefo(
        points,
        [
            [lot.units, lot.available_on, lot.expires_on or date.max, log]
            for lot, log in zip(lots, logs, strict=True)
        ],
    )
    days = tuple(
        KernelDay(
            day,
            demand,
            sum(lot.units for lot in lots if lot.received and lot.available_on == day),
            expired,
            served,
            unmet,
            on_hand,
        )
        for (day, demand), (served, unmet, expired, on_hand) in zip(points, rows, strict=True)
    )
    trajectories = tuple(
        KernelTrajectory(lot, *(tuple(entry[i] for entry in log) for i in range(3)))
        for lot, log in zip(lots, logs, strict=True)
    )
    return days, trajectories
