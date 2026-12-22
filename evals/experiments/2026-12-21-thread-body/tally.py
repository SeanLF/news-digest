"""Tally the judge's answers. usage: python3 tally.py results.json > verdicts.jsonl (the table goes to stderr)"""
import collections, json, sys

got = collections.defaultdict(list)
meta = {}
for r in json.load(open(sys.argv[1]))["results"]["results"]:
    out = (r.get("response") or {}).get("output")
    if out is None:
        continue
    k = (r["vars"]["kind"], r["vars"]["pair"])
    got[k].append(json.loads(out) if isinstance(out, str) else out)
    meta[k] = r["vars"]
ask = {"off_story": lambda v: bool(v["off_story"]), "covers_headline": lambda v: v["covers_headline"], "new": lambda v: v["new"]}
for kind in ("thread_text", "summary"):
    rows = [v for k, v in got.items() if k[0] == kind]
    print(kind, len(rows), "paragraphs", {q: f"{sum(all(map(f, v)) for v in rows)} both reps, {sum(any(map(f, v)) for v in rows)} either" for q, f in ask.items()}, file=sys.stderr)
for k in sorted(got):
    m = meta[k]
    print(json.dumps({"kind": k[0], "pair": k[1], "run": m["run"], "headline": m["headline"], "paragraph": m["paragraph"], "reps": got[k]}, ensure_ascii=False))
