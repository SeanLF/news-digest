"""The dev stack's signal tasks send the signal the workflow listens for, to the workflow the alert names.

Each task's run line executes with bash and COMPOSE=echo, so what it would hand to Compose is printed.
"""

import datetime
import os
import subprocess
import tomllib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
TASKS = tomllib.loads((ROOT / "mise.toml").read_text())["tasks"]


def _dry(task: str, **usage: str) -> str:
    env = {k: v for k, v in os.environ.items() if not k.startswith("usage_")}
    env |= {"COMPOSE": "echo"} | {f"usage_{k}": v for k, v in usage.items()}
    r = subprocess.run(["bash", "-c", TASKS[task]["run"]], env=env, capture_output=True, text=True, check=True)
    return r.stdout.strip()


@pytest.mark.parametrize("decision", ["retry", "abort"])
def test_a_parked_run_takes_retry_or_abort_on_the_retry_signal(decision):
    out = _dry(f"digest:{decision}", workflow="digest-2026-11-10")
    assert out.endswith(
        f'temporal workflow signal --workflow-id digest-2026-11-10 --name retry --input {{"decision":"{decision}"}}'
    )


@pytest.mark.parametrize("decision", ["retry", "abort"])
def test_the_workflow_defaults_to_the_dates_run_and_the_date_to_today_utc(decision):
    assert "--workflow-id digest-2026-09-18 " in _dry(f"digest:{decision}", date="2026-09-18")
    today = datetime.datetime.now(datetime.UTC).date().isoformat()
    assert f"--workflow-id digest-{today} " in _dry(f"digest:{decision}")


@pytest.mark.parametrize("decision", ["approve", "reject"])
def test_a_held_run_takes_approve_or_reject_on_the_approve_signal(decision):
    out = _dry(f"digest:{decision}", date="2026-09-18")
    assert out.endswith(f'--workflow-id digest-2026-09-18 --name approve --input {{"decision":"{decision}"}}')
