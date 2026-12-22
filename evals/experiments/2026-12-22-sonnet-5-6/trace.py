"""usage: trace.py data/select-trace: per call, each file opened and how much of it came back"""
import collections, json, pathlib, sys
for p in sorted(pathlib.Path(sys.argv[1]).rglob("*.jsonl")):
    calls, model, order, usage = {}, None, [], {}
    for line in open(p):
        m = json.loads(line)
        msg = m.get("message") or {}
        c = msg.get("content")
        if m.get("type") == "assistant":
            model = msg.get("model", model)
            usage[msg.get("id")] = msg.get("usage") or {}
        for b in c if isinstance(c, list) else []:
            if b.get("type") == "tool_use" and b["id"] not in calls:
                calls[b["id"]] = (b["name"], b["input"]); order.append(b["id"])
            elif b.get("type") == "tool_result" and b["tool_use_id"] in calls:
                t = b["content"] if isinstance(b["content"], str) else "".join(x.get("text", "") for x in b["content"])
                calls[b["tool_use_id"]] += (len(t), bool(b.get("is_error")), t[:110].replace("\n", " "))
    if not model: continue
    print(f"\n{model} | {p.parent.name[-32:]} | requests {len(usage)}")
    for u in usage.values():
        print("   request: new", u.get("cache_creation_input_tokens"), "cached", u.get("cache_read_input_tokens"), "out", u.get("output_tokens"))
    for i in order:
        n, a, *r = calls[i]
        if n == "StructuredOutput": continue
        arg = pathlib.Path(a.get("file_path") or a.get("path") or "").name
        print(f"   {n:5} {arg:24} {({k: v for k, v in a.items() if k not in ('file_path', 'path')} or '')} -> {r[0] if r else '?'} chars{' ERROR ' + r[2] if r and r[1] else ''}")
