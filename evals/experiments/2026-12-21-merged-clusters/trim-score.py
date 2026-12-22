"""usage: trim-score.py haiku.json opus.json [n]: what dropping Haiku's "different" does, by Opus's agreed label"""
import collections, json, pathlib, random, sys

A = {r["run"]: r for r in map(json.loads, open(pathlib.Path(__file__).parent / "articles.jsonl"))}
def read(p):
    out = collections.defaultdict(list)
    for r in json.load(open(p))["results"]["results"]:
        o = r["response"]["output"]
        o = json.loads(o) if isinstance(o, str) else o
        out[int(r["vars"]["run"]), int(r["vars"]["cluster"])].append({a["id"]: a["label"] for a in o["articles"]})
    return out
haiku, opus = read(sys.argv[1]), read(sys.argv[2])
t, drops, emptied, small = collections.Counter(), [], 0, 0
for (run, c), votes in opus.items():
    ids = [a for a in A[run]["clusters"][c]["article_ids"] if a in A[run]["titles"]]
    h = haiku[run, c][0]
    left = [a for a in ids if h.get(a) != "different"]
    emptied += not left
    small += len(ids) >= 2 > len(left)
    for a in ids:
        l = votes[0].get(a) if votes[0].get(a) == votes[1].get(a) else "split"
        d = h.get(a) == "different"
        t[l, d] += 1
        if d:
            drops.append((l, run, A[run]["clusters"][c]["story"][:70], A[run]["titles"][a][:110]))
for l in ("different", "arguable", "split", "same"):
    print(f"{l}: dropped {t[l, True]} of {t[l, True] + t[l, False]} ({t[l, True] / max(1, t[l, True] + t[l, False]):.1%})")
print("stories", len(opus), "emptied", emptied, "cut to one article", small)
random.seed(5)
for l in ("same", "arguable", "split"):
    for d in random.sample([d for d in drops if d[0] == l], min(int(sys.argv[3]) if len(sys.argv) > 3 else 6, sum(d[0] == l for d in drops))):
        print(*d, sep=" | ")
