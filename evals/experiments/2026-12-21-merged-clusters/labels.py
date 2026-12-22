"""usage: labels.py results.json... -> labels.jsonl: per cluster, core and intruders both reps agree on"""
import collections, json, pathlib, sys

HERE = pathlib.Path(__file__).parent
reps = collections.defaultdict(list)
ids = {}
bad = 0
for p in sys.argv[1:]:
    for r in json.load(open(p))["results"]["results"]:
        v = r["vars"]
        out = (r.get("response") or {}).get("output")
        key = (int(v["run"]), int(v["cluster"]))
        ids[key] = v["ids"].split()
        groups = (json.loads(out) if isinstance(out, str) else out or {}).get("groups", [])
        flat = [a for g in groups for a in g["article_ids"]]
        if sorted(flat) != sorted(ids[key]):
            bad += 1
            continue
        reps[key].append(groups)
pairs = split = n = mixed = 0
with open(HERE / "labels.jsonl", "w") as f:
    for key, gs in sorted(reps.items()):
        if len(gs) < 2:
            continue
        where = [{a: i for i, g in enumerate(x) for a in g["article_ids"]} for x in gs]
        for i, a in enumerate(ids[key]):
            for b in ids[key][i + 1:]:
                pairs += 1
                split += (where[0][a] == where[0][b]) != (where[1][a] == where[1][b])
        big = [set(max(x, key=lambda g: len(g["article_ids"]))["article_ids"]) for x in gs]
        core = big[0] & big[1]
        if len(core) < 2:
            continue
        intruders = [a for a in ids[key] if a not in big[0] | big[1]]
        n += 1
        mixed += bool(intruders)
        names = {a: next(g["event"] for g in gs[0] if a in g["article_ids"]) for a in ids[key]}
        f.write(json.dumps({"run": key[0], "cluster": key[1], "core": sorted(core), "intruders": intruders, "events": names}, ensure_ascii=False) + "\n")
print(f"replies unusable {bad}; clusters labelled {n}; with an intruder {mixed} ({mixed/n:.0%}); pairs the reps disagree on {split/pairs:.1%}")
