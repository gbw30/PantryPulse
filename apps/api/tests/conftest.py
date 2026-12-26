"""Never include configured database credentials in pytest failure reports.

``--shards N`` runs the suite in N processes: this one plus N-1 children of the same command.
"""

import ctypes
import json
import os
import signal
import subprocess
import sys
import tempfile
from functools import partial
from itertools import groupby, pairwise
from pathlib import Path

import pytest

from scripts.report_redaction import redact_database_credentials

# Claimed first, so that no shard ends the run alone on a long module. A stale name is harmless.
LONGEST_MODULES = {"test_supervisor", "test_long_solver_runtime", "test_seed", "test_actions",
                   "test_forecast_api_postgres", "test_worker_slice"}


def pytest_addoption(parser):
    parser.addoption("--shards", type=int, default=1,
                     help="run whole test modules in this many processes (Linux)")


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    report = outcome.get_result()
    if report.failed:
        report.longrepr = redact_database_credentials(report.longrepr)
        report.sections = [(name, redact_database_credentials(content))
                           for name, content in report.sections]


def _run_shard(session, folder):
    """Run every module that no other shard has claimed yet, the longest ones first."""
    items = sorted(session.items, key=lambda item: item.path.stem not in LONGEST_MODULES)
    for number, (_, module) in enumerate(groupby(items, key=lambda item: item.path)):
        try:
            (folder / f"{number}.claim").touch(exist_ok=False)
        except FileExistsError:
            continue
        # The session as the last "next item" tears down the module but keeps session fixtures,
        # without claiming the next module before this one is done.
        for item, nextitem in pairwise([*module, session]):
            session.config.hook.pytest_runtest_protocol(item=item, nextitem=nextitem)
            if session.shouldfail:
                raise session.Failed(session.shouldfail)
            if session.shouldstop:
                raise session.Interrupted(session.shouldstop)


class _ReportLog:
    """Keep the ids that finished here and, in a child, write each report for the parent."""

    def __init__(self, config, stream=None):
        self.config, self.stream, self.finished = config, stream, set()

    def pytest_runtest_logreport(self, report):
        if report.when == "teardown":
            self.finished.add(report.nodeid)
        if self.stream:
            data = self.config.hook.pytest_report_to_serializable(config=self.config, report=report)
            print(json.dumps(data), file=self.stream, flush=True)


@pytest.hookimpl(tryfirst=True)
def pytest_runtestloop(session):
    config = session.config
    shards = config.getoption("shards")
    if shards < 2 or config.option.collectonly or session.testsfailed:
        return None  # pytest's own loop
    if shard := os.environ.get("PP_TEST_SHARD"):
        folder = Path(os.environ["PP_TEST_SHARD_DIR"])
        with open(folder / f"{shard}.jsonl", "w") as stream:
            config.pluginmanager.register(_ReportLog(config, stream))
            _run_shard(session, folder)
        return True

    log = _ReportLog(config)
    config.pluginmanager.register(log)
    with tempfile.TemporaryDirectory(prefix="pp-shards-") as name:
        folder, children = Path(name), []
        try:
            for shard in map(str, range(1, shards)):
                (folder / f"{shard}.jsonl").touch()  # readable even if the child dies at once
                with open(folder / f"{shard}.log", "w") as output:
                    children.append(subprocess.Popen(
                        [sys.executable, "-m", "pytest", *config.invocation_params.args,
                         "--junitxml="],  # the parent alone writes the junit file
                        # PR_SET_PDEATHSIG: a killed run takes its shards with it
                        preexec_fn=partial(ctypes.CDLL(None).prctl, 1, signal.SIGTERM),
                        cwd=config.invocation_params.dir, stdout=output, stderr=output,
                        env={**os.environ, "PP_TEST_SHARD": shard, "PP_TEST_SHARD_DIR": name}))
            _run_shard(session, folder)
            for shard, child in enumerate(children, 1):
                child.wait()
                with open(folder / f"{shard}.jsonl") as stream:
                    for line in stream:
                        report = config.hook.pytest_report_from_serializable(
                            config=config, data=json.loads(line))
                        if isinstance(report.longrepr, list):  # a skip's tuple, before JSON
                            report.longrepr = tuple(report.longrepr)
                        config.hook.pytest_runtest_logreport(report=report)
        finally:
            for child in children:
                if child.poll() is None:
                    child.send_signal(signal.SIGINT)
                child.wait()
        if session.shouldfail:
            raise session.Failed(session.shouldfail)
        # A shard that died must never look like a smaller green suite.
        missing = {item.nodeid for item in session.items} - log.finished
        broken = [shard for shard, child in enumerate(children, 1) if child.returncode]
        if missing or (broken and not session.testsfailed):
            tails = "\n".join(redact_database_credentials(
                (folder / f"{shard}.log").read_text()[-3000:]) for shard in broken)
            raise session.Interrupted(f"{len(missing)} tests never finished; shards {broken} "
                                      f"exited abnormally\n{tails}")
    return True
