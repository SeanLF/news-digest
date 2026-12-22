"""usage: cases.py clusters.jsonl sums.jsonl -> articles.jsonl, control-cases.yaml, cases-{0,1,2}.yaml"""
import collections, json, math, pathlib, random, re, sys

HERE = pathlib.Path(__file__).parent
rng = random.Random(1221)
rows = lambda p: (json.loads(l.strip().strip("\x01")) for l in open(p))
sums = {(r["run"], r["url"]): r["summary"] or "" for r in rows(sys.argv[2])}
words = lambda t: re.findall(r"\w{3,}", t.lower())


def articles(r):
    if r["index"]:
        return {k: {"title": v["original_title"], "url": v["url"]} for k, v in r["index"].items()}
    return {x["id"]: {"title": x["n"]["headlines"][0]["value"], "url": x["n"]["uri"]} for x in r["corpus"] or []}


def case(kind, run, cluster, ids, arts, extra=()):
    order = [*ids, *extra]
    rng.shuffle(order)
    text = "\n".join(f"{a}: {arts[a]['title']} -- {arts[a]['summary'][:300]}" for a in order)
    return {"description": f"{kind} {run}/{cluster}", "vars": {"kind": kind, "run": run, "cluster": cluster, "planted": " ".join(extra), "ids": " ".join(order), "articles": re.sub(r"[{}]", "", re.sub(r"https?://\S+", "", text))}}


real, pools = [], []
with open(HERE / "articles.jsonl", "w") as out:
    for r in rows(sys.argv[1]):
        arts = articles(r)
        for a in arts.values():
            a["summary"] = " ".join(sums.get((r["run"], a["url"]), "").split())
        clusters = r["clusters"]["clusters"]
        picked = {}
        for t in ("must_know", "should_know"):
            for e in r["selected"].get(t, []):
                i, ids = e.get("cluster_index"), [a for a in e.get("article_ids", []) if a in arts]
                if i is not None and i < len(clusters) and 3 <= len(ids) <= 40:
                    picked[i] = ids
        out.write(json.dumps({"run": r["run"], "ids": [a for c in clusters for a in c["article_ids"]], "titles": {k: v["title"] for k, v in arts.items()}, "summaries": {k: v["summary"] for k, v in arts.items()}, "tags": r["tags"], "clusters": clusters, "selected": picked}, ensure_ascii=False) + "\n")
        real += [case("real", r["run"], i, ids, arts) for i, ids in picked.items()]
        pools.append((r, arts, clusters, picked))
control = []
rng.shuffle(pools)
for r, arts, clusters, picked in pools:
    bags = [collections.Counter(words(" ".join(f"{arts[a]['title']} {arts[a]['summary']}" for a in c["article_ids"] if a in arts))) for c in clusters]
    df = collections.Counter(w for b in bags for w in b)
    def sim(a, b):
        f = lambda w: math.log(len(bags) / df[w])
        n = lambda x: math.sqrt(sum((x[w] * f(w)) ** 2 for w in x)) or 1
        return sum(a[w] * b[w] * f(w) ** 2 for w in a if w in b) / n(a) / n(b)
    same = [(i, e, m) for i, ids in picked.items() for e, k in collections.Counter(r["tags"].get(a, {}).get("primary_event") for a in ids).items() if e and k >= 5 for m in [[a for a in ids if r["tags"].get(a, {}).get("primary_event") == e]]]
    if len(control) < 40 and same:
        i, _, members = max(same, key=lambda x: len(x[2]))
        others = [j for j, c in enumerate(clusters) if j != i and len([a for a in c["article_ids"] if a in arts]) >= 3]
        j = max(others, key=lambda j: sim(bags[i], bags[j]))
        control += [case("clean", r["run"], i, members, arts), case("planted", r["run"], i, members, arts, [a for a in clusters[j]["article_ids"] if a in arts][:3])]
json.dump(control, open(HERE / "control-cases.yaml", "w"), ensure_ascii=False)
for s in range(3):
    json.dump([c for n, c in enumerate(real) if n % 3 == s], open(HERE / f"cases-{s}.yaml", "w"), ensure_ascii=False)
print(len(real), "clusters", len(control), "control")
