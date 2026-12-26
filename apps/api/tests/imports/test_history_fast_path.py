# covers: V1-A07, V1-A08
"""The demand_history fast path must be invisible: same rows, errors, order and line numbers as
the full per-row checks, which an `on_row` hook forces for every row."""

import io
from datetime import date, timedelta

import pytest

from app.schemas.v1_imports import ImportSettings
from app.services.imports import validate

AS_OF = date(2026, 11, 4)
HEAD = "location_id,product_id,date,quantity,basis\n"
LOCATIONS = "location_id,name,type,street,city,state,zip\n" + "".join(
    f"{id_},Site,{role},1 Main St,Tampa,FL,33601\n"
    for id_, role in (("H1", "hub"), ("L1", "pantry"), ("L2", "pantry"), ("1", "pantry"),
                      ("2", "pantry"), ('""""', "pantry")))
PRODUCTS = "product_id,name,unit\nP1,Rice,case\nP2,Beans,case\n1,Milk,case\n2,Eggs,case\n"
INVENTORY = "location_id,product_id,batch_id,quantity,expiry_date\nL1,P1,B1,4,2026-12-01\n"
# 2 × 2 × 20 clean rows whose quantities include 0 and blank (unknown)
CLEAN = [f"{loc},{prod},{AS_OF - timedelta(days=d)},{('', 0, 1, 2)[d % 4]},{basis}\n"
         for loc in ("L1", "L2") for prod, basis in (("P1", "demand"), ("P2", "sales"))
         for d in range(20)]
NEW = "L1,P1,2026-09-01,1,demand\n"


def _run(demand: str | bytes, *, full_checks: bool, as_of: date | None = AS_OF):
    texts = {"locations": LOCATIONS, "products": PRODUCTS, "inventory": INVENTORY,
             "demand_history": demand}
    validator = validate.Validator(
        ImportSettings(mode="PANTRY", timezone="America/New_York", as_of_date=as_of))
    rows: list[tuple] = []
    validator.history_sink = lambda name, r: rows.append((
        name, r.line, r.location_id, r.product_id, r.day, r.quantity, r.basis, r.donor,
        validator.error_count))
    if full_checks:
        validator.on_row = lambda name, line: None
    report = validator.run({name: io.BytesIO(t if isinstance(t, bytes) else t.encode())
                            for name, t in texts.items()})
    return (report.ok, report.errors, report.error_count, rows, validator.rows_seen,
            validator.parsed.as_of_date, validator.parsed.sales_basis_series)


def _with(*lines: str | bytes) -> bytes:
    """The given lines between clean rows, so the fast path is active before and after them."""
    return b"".join(t if isinstance(t, bytes) else t.encode()
                    for t in (HEAD, *CLEAN[:60], *lines, *CLEAN[60:]))


def test_repeated_cells_skip_the_per_row_checks(monkeypatch):
    checked = []

    class CountedRow(validate._Row):
        def __init__(self, validator, file, line, cells):
            checked.append(file)
            super().__init__(validator, file, line, cells)

    monkeypatch.setattr(validate, "_Row", CountedRow)
    ok, _, _, rows, rows_seen, *_ = _run(HEAD + "".join(CLEAN), full_checks=False)
    assert ok and len(rows) == rows_seen["demand_history"] == len(CLEAN)
    assert checked.count("demand_history") <= 23  # 20 dates, then 2 products and a location


@pytest.mark.parametrize("demand", [
    pytest.param(_with(), id="clean"),
    pytest.param(_with().replace(b"\n", b"\r\n"), id="crlf"),
    pytest.param(_with()[:-1], id="no-final-newline"),
    pytest.param(_with(CLEAN[3], NEW, NEW, CLEAN[50].replace("L", " L")), id="duplicates"),
    pytest.param(_with("L1,P1,2026-09-01,,demand\n", "L1,P1,2026-09-02, ,demand\n",
                       "L1,P1,2026-09-03,00,demand\n"), id="blank-is-not-zero"),
    pytest.param(_with("L9,P1,2026-09-01,1,demand\n", "L1,P9,2026-09-01,1,demand\n",
                       "L1,P1,2026-02-30,1,demand\n", "L1,P1,2026-09-01,-1,demand\n",
                       "L1,P1,2026-09-01,1.5,demand\n", "L1,P1,2026-09-01,1,both\n",
                       "H1,P1,2026-09-01,1,demand\n"), id="bad-cells"),
    pytest.param(_with("L1,P1,2026-11-05,1,demand\n", "L1,P1,2026-08-01,1,demand\n"),
                 id="outside-the-window"),
    pytest.param(_with("L1,P1,2026-09-01,1\n", "\n", ",,,,\n", NEW.replace("\n", ",\n")),
                 id="field-counts-and-blank-lines"),
    pytest.param(_with("L1,P1\0,2026-09-01,1,demand\n", "L1,P1,2026-09-01,\0,demand\n"),
                 id="nul"),
    pytest.param(_with(b"L1,P1,2026-09-01,1,dem\xff\n", NEW), id="not-utf8"),
    pytest.param(_with('L1,P1,2026-09-01,1,"demand\n', b"\xff\n", NEW), id="not-utf8-in-quote"),
    pytest.param(_with("L1,P1\r,2026-09-01,1,demand\n", NEW), id="bare-cr"),
    pytest.param(_with("L1,P1," + "1" * 131_073 + ",1,demand\n", NEW), id="over-csv-field-limit"),
    pytest.param(_with('"L1\n', NEW, 'x",P1,2026-09-02,1,demand\n'),
                 id="clean-looking-line-inside-a-quoted-cell"),
    # The location `"` seen in a two-line cell: `"` opening a later line still starts a quote.
    pytest.param(_with('"""\n', '",P1,2026-09-02,1,demand\n', NEW, '",P1,2026-09-01,1,demand\n'),
                 id="quote-as-an-id"),
    pytest.param("product_id,location_id,date,quantity,basis\n" + "".join(
        f"{p},{loc},2026-10-0{d},1,demand\n" for p, loc in ("11", "22", "12", "21")
        for d in (1, 2)), id="reordered-columns-with-shared-ids"),
])
def test_fast_path_matches_the_full_checks(demand):
    fast, full = (_run(demand, full_checks=f) for f in (False, True))
    assert fast == full
    assert fast[3]  # some rows were accepted, so the fast path had something to learn from


SEEN = CLEAN[0].split(",")[2]  # the latest clean date
LATER = "L1,P1,2026-12-24,1,demand\n"


@pytest.mark.parametrize("lines, last", [
    pytest.param((), SEEN, id="clean"),
    pytest.param((LATER,), "2026-12-24", id="later-row"),
    pytest.param(("L9,P9,2026-12-24,-1,none\n",), "2026-12-24", id="later-row-with-other-errors"),
    pytest.param(("L1,P1,2026-12-24\n",), SEEN, id="too-few-fields"),
    # csv reads the later date as part of a quoted cell that starts on a line with a seen date
    pytest.param((f'L1,P1,{SEEN},1,"demand\n', LATER, '"\n'), SEEN, id="inside-a-quoted-cell"),
    # csv stops at these lines, whose own date was seen, so nothing after them counts
    pytest.param((f"L1\r,P1,{SEEN},1,demand\n", LATER), SEEN, id="after-a-bare-cr"),
    pytest.param((f"L1,P1,{SEEN},1,{'x' * 131_073}\n", LATER), SEEN, id="after-an-over-long-cell"),
    pytest.param((f"L1,P1,{SEEN},1,dem".encode() + b"\xff\n", LATER), SEEN, id="after-not-utf8"),
])
def test_default_as_of_date_ignores_only_what_csv_does(lines, last):
    as_of = _run(_with(*lines), full_checks=False, as_of=None)[5]
    assert as_of == date.fromisoformat(last) + timedelta(days=1)
