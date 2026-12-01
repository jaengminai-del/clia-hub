"""bench_lg.py — lg.com 요청 방법 비교 (C · D · E · F, 브라우저 ③)
  python bench_lg.py <method> <kind> <in.txt> <out.jsonl> [conc]
    method: C (curl_cffi chrome, 쿠키 없음) | D (curl_cffi + 실제 Chrome Akamai 쿠키 + 세션 풀 = lg_worker 그대로)
            E (Patchright persistent Chrome 페이지 안 fetch) | F (Firecrawl)
            shotPW (Playwright 기본 chromium) | shotPR (Patchright channel=chrome) — kind=shot
    kind:   page (</head> 까지) | image | shot
한 줄 결과: {m, kind, url, status, final, ms, blocked, err, ctype, robots, head_z (zlib+b64) | sha, size, sniff}
"""
import asyncio, base64, hashlib, json, os, random, sys, time, zlib
from pathlib import Path

REPO = Path(os.environ.get("REPO", "/app"))
sys.path.insert(0, str(REPO / "crawler-py"))
M, KIND, INP, OUT = sys.argv[1:5]
CONC = int(sys.argv[5]) if len(sys.argv) > 5 else 6
urls = [u.strip() for u in open(INP) if u.strip()]
out = open(OUT, "w")
T0 = time.time()


def sniff(b: bytes):
    if len(b) < 12: return None
    if b[:2] == b"\xff\xd8": return "jpeg"
    if b[:8] == b"\x89PNG\r\n\x1a\n": return "png"
    if b[:4] == b"GIF8": return "gif"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP": return "webp"
    if b[4:8] == b"ftyp": return "avif"
    if b"<svg" in b[:512]: return "svg"
    return None


def is_blocked(status, text=""):
    t = (text or "")[:6000]
    return status in (403, 429) or (status == 200 and ("<title>Access Denied</title>" in t or "Pardon Our Interruption" in t or "sec-if-cpt" in t))


def emit(url, r):
    r = {"m": M, "kind": KIND, "url": url, "t": round(time.time() - T0, 2), **r}
    if KIND == "page" and "head" in r:
        h = r.pop("head") or ""
        r["blocked"] = r.get("blocked") or is_blocked(r.get("status", 0), h)
        end = h.lower().find("</head>")
        r["head_z"] = base64.b64encode(zlib.compress((h[:end + 7] if end >= 0 else h).encode("utf-8", "replace"))).decode()
        r["has_head_end"] = end >= 0
    if KIND == "image" and "body" in r:
        b = r.pop("body") or b""
        r.update(sha=hashlib.sha256(b).hexdigest() if b else None, size=len(b), sniff=sniff(b))
        try:
            from PIL import Image
            import io
            im = Image.open(io.BytesIO(b)); r["dims"] = f"{im.size[0]}x{im.size[1]}"
        except Exception:
            pass
        r["blocked"] = r.get("blocked") or r.get("status") in (403, 429)
    out.write(json.dumps(r) + "\n"); out.flush()


async def run_all(fn, conc):
    sem = asyncio.Semaphore(conc)
    async def one(u):
        async with sem:
            t = time.time()
            try:
                r = await fn(u)
            except Exception as e:  # noqa: BLE001
                r = {"status": 0, "err": str(e)[:200]}
            r.setdefault("ms", int((time.time() - t) * 1000))
            emit(u, r)
    await asyncio.gather(*(one(u) for u in urls))


# ── C · D: lg_worker 의 Pool 그대로 (C 는 쿠키 없이, D 는 기본 — 실제 Chrome 쿠키 + 세션 풀 + 막히면 세션 교체 · 쿠키 새로) ──
async def via_pool():
    os.environ["LG_FETCH_CONC"] = str(CONC)
    os.environ.setdefault("LG_SESSION_FILE", f"/tmp/lg-sessions-{M}.json")
    if M == "C":
        os.environ["LG_COOKIES"] = "none"; os.environ["LG_ATTEMPTS"] = "1"
    import importlib; W = importlib.import_module("lg_worker")
    pool = W.Pool()
    async def fn(u):
        r = await pool.get(u, "html" if KIND == "page" else "image", KIND == "page")
        o = {"status": r.get("status", 0), "final": r.get("url"), "ctype": r.get("ctype"), "ms": r.get("ms"), "err": r.get("error"), "blocked": bool(r.get("blocked")), "session": r.get("session")}
        if KIND == "page": o["head"] = r.get("text") or ""
        else: o["body"] = base64.b64decode(r["b64"]) if r.get("b64") else b""
        return o
    await run_all(fn, CONC * 2)   # 실제 동시는 Pool 의 세마포어(CONC)가 정한다
    print(json.dumps({"m": M, "pool": pool.stats, "sessions": len(pool.sessions)}), file=sys.stderr)


# ── E: Patchright Chrome 페이지 안 fetch (진짜 Chrome 네트워크 스택 · 쿠키) ──
JS_PAGE = """async (u) => { const r = await fetch(u, {credentials:'include', redirect:'follow'}); let t='';
  const rd = r.body.getReader(), d = new TextDecoder(); let n=0;
  try { while (n < 393216) { const {value, done} = await rd.read(); if (done) break; n += value.length; t += d.decode(value, {stream:true}); if (/<\\/head\\s*>/i.test(t)) break; } } finally { rd.cancel().catch(()=>{}); }
  return {status: r.status, final: r.url, ctype: r.headers.get('content-type')||'', robots: r.headers.get('x-robots-tag')||'', head: t}; }"""
JS_IMG = """async (u) => { const r = await fetch(u, {credentials:'include', redirect:'follow'}); const b = new Uint8Array(await r.arrayBuffer());
  let s=''; for (let i=0;i<b.length;i+=32768) s += String.fromCharCode.apply(null, b.subarray(i,i+32768));
  return {status: r.status, final: r.url, ctype: r.headers.get('content-type')||'', b64: btoa(s)}; }"""


PX = {"proxy": {"server": os.environ["LG_FETCH_PROXY"]}, "ignore_https_errors": True} if os.environ.get("LG_FETCH_PROXY") else {}   # 로컬 시험용 (Railway 에선 비움)


async def via_browser_fetch():
    from patchright.async_api import async_playwright
    async with async_playwright() as p:
        ctx = None
        for kw in ({"channel": "chrome"}, {}):
            try:
                ctx = await p.chromium.launch_persistent_context(f"/tmp/lgprof-{M}", headless=True, no_viewport=True, **PX, **kw); break
            except Exception as e:  # noqa: BLE001
                print("launch", kw, e, file=sys.stderr)
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page()
        t = time.time()
        await pg.goto("https://www.lg.com/sg/", wait_until="domcontentloaded", timeout=60000)
        await pg.wait_for_timeout(3500)
        print(json.dumps({"m": M, "warm_s": round(time.time() - t, 1), "title": await pg.title()}), file=sys.stderr)
        async def fn(u):
            r = await pg.evaluate(JS_PAGE if KIND == "page" else JS_IMG, u)
            if KIND == "image":
                r["body"] = base64.b64decode(r.pop("b64") or "")
            return r
        await run_all(fn, CONC)
        await ctx.close()


# ── E2: E 와 같지만 브라우저 차림을 캡처(fullshot)와 같게 — Windows Chrome UA · Client Hints · 스텔스 스크립트 · 첫 문서에 Chrome 머리 ──
#   (E 는 Patchright 기본 headless UA('HeadlessChrome')로 열어 첫 화면부터 Access Denied — 같은 Chrome 이라도 차림이 다르면 결과가 다르다)
async def via_browser_fetch2():
    import fullshot as F, fullshot_worker as FW
    from patchright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", headless=True, args=F.BROWSER_ARGS, **({"proxy": PX["proxy"]} if PX else {}))
        ctx = await b.new_context(viewport={"width": 1920, "height": 1080}, user_agent=F.UA, locale="en-US", extra_http_headers=FW._ctx_headers(),
                                  **({"ignore_https_errors": True} if PX else {}))
        await ctx.add_init_script(f"({F.STEALTH})()")
        pg = await ctx.new_page()

        async def route(r):
            if r.request.resource_type in ("image", "media", "font"):
                return await r.abort()
            if r.request.resource_type == "document" and r.request.frame == pg.main_frame:
                return await r.continue_(headers={**r.request.headers, **F.HEADERS})
            return await r.continue_()
        await pg.route("**/*", route)
        t = time.time()
        await pg.goto("https://www.lg.com/sg/", wait_until="domcontentloaded", timeout=60000)
        await pg.wait_for_timeout(3500)
        print(json.dumps({"m": M, "warm_s": round(time.time() - t, 1), "title": await pg.title(), "browser": b.version}), file=sys.stderr)
        await pg.unroute("**/*")

        async def fn(u):
            r = await pg.evaluate(JS_PAGE if KIND == "page" else JS_IMG, u)
            if KIND == "image":
                r["body"] = base64.b64decode(r.pop("b64") or "")
            return r
        await run_all(fn, CONC)
        await b.close()


# ── F: Firecrawl ──
async def via_firecrawl():
    import requests
    key = os.environ["FIRECRAWL_API_KEY"]
    def call(u):
        fmt = "rawHtml" if KIND == "page" else "rawBase64"
        r = requests.post("https://api.firecrawl.dev/v2/scrape", json={"url": u, "formats": [fmt], "onlyMainContent": False, "proxy": "auto", "timeout": 90000},
                          headers={"Authorization": f"Bearer {key}"}, timeout=150)
        j = r.json() if r.content else {}
        d = j.get("data") or {}; md = d.get("metadata") or {}
        o = {"status": int(md.get("statusCode") or 0), "final": md.get("url") or md.get("sourceURL") or u, "ctype": md.get("contentType"), "credits": md.get("creditsUsed"), "fc_http": r.status_code}
        if r.status_code != 200: o["err"] = (j.get("error") or str(r.status_code))[:200]
        if KIND == "page": o["head"] = d.get("rawHtml") or ""
        else:
            b = str(d.get("rawBase64") or ""); b = b.split(",", 1)[1] if b.startswith("data:") else b
            o["body"] = base64.b64decode(b) if b else b""
        return o
    await run_all(lambda u: asyncio.to_thread(call, u), CONC)


# ── ③ 브라우저: fullshot_worker.capture_direct 그대로, 브라우저만 바꿔서 ──
async def shots():
    import fullshot as F, fullshot_worker as FW
    lib = "patchright" if M == "shotPR" else "playwright"
    mod = __import__(f"{lib}.async_api", fromlist=["async_playwright"])
    async with mod.async_playwright() as p:
        if M == "shotPR":
            b = await p.chromium.launch(channel="chrome", headless=True, args=F.BROWSER_ARGS)
        else:
            b = await p.chromium.launch(headless=True, args=F.BROWSER_ARGS)
        ver = b.version
        async def fn(u):
            o = Path(f"/tmp/shots/{M}/{hashlib.md5(u.encode()).hexdigest()[:10]}.jpg")
            try:
                r = await FW.capture_direct(b, u, o)
            except F.Blocked as e:
                return {"status": 403, "blocked": True, "err": str(e)[:200]}
            except F.Gone as e:
                return {"status": 404, "gone": True, "err": str(e)[:200]}
            img = o.read_bytes()
            boxes = json.loads(Path(str(o) + ".boxes.json").read_text()) if Path(str(o) + ".boxes.json").exists() else {}
            return {"status": 200, "final": r.get("final"), "w": r["width"], "h": r["height"], "bytes": r["bytes"], "ms": int(r["seconds"] * 1000),
                    "nbox": len(boxes.get("items") or []), "doc_h": boxes.get("doc_h"), "file": str(o), "browser": f"{lib} {ver}"}
        await run_all(fn, CONC)
        await b.close()


rss0 = None
try:
    import resource
except Exception:  # noqa: BLE001
    resource = None
fn = {"C": via_pool, "D": via_pool, "E": via_browser_fetch, "E2": via_browser_fetch2, "F": via_firecrawl, "shotPW": shots, "shotPR": shots}[M]
t = time.time()
asyncio.run(fn())
ru = resource.getrusage(resource.RUSAGE_SELF) if resource else None
ruc = resource.getrusage(resource.RUSAGE_CHILDREN) if resource else None
print(json.dumps({"m": M, "kind": KIND, "n": len(urls), "wall_s": round(time.time() - t, 1),
                  "cpu_s": round(ru.ru_utime + ru.ru_stime + ruc.ru_utime + ruc.ru_stime, 1) if ru else None,
                  "maxrss_mb": round(max(ru.ru_maxrss, ruc.ru_maxrss) / 1024, 1) if ru else None}), file=sys.stderr)
