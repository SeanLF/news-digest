import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXPERIMENTS = ROOT / "evals" / "experiments"
FROM = "2026-12-11"
FLOOR = re.compile(r"(?i)noise floor|control arm|\bcontrol\b")


def rules_missing_a_floor(experiments: Path = EXPERIMENTS, since: str = FROM) -> list[str]:
    missing = []
    for results in sorted(experiments.glob("*/results.md")):
        date = results.parent.name[:10]
        if date < since:
            continue
        text = results.read_text(encoding="utf-8")
        if re.search(r"(?i)decision rule|\brule\b", text) and not FLOOR.search(text):
            missing.append(results.parent.name)
    return missing


def test_an_experiment_rule_names_its_noise_floor_or_control():
    assert rules_missing_a_floor() == []


def test_a_rule_without_a_floor_is_caught(tmp_path: Path):
    bare = tmp_path / "2026-12-11-bare"
    bare.mkdir()
    (bare / "results.md").write_text("## Decision rule\n\nPass if at most 5% of pairs have a defect.\n")
    floored = tmp_path / "2026-12-11-floored"
    floored.mkdir()
    (floored / "results.md").write_text("## Decision rule\n\nNoise floor: a rerun of the deployed code.\n")
    old = tmp_path / "2026-12-01-old"
    old.mkdir()
    (old / "results.md").write_text("## Decision rule\n\nPass if mean >= 0.5.\n")
    assert rules_missing_a_floor(tmp_path) == ["2026-12-11-bare"]
