"""`mise run prod:deploy` hands HEAD's full SHA to seanfloyd-infra's bin/deploy-digest, found through INFRA_DIR.

The task's script step (the one after the Touch ID step) runs with bash in a scratch git repository, so HEAD
and .env are the test's own and neither mise nor Touch ID is needed.
"""

import os
import subprocess
import tomllib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
TASKS = tomllib.loads((ROOT / "mise.toml").read_text())["tasks"]


@pytest.fixture
def checkout(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    git = ["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t.invalid"]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
    head = subprocess.run([*git, "rev-parse", "HEAD"], check=True, capture_output=True, text=True).stdout.strip()
    return repo, head


def _script(task: str) -> str:
    steps = TASKS[task]["run"]
    assert len(steps) == 2 and "touch_id" in steps[0], "the first step is the Touch ID check"
    return steps[1]


def _deploy(repo: Path, task: str = "prod:deploy", **extra: str) -> subprocess.CompletedProcess:
    env = {k: v for k, v in os.environ.items() if k != "INFRA_DIR"} | extra
    return subprocess.run(["bash", "-c", _script(task)], cwd=repo, env=env, capture_output=True, text=True)


def _fake_infra(tmp_path: Path) -> Path:
    script = tmp_path / "infra" / "bin" / "deploy-digest"
    script.parent.mkdir(parents=True)
    script.write_text(f'#!/bin/sh\necho "$@" > {tmp_path}/args\n')
    script.chmod(0o755)
    return tmp_path / "infra"


def test_runs_deploy_digest_with_heads_full_sha(checkout, tmp_path):
    repo, head = checkout
    (repo / ".env").write_text(f"INFRA_DIR={_fake_infra(tmp_path)}\n")
    r = _deploy(repo)
    assert r.returncode == 0, r.stderr
    assert (tmp_path / "args").read_text().split() == [head]


def test_refuses_without_infra_dir(checkout):
    r = _deploy(checkout[0])
    assert r.returncode == 2
    assert "INFRA_DIR is unset" in r.stderr


def test_refuses_when_deploy_digest_is_missing(checkout, tmp_path):
    repo, _ = checkout
    (repo / ".env").write_text(f"INFRA_DIR={tmp_path / 'nowhere'}\n")
    r = _deploy(repo)
    assert r.returncode == 2
    assert f"{tmp_path / 'nowhere'}/bin/deploy-digest" in r.stderr


def test_rollback_hands_the_version_to_deploy_digest(checkout, tmp_path):
    repo, _ = checkout
    r = _deploy(repo, "prod:rollback", INFRA_DIR=str(_fake_infra(tmp_path)), usage_version="abc123")
    assert r.returncode == 0, r.stderr
    assert (tmp_path / "args").read_text().split() == ["--rollback", "abc123"]


def test_both_production_tasks_confirm_and_check_touch_id_first():
    for name in ("prod:deploy", "prod:rollback"):
        assert TASKS[name]["confirm"]["default"] == "no"
        assert TASKS[name]["run"][0] == "{{vars.touch_id}}"
