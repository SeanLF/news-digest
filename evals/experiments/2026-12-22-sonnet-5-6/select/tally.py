"""usage: tally.py calibration results.json | tally.py replay replay.json... | tally.py judge results.json   (rule.md)"""
import collections, itertools, sys

from cases import COMPARISONS, load, output, replays

mean = lambda v: sum(v) / len(v) if v else float("nan")
state = lambda text: dict(x.split(":") for x in text.split())


def judged(path):
    """{(kind, pair): [(winner, {(side, cluster): defect kind})] per order}, sides by name, plus the discarded defects"""
    pairs, dropped, bad = collections.defaultdict(list), collections.Counter(), 0
    for r in load(path):
        v, o = r["vars"], output(r)
        reading = None
        if "verdict" in o:
            side = {"A": v["side_a"], "B": v["side_b"]}
            picked = {"A": state(v["state_a"]), "B": state(v["state_b"])}
            defects = {}
            for d in o["defects"]:
                me, c = d["side"], d["cluster"].strip()
                mine, theirs = picked[me].get(c), picked["B" if me == "A" else "A"].get(c)
                if (d["kind"] == "missed_major") != (mine is None):
                    dropped["contradicts the picks"] += 1
                elif mine == theirs:
                    dropped["shared by both sides"] += 1
                else:
                    defects[side[me], c] = d["kind"]
            reading = (side.get(o["verdict"], "equal"), defects)
        else:
            bad += 1
        pairs[v["kind"], v["pair"]].append(reading)
    print(f"unusable replies {bad}; defects discarded {dict(dropped)}")
    return pairs


def settle(readings):
    """(winner, confirmed defects), or None unless both orders answered: a verdict or a defect counts when both orders give it"""
    if len(readings) != 2 or None in readings:
        return None
    (w1, d1), (w2, d2) = readings
    return w1 if w1 == w2 else "split", {k: (d1[k], d2[k]) for k in d1.keys() & d2.keys()}


def calibration(path):
    ok, n = collections.Counter(), collections.Counter()
    for (kind, name), readings in judged(path).items():
        n[kind] += 1
        s = settle(readings)
        right = s is not None and s[0] == ("equal" if kind == "identical" else "clean")
        ok[kind] += right
        if not right:
            print("  miss", name, s and s[0])
    passed = True
    for kind, bar in (("identical", 0.8), ("dropped", 0.9), ("added", 0.9)):
        good = n[kind] >= 20 and ok[kind] >= bar * n[kind]
        passed &= good
        print(f"{kind}: {ok[kind]}/{n[kind]}, needs {bar:.0%} of at least 20: {'pass' if good else 'FAIL'}")
    print("judge calibrated" if passed else "judge NOT calibrated: do not run judge.yaml")


def replay(paths):
    usage, failed = collections.defaultdict(list), collections.Counter()
    for r in (r for p in paths for r in load(p)):
        o, arm = output(r), r["provider"]["label"]
        if o.get("mode") not in (None, "select"):
            continue
        if o.get("artifact"):
            usage[arm].append(r["response"]["metadata"]["usage"] | {"ms": r["latencyMs"]})
        else:
            failed[arm] += 1
    got = replays(paths)
    for arm in sorted(usage.keys() | failed.keys()):
        u, t = usage[arm], lambda f: mean([x["tokens"].get(f, 0) for x in usage[arm]])
        reps = [p for (a, _), v in got.items() if a == arm for p in v]
        size = lambda tier: mean([sum(t == tier for t in p.values()) for p in reps])
        print(f"{arm:16} ok {len(u)} failed {failed[arm]} | ${mean([x['costUsd'] for x in u]):.3f} a call, ${sum(x['costUsd'] for x in u):.2f} in all | new input {t('cache_creation_input_tokens') + t('input_tokens'):,.0f} | output {t('output_tokens'):,.0f} | {mean([x['ms'] for x in u]) / 1000:.0f} s | must {size('must_know'):.1f} should {size('should_know'):.1f}")
    jac = lambda x, y: len(x & y) / len(x | y) if x | y else 1
    top = lambda p: {c for c, t in p.items() if t == "must_know"}
    arms, runs = sorted({a for a, _ in got}), sorted({r for _, r in got})
    for a, b in itertools.combinations_with_replacement(arms, 2):
        both = [(x, y) for r in runs for x, y in (itertools.combinations(got.get((a, r), []), 2) if a == b else itertools.product(got.get((a, r), []), got.get((b, r), [])))]
        if both:
            print(f"overlap {a} / {b}: picked clusters {mean([jac(set(x), set(y)) for x, y in both]):.1%}, must-know {mean([jac(top(x), top(y)) for x, y in both]):.1%} ({len(both)} pairs)")


def verdicts(path):
    rows = collections.defaultdict(list)
    for (kind, name), readings in judged(path).items():
        rows[kind].append((name, settle(readings)))
    score = {}
    for kind, (control, new) in COMPARISONS.items():
        done = [(n, s) for n, s in rows[kind] if s]
        wins = collections.Counter(s[0] for _, s in done)
        faulty = {arm: [n for n, (_, d) in done if any(side == arm for side, _ in d)] for arm in (control, new)}
        kinds = collections.Counter((side, " or ".join(sorted(set(k)))) for _, (_, d) in done for (side, _), k in d.items())
        score[kind] = (len(faulty[new]) - len(faulty[control]), wins[control] - wins[new], len(done))
        print(f"\n{kind}: {new} against {control}, {len(done)} of {len(rows[kind])} pairs settled")
        print(f"  {new} better {wins[new]}, {control} better {wins[control]}, equal {wins['equal']}, the orders disagree {wins['split']}")
        print(f"  pairs with a confirmed one-sided defect: {new} {len(faulty[new])}, {control} {len(faulty[control])} | {dict(kinds)}")
    d, l, _ = score["floor"]
    margin = max(4, abs(d), abs(l))
    print(f"\nfloor: D {d:+d}, L {l:+d}; margin M = {margin}")
    if any(n < 22 for *_, n in score.values()):
        print("NOT READABLE: a comparison has under 22 settled pairs")
        return
    if margin > 6:
        print("NOT READABLE: 5.5 differs from itself by more than 6 pairs")
        return
    for kind in ("56-all", "56-grep", "56-lean"):
        d, l, _ = score[kind]
        print(f"{kind} against 55: D {d:+d}, L {l:+d}: {'at least as good' if max(d, l) <= 2 else 'worse' if max(d, l) > margin else 'undecided'}")
    better = lambda d, l: min(-d, -l) > 2 and max(-d, -l) > margin
    d, l, _ = score["reading"]
    print(f"reading every file, against grepping: D {d:+d}, L {l:+d}: {'buys better picks' if better(d, l) else 'no gain shown'}")
    d, l, _ = score["prompt"]
    print(f"lean prompt, against today's, both on 5.6: D {d:+d}, L {l:+d}: {'better' if better(d, l) else 'worse' if max(d, l) > margin else 'no difference shown'}")


if __name__ == "__main__":
    {"calibration": lambda p: calibration(p[0]), "replay": replay, "judge": lambda p: verdicts(p[0])}[sys.argv[1]](sys.argv[2:])
