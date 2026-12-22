"""usage: tally.py calibrate RESULTS | final AUDIT CONFIRM  -> applies rule.md"""
import collections, json, os, pathlib, sys

HERE = pathlib.Path(__file__).parent


def rows(path):
    for r in json.load(open(path))["results"]["results"]:
        o = (r.get("response") or {}).get("output")
        yield r["vars"], json.loads(o) if isinstance(o, str) else o


def words(s):
    return {w.strip('.,;:"').lower() for w in s.split()}


if sys.argv[1] == "calibrate":
    found = n = extra = 0
    for v, o in rows(sys.argv[2]):
        n += 1
        new = words(v["planted"]) - words(v["original"])
        hits = [f for f in (o or {}).get("faults", []) if new & words(f["quote"] + " " + f["objection"])]
        found += bool(hits)
        extra += len((o or {}).get("faults", [])) - len(hits)
        if not hits:
            print("  missed:", v["case"], v["kind"], "|", v["original"][:80], "->", v["planted"][:80])
    print(f"planted faults found {found} of {n}; other faults listed {extra}; {'auditor used' if found >= 25 else 'STOP: auditor not used'}")
    sys.exit()

key = [json.loads(l) for l in open(HERE / f"{os.environ.get('CHAIN_SET', 'first')}-audit-key.jsonl")]
audited = {v["case"] for v, o in rows(sys.argv[2]) if o and "faults" in o}
votes, unit = collections.defaultdict(list), {}
for v, o in rows(sys.argv[3]):
    unit[v["case"]] = (v["unit"], v["size"])
    if o:
        votes[v["case"]].append(o["verdict"] == "right")
short = [c for c in unit if len(votes[c]) < 3]
missing = {k["case"] for k in key if k["type"] == "story"} - audited
fault = {}
for c, (u, size) in unit.items():
    if sum(votes[c]) >= 2:
        fault[u] = "fact" if size == "fact" or fault.get(u) == "fact" else "wording"
by_case = collections.defaultdict(list)
for u, size in fault.items():
    by_case[u.split(" ", 1)[0]].append(size)
print(f"faults listed {len(unit)}, confirmed fields {len(fault)}; short of 3 answers {len(short)}; stories not audited {len(missing)}")
arms = ["55-a", "55-b", "55-c56", "56-c55", "56-c56", "prod-a", "prod-b"]
T = {}
for a in arms:
    A = [k for k in key if k["type"] == "arm" and k["arm"] == a]
    U = [k for k in A if k["used"]]
    S = [k for k in key if k["type"] == "story" and k["arm"] == a]
    errs = [x for s in S for x in by_case[s["case"]]]
    T[a] = dict(issues=len(U), stories=len(S), errors=len(errs), fact=errs.count("fact"), dropped=sum(len(k["dropped"]) for k in U),
                repaired=sum(k["report"]["repaired"] for k in U), blanked=sum(k["report"]["blanked"] for k in U),
                angles=sum(k["report"]["angles_dropped"] for k in U), words=round(sum(s["words"] for s in S) / max(len(S), 1)),
                failed=sum(bool(k["failure"]) for k in A), cost=round(sum(k["write"]["costUsd"] + k["usage"]["costUsd"] for k in U) / max(len(U), 1), 2),
                check_s=round(sum(k["usage"]["ms"] for k in U) / max(len(U), 1) / 1000), models="/".join(m[-3:] for m in sorted({m for k in U for m in k["write"]["models"] + k["usage"]["models"]})))
print(f"{'arm':8}" + "".join(f"{c:>9}" for c in T["55-a"]))
for a in arms:
    print(f"{a:8}" + "".join(f"{str(x):>9}" for x in T[a].values()))
if any(T[a]["failed"] and a.startswith("55-") and a != "55-c56" for a in arms):
    print("a 5.5 arm has a failed run: rerun it (rule.md)")
if short or missing:
    sys.exit("no decision: answers are missing")
A, B = T["55-a"], T["55-b"]
ea, da = max(5, abs(A["errors"] - B["errors"])), max(2, abs(A["dropped"] - B["dropped"]))
lo, hi, dmax = min(A["errors"], B["errors"]), max(A["errors"], B["errors"]), max(A["dropped"], B["dropped"]) + da
print(f"error allowance {ea}, drop limit {dmax}")
for a in arms[2:5]:
    t = T[a]
    v = "FAIL" if t["errors"] > hi + ea or t["dropped"] > dmax or t["failed"] else "PASS" if t["errors"] < lo - ea else "NO GAIN"
    print(f"{a}: errors {t['errors']} against {A['errors']} and {B['errors']}, dropped {t['dropped']} against {A['dropped']} and {B['dropped']}: {v}")
P, Q = T["prod-a"], T["prod-b"]
allow = {k: max(least, abs(A[k] - B[k]), abs(P[k] - Q[k])) for k, least in (("errors", 5), ("dropped", 2))}
d = {k: A[k] + B[k] - P[k] - Q[k] for k in allow}
worse = any(d[k] > 2 * allow[k] for k in allow) or A["failed"] + B["failed"] > P["failed"] + Q["failed"]
print(f"main against production, both arms summed: errors {d['errors']:+d}, dropped {d['dropped']:+d}, allowance {allow}: "
      + ("main is WORSE" if worse else "BETTER" if d["errors"] < -2 * allow["errors"] else "NO WORSE"))
