"""Build cases.yaml and control-cases.yaml. usage: bin/psql -q < cases.sql > runs.jsonl; python3 cases.py runs.jsonl"""
import collections, json, random, re, sys

rng = random.Random(1221)
stories, last = [], {}
for line in open(sys.argv[1]):
    r = json.loads(line.strip().strip("\x01"))
    every = [s for t in ("must_know", "should_know") for s in r["sel"][t]]
    n = collections.Counter(s.get("cluster_id") for s in every)
    for s in every:
        c = (r["ctx"] or {}).get(s.get("cluster_id"))
        if not c or n[s["cluster_id"]] > 1 or not (c.get("delta") or "").strip():
            continue
        tid, delta = c["thread_id"], c["delta"].strip()
        if tid in last:
            stories.append({"run": r["run"], "thread": tid, "headline": s["headline"], "previous": last[tid], "thread_text": delta, "summary": s["summary"]})
        last[tid] = delta


def opening(text):
    m = re.match(r".{40,}?[.!?][\"”’]?(?=\s+[A-Z\"“]|$)", text, re.S)
    return m.group(0) if m else text


names = lambda t: set(re.findall(r"\b[A-Z][a-zé]{3,}", t))
case = lambda kind, i, s, text, prev=None: {"description": f"{kind} {i}", "vars": {"kind": kind, "pair": i, "run": s["run"], "headline": s["headline"], "previous": prev or s["previous"], "paragraph": text}}
rng.shuffle(stories)
real, rest = stories[:80], stories[80:]
cases = [case(k, i, s, s[k]) for i, s in enumerate(real) for k in ("thread_text", "summary")]
control = []
for s in rest:
    mates = [o for o in stories if o["thread"] != s["thread"] and abs(o["run"] - s["run"]) > 20 and names(o["headline"]) & names(s["headline"])]
    i = len(control) // 3
    if not mates or i == 20:
        continue
    own = opening(s["summary"])
    control += [case("planted", i, s, f"{own} {opening(rng.choice(mates)['summary'])}"), case("clean", i, s, own), case("stale", i, s, s["previous"])]
for name, rows in (("cases", cases), ("control-cases", control)):
    json.dump(rows, open(f"{name}.yaml", "w"), ensure_ascii=False, indent=1)
    print(name, len(rows))
