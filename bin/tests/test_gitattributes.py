""".gitattributes covers every generated file and every extensionless script, so a new one cannot slip by.

Generated: lock files, *.gen.* files and anything under a fixtures/ directory are linguist-generated
(GitHub collapses them in review; their diffs stay readable locally). Scripts: an extensionless
executable under bin/ or mise-tasks/ is checked out with LF endings, or its shebang breaks.
"""

import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKIP_DIRS = {".git", "node_modules", ".venv", "bundle", "dist", "data", ".claude", "__pycache__"}
LOCKS = {"pnpm-lock.yaml", "package-lock.json", "uv.lock"}


def _tree() -> list[str]:
    out = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            out.append(str((Path(dirpath) / name).relative_to(ROOT)))
    return out


def _mirror(tmp_path: Path) -> list[str]:
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    (tmp_path / ".gitattributes").write_text((ROOT / ".gitattributes").read_text())
    tree = _tree()
    for rel in tree:
        if rel.rsplit("/", 1)[-1] == ".gitignore":
            (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
            (tmp_path / rel).write_text((ROOT / rel).read_text())
    res = subprocess.run(
        ["git", "-C", str(tmp_path), "check-ignore", "--no-index", "--stdin"],
        input="\n".join(tree),
        capture_output=True,
        text=True,
    )
    ignored = set(res.stdout.splitlines())
    return [p for p in tree if p not in ignored]


def _attr(tmp_path: Path, attr: str, paths: list[str]) -> dict[str, str]:
    res = subprocess.run(
        ["git", "-C", str(tmp_path), "check-attr", attr, "--stdin"],
        input="\n".join(paths),
        capture_output=True,
        text=True,
        check=True,
    )
    return {line.split(": ")[0]: line.rsplit(": ", 1)[1] for line in res.stdout.splitlines()}


def _generated(path: str) -> bool:
    name = path.rsplit("/", 1)[-1]
    return name in LOCKS or ".gen." in name or "/fixtures/" in f"/{path}"


def test_every_generated_file_is_marked_linguist_generated(tmp_path):
    paths = [p for p in _mirror(tmp_path) if _generated(p)]
    assert paths
    unmarked = sorted(p for p, v in _attr(tmp_path, "linguist-generated", paths).items() if v != "set")
    assert unmarked == []


def test_every_extensionless_script_checks_out_with_lf(tmp_path):
    paths = [
        p
        for p in _mirror(tmp_path)
        if p.split("/", 1)[0] in {"bin", "mise-tasks"}
        and "." not in p.rsplit("/", 1)[-1]
        and os.access(ROOT / p, os.X_OK)
    ]
    assert paths
    not_lf = sorted(p for p, v in _attr(tmp_path, "eol", paths).items() if v != "lf")
    assert not_lf == []
