"""bin/ci takes one machine-wide lock, so parallel worktrees' CI runs queue instead of stacking load.

docs/mistakes.md, 2026-09-23 row: parallel full CI from agents' worktrees held the Mac's load at 40-66.
"""

import subprocess
import sys
import time
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _load():
    loader = SourceFileLoader("ci", str(ROOT / "bin" / "ci"))
    spec = spec_from_loader("ci", loader)
    mod = module_from_spec(spec)
    loader.exec_module(mod)
    return mod


ci = _load()

HOLD = """
import fcntl, sys, time
f = open(sys.argv[1], "w")
fcntl.flock(f, fcntl.LOCK_EX)
print("held", flush=True)
time.sleep(float(sys.argv[2]))
"""


def test_a_second_run_waits_until_the_first_releases_the_lock(tmp_path):
    lock = tmp_path / "ci.lock"
    holder = subprocess.Popen([sys.executable, "-c", HOLD, str(lock), "1.5"], stdout=subprocess.PIPE, text=True)
    try:
        assert holder.stdout.readline().strip() == "held"
        start = time.monotonic()
        with ci.machine_lock(lock):
            waited = time.monotonic() - start
        assert waited >= 1.0
    finally:
        holder.wait(timeout=10)


def test_an_uncontended_lock_is_taken_at_once(tmp_path):
    start = time.monotonic()
    with ci.machine_lock(tmp_path / "ci.lock"):
        pass
    assert time.monotonic() - start < 0.5


def test_the_lock_is_released_when_the_run_fails(tmp_path):
    lock = tmp_path / "ci.lock"
    try:
        with ci.machine_lock(lock):
            raise RuntimeError("suite crashed")
    except RuntimeError:
        pass
    start = time.monotonic()
    with ci.machine_lock(lock):
        pass
    assert time.monotonic() - start < 0.5
