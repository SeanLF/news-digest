import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXPERIMENTS = ROOT / "evals" / "experiments"
FROM = "2026-12-11"
FLOOR = re.compile(r"(?i)noise floor|control arm|\bcontrol\b")


def rules_missing_a_floor(experiments: Path = EXPERIMENTS, since: str = FROM) -> list[str]:
    missing = []
    for results in sorted(p for name in ("results.md", "rule.md") for p in experiments.rglob(name)):
        folder = results.parent.relative_to(experiments).as_posix()
        if folder[:10] < since:
            continue
        text = results.read_text(encoding="utf-8")
        if re.search(r"(?i)decision rule|\brule\b", text) and not FLOOR.search(text):
            missing.append(folder)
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
    nested = floored / "select"
    nested.mkdir()
    (nested / "rule.md").write_text("## Decision rule\n\nPass if mean >= 0.5.\n")
    assert rules_missing_a_floor(tmp_path) == ["2026-12-11-bare", "2026-12-11-floored/select"]


MODEL_CLI = re.compile(r"""["'`](?:claude|codex)["'`]\s*,|\b(?:claude (?:-p|--print)|codex exec)\b""")


def hand_rolled_runners(experiments: Path = EXPERIMENTS) -> list[str]:
    scripts = (p for ext in ("py", "ts", "sh") for p in experiments.glob(f"*/**/*.{ext}"))
    return sorted(
        p.relative_to(experiments).as_posix() for p in scripts if MODEL_CLI.search(p.read_text(encoding="utf-8"))
    )


def test_no_experiment_script_starts_a_model_cli_instead_of_promptfoo():
    assert hand_rolled_runners() == []


def test_a_script_that_starts_a_model_cli_is_caught(tmp_path: Path):
    exp = tmp_path / "2026-12-21-judge"
    exp.mkdir()
    (exp / "judge.py").write_text('subprocess.run(["claude", "-p", "--model", "opus"])\n')
    (exp / "run.sh").write_text("claude -p < prompt.txt\n")
    (exp / "tally.py").write_text('LABELS = {"claude": 1}\n')
    (exp / "write").mkdir()
    (exp / "write" / "judge.py").write_text('subprocess.run(["codex", "exec"])\n')
    assert hand_rolled_runners(tmp_path) == [
        "2026-12-21-judge/judge.py",
        "2026-12-21-judge/run.sh",
        "2026-12-21-judge/write/judge.py",
    ]
