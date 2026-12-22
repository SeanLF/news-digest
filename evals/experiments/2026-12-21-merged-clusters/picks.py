"""usage: picks.py cases results.json NAME -> cases-pick-NAME.yaml | picks.py tally results.json labels.json"""
import collections, itertools, json, pathlib, re, sys

HERE = pathlib.Path(__file__).parent
load = lambda p: json.load(open(p))["results"]["results"]
A = {}
for line in open(HERE / "articles.jsonl"):
    r = json.loads(line)
    A[r["run"]] = r


def picks(path):
    out = collections.defaultdict(list)
    for r in load(path):
        o = (r.get("response") or {}).get("output")
        o = json.loads(o) if isinstance(o, str) else o or {}
        art = o.get("artifact")
        art = json.loads(art) if isinstance(art, str) else art
        if art:
            out[r["provider"]["label"], int(r["vars"]["run"])].append({p["cluster_index"]: set(p["article_ids"]) for t in ("must_know", "should_know") for p in art[t]})
    return out


got = picks(sys.argv[2])
if sys.argv[1] == "cases":
    seen = sorted({(run, c) for (_, run), reps in got.items() for rep in reps for c in rep})
    cases = []
    for run, c in seen:
        r = A[run]
        cl = r["clusters"][c]
        ids = [a for a in cl["article_ids"] if a in r["titles"]]
        text = "\n".join(f"{a}: {r['titles'][a]} -- {r['summaries'][a][:300]}" for a in ids)
        cases.append({"vars": {"run": run, "cluster": c, "ids": " ".join(ids), "event": cl["story"], "articles": re.sub(r"[{}]|https?://\S+", "", text)}})
    json.dump(cases, open(HERE / f"cases-pick-{sys.argv[3]}.yaml", "w"), ensure_ascii=False)
    print(len(cases), "clusters")
    sys.exit()

votes = collections.defaultdict(list)
for r in load(sys.argv[3]):
    o = (r.get("response") or {}).get("output")
    o = json.loads(o) if isinstance(o, str) else o
    votes[int(r["vars"]["run"]), int(r["vars"]["cluster"])].append({a["id"]: a["label"] for a in o["articles"]})
label = lambda run, c, a: (lambda v: v[0] if len(v) == 2 and v[0] == v[1] else "arguable")([x.get(a) for x in votes[run, c]])
n = max(len(v) for v in got.values())
for arm in ("control", "variant"):
    for rep in range(n):
        t = collections.Counter()
        for (a, run), reps in got.items():
            if a != arm or rep >= len(reps):
                continue
            t["issues"] += 1
            for c, kept in reps[rep].items():
                t["stories"] += 1
                stray = 0
                for x in A[run]["clusters"][c]["article_ids"]:
                    l = label(run, c, x)
                    t[l, x in kept] += 1
                    stray += l == "different" and x in kept
                t["mixed"] += stray > 0
        d, s, g = (t[k, True] for k in ("different", "same", "arguable"))
        print(f"{arm} rep{rep + 1}: issues {t['issues']} stories {t['stories']} | different passed on {d} of {d + t['different', False]} | same left out {t['same', False]} of {s + t['same', False]} ({t['same', False] / (s + t['same', False]):.1%}) | arguable left out {t['arguable', False]} of {g + t['arguable', False]} | stories with a different article {t['mixed']} ({t['mixed'] / t['stories']:.0%})")
jac = lambda x, y: len(x & y) / len(x | y)
runs = {r for _, r in got}
mean = lambda v: sum(v) / len(v)
for name, a, b in (("control vs control", "control", "control"), ("variant vs variant", "variant", "variant"), ("control vs variant", "control", "variant")):
    print(name, f"picked-cluster overlap {mean([jac(set(x), set(y)) for r in runs for x, y in (itertools.combinations(got[a, r], 2) if a == b else itertools.product(got[a, r], got[b, r]))]):.1%}")
