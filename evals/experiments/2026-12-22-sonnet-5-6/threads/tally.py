"""usage: tally.py calibrate FACTS.json LINKS.json | final FACTS.json... LINKS.json... | topic TOPIC.json...  -> applies rule.md
Judge files may be given in any order; a rerun that fills in missing answers is one more file."""
import collections, json, os, pathlib, sys

OUT = pathlib.Path(os.environ.get("THREADS_OUT", pathlib.Path(__file__).parent))
REPS = 3
KINDS = {"unsupported": ("supported", False), "other_story": ("this_story", False), "already_known": ("already_known", True)}
LEAST = {"fact errors": 5, "link errors": 3, "good facts": 8}
LEAST_TOPIC = {"  other_story": 2, "  unsupported": 3, "good facts": 8}
MAX_OUT = 3  # runs that may leave the comparison


def answers(paths):
    """case -> the first REPS usable answers; an answer that skips a fact or names an unknown thread is no answer"""
    got, unusable = collections.defaultdict(list), 0
    for path in paths:
        for r in json.load(open(path))["results"]["results"]:
            v, o = r["vars"], (r.get("response") or {}).get("output")
            try:
                o = json.loads(o) if isinstance(o, str) else o
                if "facts" in v:
                    by = {x["id"]: x for x in o["verdicts"]}
                    ok = len(o["verdicts"]) == v["n"] and set(by) == set(range(1, v["n"] + 1)) and all(isinstance(x[f], bool) for x in by.values() for f, _ in KINDS.values())
                    a = by
                else:
                    a = set(o["threads"])
                    ok = a <= {int(i) for i in v["ids"].split()}
            except (KeyError, TypeError, ValueError):
                ok = False
            if ok:
                got[v["case"]].append((v, a))
            else:
                unusable += 1
    print(f"judge answers {sum(map(len, got.values()))} usable, {unusable} not")
    return {c: rows[:REPS] for c, rows in got.items()}


def faults(rows, n):
    """the kinds of fault that most answers see in fact n"""
    return [k for k, (field, bad) in KINDS.items() if sum(a[n][field] is bad for _, a in rows) * 2 > REPS]


def accepted(rows):
    return {t for t, k in collections.Counter(t for _, a in rows for t in a).items() if k * 2 > REPS}


def calibrate(paths):
    got = answers(paths)
    size = {n: len(json.load(open(OUT / f"calibrate-{n}-cases.yaml"))) for n in ("facts", "links")}
    facts = {c: r for c, r in got.items() if "facts" in r[0][0]}
    links = {c: r for c, r in got.items() if "facts" not in r[0][0]}
    if any(len(r) < REPS for r in got.values()) or len(facts) != size["facts"] or len(links) != size["links"]:
        sys.exit("no verdict on the judge: answers are missing")
    hit, n = collections.Counter(), collections.Counter()
    for c, rows in sorted(facts.items()):
        listed = rows[0][0]["facts"].split("\n")
        for i, kind in enumerate(rows[0][0]["known"].split(" "), 1):
            seen = faults(rows, i)
            right = not seen if kind == "clean" else kind in seen
            n[kind] += 1
            hit[kind] += right
            if not right:
                print(f"  {c}: {kind} fact read as {seen or 'clean'}: {listed[i - 1][:150]}")
    for c, rows in sorted(links.items()):
        known = {int(t) for t in rows[0][0]["known"].split()}
        n["link"] += 1
        hit["link"] += accepted(rows) == known
        if accepted(rows) != known:
            print(f"  {c}: known {known or 'none'}, judge says {accepted(rows) or 'none'}: {rows[0][0]['today'][:100]}")
    allowed = {"unsupported": 1, "other_story": 1, "already_known": 1, "clean": 2, "link": 1}
    trusted = all(n[k] - hit[k] <= a for k, a in allowed.items())
    for k, a in allowed.items():
        print(f"{k:14}{hit[k]:3} of {n[k]} right, at most {a} wrong allowed")
    print("judge used" if trusted else "STOP: judge not used, no decision here")
    sys.exit(not trusted)


def keyed(name, paths):
    """the key, the judge's answers and the arms' runs; stops when any is incomplete"""
    key = [json.loads(line) for line in open(OUT / name)]
    meta, arms = key[0], key[0]["arms"]
    got = answers(paths)
    want = set(meta["facts"]) | set(meta["links"])
    if stray := set(got) - want:
        sys.exit(f"no decision: answers for cases the key does not have (another cases.ts run?): {sorted(stray)[:5]}")
    A = {(k["arm"], k["run"]): k for k in key if k["type"] == "arm"}
    if set(A) != {(a, r) for a in arms for r in meta["runs"]}:
        sys.exit("no decision: the key lacks an arm or a run")
    if short := sorted(c for c in want if len(got.get(c, [])) < REPS):
        sys.exit(f"no decision: {len(short)} of {len(want)} cases have fewer than {REPS} answers: {' '.join(short[:20])}")
    return key, got, A


def reading(T, m, new, old, least):
    """how much worse the new pair is than the old one, the allowance, the larger gap within a pair, and what that says"""
    floor = max(abs(T[f"{new}-a"][m] - T[f"{new}-b"][m]), abs(T[f"{old}-a"][m] - T[f"{old}-b"][m]))
    allow = max(least, floor)
    worse_by = T[f"{new}-a"][m] + T[f"{new}-b"][m] - T[f"{old}-a"][m] - T[f"{old}-b"][m]
    if m == "good facts":
        worse_by = -worse_by
    v = "worse" if worse_by > 2 * allow else "unclear" if worse_by > allow or floor > 3 * least else "no worse"
    return worse_by, allow, floor, v


def failed_reading(T, new, old):
    extra = sum(T[f"{new}-{x}"]["failed runs"] - T[f"{old}-{x}"]["failed runs"] for x in "ab")
    return extra, "worse" if extra >= 2 else "unclear" if extra == 1 else "no worse"


def final(paths):
    key, got, A = keyed("key.jsonl", paths)
    meta, arms = key[0], key[0]["arms"]
    T = {a: collections.Counter() for a in arms}
    for k in key:
        if k["type"] == "fact":
            seen = faults(got[k["case"]], k["n"])
            T[k["arm"]].update(["facts shown", "fact errors" if seen else "good facts", *(f"  {x}" for x in seen)])
        elif k["type"] == "link":
            ok = accepted(got[k["case"]])
            wrong = k["linked"] is not None and k["linked"] not in ok
            # A thread takes one story a day, so a thread that another story of this arm took could not be linked again.
            missed = k["linked"] is None and bool(ok - set(k["others"]))
            T[k["arm"]].update((["link errors"] if wrong or missed else []) + (["  wrong thread"] if wrong else []) + (["  missed thread"] if missed else []))
    for (arm, _), k in A.items():
        T[arm]["failed runs"] += k["failed"]
        T[arm]["$ x100"] += round(100 * ((k["usage"] or {}).get("costUsd") or 0))
        if k["used"]:
            T[arm].update({"stories linked": k["linked"], "facts written": k["written"], "facts kept by the audit": k["kept"], "audits failed open": k["failed_open"]})
    print(f"runs used {len(meta['used'])} of {len(meta['runs'])}; fact cases {len(meta['facts'])}; stories linked differently {len(meta['links'])}, alike {meta['agreed']} (not judged)")
    print(f"{'':26}" + "".join(f"{a:>9}" for a in arms))
    for row in ("failed runs", "stories linked", "facts written", "facts kept by the audit", "audits failed open", "facts shown", "good facts", "fact errors", "  unsupported", "  other_story", "  already_known", "link errors", "  wrong thread", "  missed thread", "$ x100"):
        print(f"{row:26}" + "".join(f"{T[a][row]:9}" for a in arms))
    for k in A.values():
        if k["failed"]:
            print(f"  FAILED {k['arm']} run {k['run']}: {k['why'][:200]}")

    read, better = [], False
    extra, v = failed_reading(T, "main", "prod")
    read.append(v)
    print(f"failed runs, main less production: {extra:+d}: {read[0]}")
    left = len(meta["runs"]) - len(meta["used"])
    if left > MAX_OUT:
        read.append("unclear")
        print(f"{left} runs left out, more than {MAX_OUT}: the counts decide nothing")
    else:
        for m, least in LEAST.items():
            worse_by, allow, floor, v = reading(T, m, "main", "prod", least)
            better |= m == "fact errors" and worse_by < -2 * allow
            read.append(v)
            print(f"{m}: main worse by {worse_by:+d} (both arms summed), allowance {allow} (gap within a pair {floor}): {v}")
    verdict = "FAIL" if "worse" in read else "UNCLEAR" if "unclear" in read else "PASS"
    print(f"{verdict}{': fewer fact errors than production' if verdict == 'PASS' and better else ''}")


def topic(paths):
    key, got, A = keyed("key-topic.jsonl", paths)
    meta, arms = key[0], key[0]["arms"]
    T = {a: collections.Counter() for a in arms}
    for k in key:
        if k["type"] == "fact":
            seen = faults(got[k["case"]], k["n"])
            T[k["arm"]].update(["facts shown", "fact errors" if seen else "good facts", *(f"  {x}" for x in seen)])
    for (arm, _), k in A.items():
        T[arm]["failed runs"] += k["failed"]
    print(f"runs used {len(meta['used'])} of {len(meta['runs'])}; thread days judged {len(meta['facts'])}, left out as linked differently {meta['apart']}")
    print(f"{'':26}" + "".join(f"{a:>9}" for a in arms))
    for row in ("failed runs", "facts shown", "good facts", "fact errors", "  other_story", "  unsupported", "  already_known"):
        print(f"{row:26}" + "".join(f"{T[a][row]:9}" for a in arms))
    for k in A.values():
        if k["failed"]:
            print(f"  FAILED {k['arm']} run {k['run']}: {k['why'][:200]}")

    extra, v = failed_reading(T, "topic", "main")
    read, fewer = [v], False
    print(f"failed runs, topic less main: {extra:+d}: {v}")
    left = len(meta["runs"]) - len(meta["used"])
    if left > MAX_OUT:
        read.append("unclear")
        print(f"{left} runs left out, more than {MAX_OUT}: the counts decide nothing")
    else:
        for m, least in LEAST_TOPIC.items():
            worse_by, allow, floor, v = reading(T, m, "topic", "main", least)
            fewer |= m == "  other_story" and worse_by < -2 * allow
            read.append(v)
            print(f"{m.strip()}: topic worse by {worse_by:+d} (both arms summed), allowance {allow} (gap within a pair {floor}): {v}")
    print("WORSE" if "worse" in read else "UNCLEAR" if "unclear" in read else "BETTER: fewer facts of another story" if fewer else "NO WORSE: no gain shown")


if len(sys.argv) < 3 or sys.argv[1] not in ("calibrate", "final", "topic"):
    sys.exit(__doc__)
{"calibrate": calibrate, "final": final, "topic": topic}[sys.argv[1]](sys.argv[2:])
