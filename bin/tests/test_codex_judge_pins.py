"""The Codex judge's three pins move together, or `mise run eval:judges` loses a family.

promptfoo 0.127.0 is built and tested against @openai/codex-sdk ^0.169.1 (its devDependencies), so the
SDK stays inside >=0.169.1 <0.170.0; 0.126.0's provider errored on every Codex call outside its range. And mise.toml pins the Codex CLI that SDK drives. A bump of
promptfoo fails the first test until its required range is read again; a bump of either Codex pin
fails the second.
"""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _evals_deps() -> dict[str, str]:
    return json.loads((ROOT / "evals" / "package.json").read_text())["dependencies"]


def _codex_cli() -> str:
    m = re.search(r'^CODEX_VERSION = "(\S+)"$', (ROOT / "mise.toml").read_text(), re.M)
    assert m, "mise.toml no longer pins CODEX_VERSION"
    return m[1]


def test_codex_sdk_sits_in_the_range_promptfoo_0_127_0_is_built_against():
    deps = _evals_deps()
    assert deps["promptfoo"] == "0.127.0", "promptfoo moved: read its codex-sdk range again and update this test"
    major, minor, patch = (int(x) for x in deps["@openai/codex-sdk"].split("."))
    assert major == 0 and (major, minor, patch) >= (0, 169, 1) and minor < 170


def test_the_codex_cli_the_judge_runs_is_the_sdks_own_version():
    assert _codex_cli() == _evals_deps()["@openai/codex-sdk"]
