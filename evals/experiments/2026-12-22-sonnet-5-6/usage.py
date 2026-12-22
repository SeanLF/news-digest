"""usage: usage.py results.json: completions, cost, tokens and time per arm"""
import collections, json, sys
g = collections.defaultdict(list)
for r in json.load(open(sys.argv[1]))["results"]["results"]:
    o = (r.get("response") or {}).get("output")
    try: o = json.loads(o) if isinstance(o, str) else o or {}
    except ValueError: o = {}
    u = ((r.get("response") or {}).get("metadata") or {}).get("usage") or {}
    g[r["provider"]["label"]].append((bool(r["success"]), o.get("skipped") or o.get("failure") or r.get("error"), u, r.get("latencyMs") or 0))
for k, v in g.items():
    n = len(v)
    t = lambda f: sum((x[2].get("tokens") or {}).get(f, 0) for x in v) / n
    print(f"{k:18} ok {sum(x[0] and not x[1] for x in v)}/{n} cost ${sum(x[2].get('costUsd', 0) for x in v) / n:.3f} {v[0][2].get('tokens') and sorted(v[0][2]['tokens'])} time {sum(x[3] for x in v) / n / 1000:.0f}s models {sorted({m for x in v for m in x[2].get('models', [])})} efforts {sorted({str(m) for x in v for m in x[2].get('efforts', [])})}")
    for x in v:
        if x[1]: print("    ", str(x[1])[:220])
