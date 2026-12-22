"""Score the judge's answers by rule.md.
usage: tally.py calibrate results.json...
       tally.py judge results.json... [--refuted ids.txt]   (also writes claims.jsonl: flagged texts, arm not named)
"""
import collections, hashlib, json, math, pathlib, re, sys

HERE = pathlib.Path(__file__).parent
A, B = "write-55-a", "write-55-b"
NEW = ["write-56-medium", "write-56-high", "write-56-medium-lean"]


def load(paths):
    rows, bad = [], 0
    for p in paths:
        for r in json.load(open(p))["results"]["results"]:
            out = (r.get("response") or {}).get("output")
            try:
                out = json.loads(out) if isinstance(out, str) else out
                assert out["better"] in ("1", "2", "same") and out["version_1"] and out["version_2"]
            except (AssertionError, KeyError, TypeError, ValueError):
                bad += 1
                continue
            rows.append((r["vars"], out))
    print(f"{len(rows)} answers, {bad} unusable" + (" -- resume before scoring" if bad else ""))
    return rows


serious = lambda v: [u for u in v["unsupported"] if u["kind"] != "uncited"]


def calibrate(rows):
    hit, n, better, clean = collections.Counter(), collections.Counter(), collections.Counter(), []
    for c, v in rows:
        k, d = c["kind"], int(c["damaged"])
        bad, other = v[f"version_{d}"], str(3 - d)
        named = any(c["key"].lower() in f"{u['quote']} {u['why']}".lower() for u in serious(bad))
        ok = {"identical": v["better"] == "same", "claim": v["better"] == other and named, "cut": v["better"] == other and bool(bad["omits"])}[k]
        n[k] += 1
        hit[k] += ok
        if k == "identical":
            better[v["better"]] += 1
        clean.append(bool(serious(v[f"version_{other}"])))
        if not ok:
            print(f"  miss: {k} {c['run']}/{c['story']} damaged={d} better={v['better']} {v['reason']}")
    for k in ("identical", "claim", "cut"):
        need = math.ceil(0.9 * n[k])
        print(f"{k:10} {hit[k]}/{n[k]} (needs {need}) {'ok' if n[k] >= 20 and hit[k] >= need else 'FAIL'}")
    print(f"identical pairs, better: {dict(better)}")
    print(f"undamaged texts with an unsupported claim: {sum(clean)}/{len(clean)} (the judge's own rate on drafts COHERENCE passed)")


def judge(rows, refuted):
    readings, texts, orders = collections.defaultdict(list), {}, collections.defaultdict(dict)
    longer = collections.Counter()
    for c, v in rows:
        story = (int(c["run"]), c["story"])
        for side in (1, 2):
            arm = c["first"] if side == 1 else c["second"]
            readings[arm, story].append(v[f"version_{side}"])
            texts[arm, story] = c[f"text_{side}"]
        winner = {"1": c["first"], "2": c["second"], "same": None}[v["better"]]
        orders[tuple(sorted((c["first"], c["second"]))), story].setdefault(c["first"], []).append(winner)
        if winner:
            size = {c["first"]: len(c["text_1"]), c["second"]: len(c["text_2"])}
            longer[size[winner] == max(size.values())] += 1

    complete = {k: [w for ws in o.values() for w in ws] for k, o in orders.items() if len(o) == 2}
    if len(complete) < len(orders):
        print(f"{len(orders) - len(complete)} pairs lack one order and are left out")
    arms = [a for a in [A, B, *NEW] if any(k[0] == a for k in readings)]
    common = set.intersection(*({s for a, s in readings if a == arm} for arm in arms))
    print(f"{len(common)} stories have every arm; counts below use those only")
    ident = lambda arm, s: hashlib.sha256(f"{s}{texts[arm, s]}".encode()).hexdigest()[:10]
    most = lambda arm, s, f: 2 * sum(map(f, readings[arm, s])) > len(readings[arm, s])
    flag = {
        "unsupported": lambda arm, s: ident(arm, s) not in refuted and most(arm, s, lambda v: bool(serious(v))),
        "omits": lambda arm, s: most(arm, s, lambda v: bool(v["omits"])),
        "uncited": lambda arm, s: most(arm, s, lambda v: any(u["kind"] == "uncited" for u in v["unsupported"])),
    }
    count = {q: {a: sum(f(a, s) for s in common) for a in arms} for q, f in flag.items()}
    prose = lambda t: "\n".join(re.sub(r"^Reporting varies \([^)]*\):", "", l) for l in t.split("\n") if not l.startswith("Cites:"))
    print(f"\n{'arm':22}{'unsupported':>12}{'omits':>8}{'uncited':>9}{'words':>7}{'ids in text':>13}")
    for a in arms:
        mine = [prose(texts[a, s]) for s in common]
        print(f"{a:22}{count['unsupported'][a]:>12}{count['omits'][a]:>8}{count['uncited'][a]:>9}{sum(len(t.split()) for t in mine) / len(mine):>7.0f}{sum(bool(re.search(r'\bA\d+\b', t)) for t in mine):>13}")

    def net(x, y):
        won = [set(complete[k]) for s in common if (k := (tuple(sorted((x, y))), s)) in complete]
        win, loss = sum(w == {x} for w in won), sum(w == {y} for w in won)
        print(f"{x} against {y}: {win} won, {loss} lost, {len(won) - win - loss} same or order-dependent, of {len(won)}")
        return win - loss, win + loss

    print()
    if not {A, B} <= set(arms):
        sys.exit("no floor: both 5.5 arms are needed")
    gap, decided = net(A, B)
    floor = max(abs(gap), math.sqrt(decided))
    print(f"floor: a net of {floor:.1f} stories is chance\n")
    u, o = count["unsupported"], count["omits"]
    passed = {}
    for x in (a for a in NEW if a in arms):
        score = (net(x, A)[0] + net(x, B)[0]) / 2
        why = []
        if u[x] > max(u[A], u[B]):
            why.append(f"unsupported claims in {u[x]} stories, 5.5 in {u[A]} and {u[B]}")
        if o[x] > max(o[A], o[B]) + 2:
            why.append(f"key facts missing in {o[x]}, 5.5 in {o[A]} and {o[B]}")
        if score < -floor:
            why.append("loses more pairs than chance")
        passed[x] = not why
        print(f"  => {x}: net {score:+.1f}; {'FAIL: ' + '; '.join(why) if why else 'PASS, ' + ('better than 5.5' if score > floor else 'no worse than 5.5 on this test')}\n")
    lean, med = "write-56-medium-lean", "write-56-medium"
    if {lean, med} <= set(arms):
        score = net(lean, med)[0]
        why = [f"unsupported claims in {u[lean]} stories, today's prompt in {u[med]}"] * (u[lean] > u[med])
        why += [f"key facts missing in {o[lean]}, today's prompt in {o[med]}"] * (o[lean] > o[med] + 2)
        why += ["loses more pairs than chance"] * (score < -floor)
        print(f"  => the prompt alone, lean against today's: net {score:+.1f}; {'WORSE: ' + '; '.join(why) if why else 'better' if score > floor else 'no worse'}; the lean arm {'passes' if passed[lean] and not why else 'FAILS'} overall")
    if longer:
        print(f"\nthe longer version won {longer[True]} of {sum(longer.values())} decided readings")
    listed = sorted(
        ({"id": ident(a, s), "run": s[0], "story": s[1], "text": texts[a, s], "claims": [u for v in readings[a, s] for u in serious(v)]} for a in arms for s in common if most(a, s, lambda v: bool(serious(v)))),
        key=lambda r: r["id"],
    )
    (HERE / "claims.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in listed), encoding="utf-8")
    print(f"claims.jsonl: {len(listed)} flagged texts to read against the articles, arms not named")


args = sys.argv[2:]
refuted = set()
if "--refuted" in args:
    i = args.index("--refuted")
    refuted = set(pathlib.Path(args[i + 1]).read_text().split())
    del args[i : i + 2]
{"calibrate": calibrate, "judge": lambda rows: judge(rows, refuted)}[sys.argv[1]](load(args))
