"""pytest --shards N reports what one process would: every result, never a smaller green run."""

import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path
from xml.etree import ElementTree

import pytest

API = Path(__file__).resolve().parents[1]


@pytest.fixture
def suite(tmp_path):
    """Start this suite's conftest on a few throwaway modules, in three processes."""
    shutil.copy(API / "tests" / "conftest.py", tmp_path)
    started = []

    def start(**modules):
        for name, body in modules.items():
            (tmp_path / f"test_{name}.py").write_text(f"import os, pathlib, time, pytest\n{body}\n")
        env = {k: v for k, v in os.environ.items() if not k.startswith("PP_TEST_SHARD")}
        started.append(subprocess.Popen(
            [sys.executable, "-m", "pytest", "-q", "-c", os.devnull, "--rootdir=.", "--shards=3",
             "-p", "no:cacheprovider", "--junitxml=junit.xml", "."],
            cwd=tmp_path, env={**env, "PYTHONPATH": str(API)}, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT))
        return started[-1]

    yield start
    for process in started:
        process.kill()
        process.communicate()


# The first shard to start sleeps, so the other modules run in the other two.
SLOW = "def test_slow(): time.sleep(3)"


def test_a_skip_in_another_shard_hides_no_failure(suite, tmp_path):
    skip, bug = "def test_skip(): pytest.skip('why')", "def test_bug(): assert 0, 'BUG'"
    run = suite(a=SLOW, b=skip, c=bug)
    output, _ = run.communicate(timeout=60)
    assert run.returncode == 1 and "1 failed, 1 passed, 1 skipped" in output, output
    cases = ElementTree.parse(tmp_path / "junit.xml").iter("testcase")
    assert {(c.get("name"), *(child.tag for child in c)) for c in cases} == {
        ("test_slow",), ("test_skip", "skipped"), ("test_bug", "failure")}


def test_a_shard_that_dies_is_never_green(suite):
    dies = "def test_dies():\n    if 'PP_TEST_SHARD' in os.environ: os._exit(0)"
    run = suite(a=SLOW, b=dies)
    output, _ = run.communicate(timeout=60)
    assert run.returncode == 2 and "1 tests never finished" in output, output


def running(pid):
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0] != "Z"
    except (FileNotFoundError, ProcessLookupError):
        return False


def test_shards_die_with_the_run(suite, tmp_path):
    """Left behind, they would keep claiming modules and use the next run's database schemas."""
    body = """def test_{0}():
    pathlib.Path('{0}.pid').write_text(str(os.getpid()))
    time.sleep(50)"""
    run = suite(**{name: body.format(name) for name in "abc"})
    end = time.monotonic() + 30
    while len(pids := [p.read_text() for p in tmp_path.glob("*.pid")]) < 3 or "" in pids:
        assert time.monotonic() < end, pids
        time.sleep(0.05)
    run.send_signal(signal.SIGTERM)
    end = time.monotonic() + 10
    while left := [pid for pid in pids if running(pid)]:
        assert time.monotonic() < end, left
        time.sleep(0.05)
