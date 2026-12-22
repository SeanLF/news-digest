"""usage: cases.py calibrate -> calibration-cases.yaml | cases.py judge replay.json... -> judge-cases.yaml
Both read days.jsonl (data.sql)."""
import collections, json, pathlib, re, sys

HERE = pathlib.Path(__file__).parent
TIERS = ("must_know", "should_know")
# comparison: (control arm, new arm)
COMPARISONS = {"floor": ("55", "55-again"), "56-all": ("55", "56-all"), "56-grep": ("55", "56-grep"), "reading": ("56-grep", "56-all"), "56-lean": ("55", "56-lean"), "prompt": ("56-all", "56-lean")}
# One unpicked cluster a day that is plainly sport, a recipe or a film review, chosen by reading the cluster names.
OUT_OF_SCOPE = {353: 11, 354: 74, 355: 64, 356: 14, 357: 7, 358: 89, 359: 89, 360: 262, 361: 72, 362: 55, 363: 227, 364: 174, 365: 6, 366: 194, 367: 13, 368: 5, 369: 125, 370: 67, 371: 15, 372: 142, 373: 2, 374: 36, 375: 63, 376: 13, 377: 4, 378: 5, 379: 23, 380: 180, 381: 30}


def load(path):
    return json.load(open(path))["results"]["results"]


def output(row):
    o = (row.get("response") or {}).get("output")
    try:
        return json.loads(o) if isinstance(o, str) else o or {}
    except ValueError:
        return {}


def picks(selected):
    return {p["cluster_index"]: t for t in reversed(TIERS) for p in selected[t]}


def replays(paths):
    """{(arm, run): [picks of rep 1, picks of rep 2, ...]}, SELECT calls that completed"""
    got = collections.defaultdict(list)
    for path in paths:
        for r in load(path):
            o = output(r)
            if o.get("mode") == "select" and o.get("artifact"):
                got[r["provider"]["label"], int(r["vars"]["run"])].append(picks(o["artifact"]))
    return got


def clean(text):
    return re.sub(r"[{}]|https?://\S+", "", text)


def days():
    return {d["run"]: d for d in map(json.loads, open(HERE / "days.jsonl"))}


def pair(day, kind, name, first, second, sides, expected=None):
    """the same two selections in both orders; sides names who is first and second"""
    clusters, titles = day["clusters"], day["titles"]
    line = lambda c: f"C{c} {clusters[c]['story']}"
    show = lambda p: "\n".join(f"{t}:\n" + "\n".join(f"- {line(c)}" for c in sorted(p) if p[c] == t) for t in TIERS)

    def differences(a, b):
        out = [f"- only {s} picked {line(c)} ({p[c]})" for s, p, q in (("A", a, b), ("B", b, a)) for c in sorted(p) if c not in q]
        out += [f"- {line(c)}: {a[c]} in A, {b[c]} in B" for c in sorted(a) if c in b and a[c] != b[c]]
        return "\n".join(out) or "They do not differ."

    sample = lambda ids: " / ".join(titles[i] for i in ids[:2] if titles.get(i)) if len(ids) > 1 else ""
    shared = {
        "clusters": "\n".join(f"C{i} | {len(c['article_ids'])} | {c['story']} | {sample(c['article_ids'])}" for i, c in enumerate(clusters)),
        "recap": day["recap"] or "(none)",
        "yesterday": "\n".join(dict.fromkeys((day["yesterday"] or "(none)").splitlines())),
    }
    state = lambda p: " ".join(f"C{c}:{t}" for c, t in sorted(p.items()))
    cases = []
    for a, b, order in ((first, second, sides), (second, first, sides[::-1])):
        v = {**shared, "a": show(a), "b": show(b), "differences": differences(a, b)}
        v = {k: clean(x) for k, x in v.items()}
        v |= {"kind": kind, "pair": name, "side_a": order[0], "side_b": order[1], "state_a": state(a), "state_b": state(b)}
        if expected:
            v["expected"] = "equal" if expected == "equal" else "AB"[order.index(expected)]
        cases.append({"description": f"{name} A={order[0]}", "vars": v})
    return cases


def write(name, cases):
    json.dump(cases, open(HERE / name, "w"), ensure_ascii=False)
    print(f"{name}: {len(cases)} cases, {collections.Counter(c['vars']['kind'] for c in cases)}")
    print("mean prompt vars, characters:", sum(sum(len(c["vars"][k]) for k in ("clusters", "recap", "yesterday", "a", "b", "differences")) for c in cases) // len(cases))


def largest_alone(day, p):
    """the largest must-know cluster of at least 8 articles whose name shares no proper noun with another pick's (US and Trump
    aside), else None: if another pick covers the same story, dropping this one is not a missed story"""
    clusters = day["clusters"]
    names = lambda c: set(re.findall(r"\b[A-Z]\w+", clusters[c]["story"])) - {"US", "Trump"}
    size = lambda c: len(clusters[c]["article_ids"])
    alone = [c for c, t in p.items() if t == "must_know" and size(c) >= 8 and not any(names(c) & names(o) for o in p if o != c)]
    return max(alone, key=size, default=None)


def calibrate():
    D, cases = days(), []
    for run, junk in OUT_OF_SCOPE.items():
        day, real = D[run], picks(D[run]["selected"])
        assert junk not in real, f"run {run} picked C{junk}"
        cases += pair(day, "identical", f"identical/{run}", real, dict(real), ("clean", "copy"), "equal")
        cases += pair(day, "added", f"added/{run}", real, {**real, junk: "should_know"}, ("clean", "planted"), "clean")
        top = largest_alone(day, real)
        if top is not None:
            cases += pair(day, "dropped", f"dropped/{run}", real, {c: t for c, t in real.items() if c != top}, ("clean", "planted"), "clean")
    write("calibration-cases.yaml", cases)


def judge(paths):
    D, got, cases = days(), replays(paths), []
    for kind, (control, new) in COMPARISONS.items():
        for run in sorted({r for _, r in got}):
            for rep, (x, y) in enumerate(zip(got[control, run], got[new, run]), 1):
                cases += pair(D[run], kind, f"{kind}/{run}/{rep}", x, y, (control, new))
    write("judge-cases.yaml", cases)


if __name__ == "__main__":
    calibrate() if sys.argv[1] == "calibrate" else judge(sys.argv[2:])
