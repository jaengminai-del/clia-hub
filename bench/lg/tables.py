"""tables.py <analysis.json> [<analysis2.json> ...] — analyze.cjs 결과를 PR 본문용 표(마크다운)로"""
import json
import sys

NAMES = {"A": "A current (Node fetch / https.get)", "B": "B Node + full Chrome headers + Chrome cookies",
         "C": "C curl_cffi chrome", "D": "D curl_cffi + Chrome cookies + session pool",
         "E": "E in-browser fetch (Patchright Chrome)", "F": "F Firecrawl"}


def sec(ms):
    return "–" if ms is None else f"{ms / 1000:.2f}s"


for path in sys.argv[1:]:
    d = json.load(open(path))
    for kind in ("page", "image"):
        rows = [r for r in d["table"] if r["kind"] == kind]
        if not rows:
            continue
        print(f"\n#### {'① page check' if kind == 'page' else '② image fetch'} — {path}\n")
        print("| round | method | n | decided | wrong | blocked (403/429/challenge) | unsure | p50 | p90 | total | CPU s | peak mem |")
        print("|---|---|---|---|---|---|---|---|---|---|---|---|")
        for r in rows:
            st = r.get("stat") or {}
            print(f"| {r['round']} | {NAMES.get(r['m'], r['m'])} | {r['n']} | {r['decided']} | {r['wrong']} | {r['blocked']} ({r['blockedPct']}%) | {r['unsure']} | "
                  f"{sec(r['p50'])} | {sec(r['p90'])} | {r.get('wall_s') or '–'}s | {r.get('cg_cpu_s', r.get('cpu_s', '–'))} | {r.get('cg_mem_peak_mb', r.get('maxrss_mb', '–'))} MB |")
        for r in rows:
            if r["wrong"]:
                print(f"\n{r['round']} {r['m']} wrong examples: " + "; ".join(f"{x['url']} got {x['got']} vs {x['truth']} (status {x['status']})" for x in r["wrongEx"]))
    for s in d.get("shots") or []:
        print(f"\n#### ③ capture — {s['round']} {s['m']} ({(s['rows'][0] if s['rows'] else {}).get('browser')})\n")
        print("| page | status | blocked | final same | height | boxes | time |")
        print("|---|---|---|---|---|---|---|")
        for x in s["rows"]:
            print(f"| {x['url'].split('/sg/')[-1]} | {x['status']} | {x['blocked']} | {x['final'] == x['url'] if x.get('final') else '–'} | {x.get('h')} | {x.get('nbox')} | {sec(x.get('ms'))} |")
    print("\ntruth:", d.get("truthDist"), "splits:", len(d.get("splits", {}).get("page") or []), "page,", d.get("splits", {}).get("image"), "image")
