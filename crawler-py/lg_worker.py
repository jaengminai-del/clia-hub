"""lg_worker.py — lg.com 요청 전담 일꾼 (2026-12-01, 장혁 결정: 'Chrome 처럼' 직접 접속, Firecrawl 은 마지막 폴백)

Node(lg-fetch.js)가 한 번 띄워 두고 줄 단위 JSON 으로 맡긴다 (slice-preview 의 Pillow 일꾼과 같은 방식).
  stdin  {"id", "url", "kind": "html"|"image", "head": bool, "low": bool, "held": bool}
         low: lg.com 자리를 낮은 우선순위로 (lg_rate.LOW) · held: 서버가 자리를 이미 받아 둠 — 첫 요청은 줄을 서지 않는다 (lg_rate.HELD)
  stdout {"id", "status", "url" (최종), "ctype", "text" | "b64", "session", "ms", "blocked": bool, "error"?}
         {"event": "cookies", "file": ...}  (브라우저로 쿠키를 새로 받아 저장했을 때 — Node 가 버킷에 올린다)

빌려 온 방식 (browser-use · agent-browser · Crawlee 조사, 장혁 요청):
  · HTTP 는 브라우저 없이 curl_cffi(impersonate=chrome) — TLS · HTTP2 지문까지 Chrome (Node fetch · Python requests 와 달리)
  · 세션 풀(Crawlee SessionPool): 쿠키 · 머리를 세션 단위로. 403/429 난 세션은 은퇴 → 새 세션. 세션마다 요청 간격 무작위, 전체 동시 수 제한
  · 쿠키: 실제 Chrome(Patchright → 없으면 Playwright, channel=chrome 우선)으로 lg.com 첫 화면을 한 번 열어 Akamai 챌린지를 통과한 쿠키와
    그 브라우저의 UA 를 받아 세션에 심는다. 막히면 브라우저로 다시 받는다. 쿠키는 파일(LG_SESSION_FILE)에 저장 → Node 가 버킷에도 (재배포 뒤 유지)
  · 원격 브라우저: LG_CDP_URL 이 있으면 띄우지 않고 그 Chrome 에 CDP 로 붙는다 (지금은 쓰지 않음 — 설정만)
환경 변수: LG_FETCH_CONC(종류별 동시 6) · LG_SESSIONS(세션 3) · LG_COOKIES_HTML(기본 none) · LG_COOKIES_IMAGE(기본 none, 2026-12-22) = browser | warm(첫 화면만 curl_cffi 로) | none · LG_COOKIES(둘 다)
           LG_IMPERSONATE(기본 chrome) · LG_SESSION_FILE · LG_CDP_URL
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import random
import re
import sys
import time
from pathlib import Path

CONC = max(1, min(32, int(os.environ.get("LG_FETCH_CONC") or 6)))
NSESS = max(1, min(12, int(os.environ.get("LG_SESSIONS") or 3)))
COOKIES = os.environ.get("LG_COOKIES") or "browser"
# 요청 종류별 기본 (2026-12-01 Railway 측정 1회차, bench/lg): 페이지 = 쿠키 없이(C) — 실제 Chrome 쿠키를 얹으면 오히려 6.5% 막힘 ·
#   이미지 = 브라우저 UA · Client Hints · 쿠키(D) — 막힘 0, 쿠키 없이는 10.8% 막힘. LG_COOKIES 를 주면 둘 다 그 값
#   이미지도 쿠키 없이 (2026-12-22): 위 10.8% 는 화이트리스트(IP 3개 · CLIA-Bot) 전 값이다. 지금은 UA 가 CLIA-Bot 이라 Chrome 이 받은 쿠키와
#   맞지도 않고, 쿠키 받기는 줄에 밀려 45초 시간 초과가 잦았다(12-14 ~ 12-18). 크롤의 그림 확인은 이미 쿠키 없이 가는데 막히지 않은
#   서버에서 403 이 없었다. 막힘이 늘면 LG_COOKIES_IMAGE=browser 로 되돌린다 (코드 변경 없이)
COOKIES_HTML = os.environ.get("LG_COOKIES_HTML") or os.environ.get("LG_COOKIES") or "none"
COOKIES_IMAGE = os.environ.get("LG_COOKIES_IMAGE") or os.environ.get("LG_COOKIES") or "none"
ATTEMPTS = max(1, min(5, int(os.environ.get("LG_ATTEMPTS") or 3)))   # 한 요청에 시도 수 (막히면 세션을 바꿔 다시)
IMPERSONATE = os.environ.get("LG_IMPERSONATE") or "chrome"
SESSION_FILE = Path(os.environ.get("LG_SESSION_FILE") or Path(__file__).resolve().parent.parent / "media-cache" / "lg-sessions.json")
COOKIE_TTL = 4 * 3600          # 저장한 브라우저 쿠키를 다시 쓰는 시간
GAP = (0.15, 0.6)              # 세션마다 요청 사이 무작위 간격 (초)
# 쿠키 받기가 이미지 받기를 붙잡지 않게 (2026-12-15) — 운영 TEST-173(12-14): 브라우저 쿠키 받기가 매번 45초 시간 초과로 끝나는 동안
#   이미지 요청이 그 45초를 통째로 기다렸다(40~50초 멈춤, 14:47:35 · 14:52:07 · 14:53:39 …). 이제:
#   COOKIE_WAIT  쿠키를 기다리는 최대 초 — 넘으면 쿠키 없이 먼저 받는다 (받기는 뒤에서 계속, 끝나면 새 세션부터 쓴다)
#   COOKIE_RETRY 쿠키 받기가 실패하면 이 초 동안은 다시 시도하지 않는다 (실패할 때마다 또 45초를 쓰지 않게)
COOKIE_WAIT = max(0.0, min(60.0, float(os.environ.get("LG_COOKIE_WAIT") or 8)))
COOKIE_RETRY = max(0.0, float(os.environ.get("LG_COOKIE_RETRY") or 600))
# 쿠키 받기 첫 화면에서 lg.com 에 보내지 않을 것 (2026-12-15) — 첫 화면의 그림 · 글꼴까지 lg-rate 줄(초당 8)을 서면
#   domcontentloaded 가 45초 안에 오지 않았다. Akamai 쿠키(_abck · bm_sz)는 문서와 스크립트로 채워진다. 빈 값이면 아무것도 막지 않음
WARM_ABORT = {t.strip() for t in (os.environ.get("LG_WARM_ABORT", "image,media,font")).split(",") if t.strip()}


import lg_rate   # lg.com 요청은 서버 하나의 초당 상한 안에서 · CLIA-Bot UA (2026-12-14)
lg_rate.install()


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def blocked(status: int, text: str = "") -> bool:
    return status in (403, 429) or (status == 200 and "<title>Access Denied</title>" in (text or "")[:4000])


# ── 브라우저 쿠키 (Patchright → Playwright, channel chrome → chromium; LG_CDP_URL 이면 원격 Chrome 에 붙기) ──
def _launch_any(p):
    for kw in ({"channel": "chrome"}, {"channel": "chromium"}, {}):
        try:
            return p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage",
                                                           "--disable-blink-features=AutomationControlled"], **kw)
        except Exception:
            continue
    return None


def browser_cookies(cc: str) -> dict:
    """실제 Chrome 으로 lg.com 첫 화면 → Akamai 쿠키 + UA. Patchright(CDP 누출 패치) 먼저, 안 되면 Playwright. LG_CDP_URL 이면 원격 Chrome"""
    t0 = time.time()
    last = None
    for lib in ("patchright", "playwright"):
        try:
            mod = __import__(f"{lib}.sync_api", fromlist=["sync_playwright"])
        except Exception as e:
            last = e
            continue
        opened = False
        try:
            with mod.sync_playwright() as p:
                cdp = os.environ.get("LG_CDP_URL")
                if cdp:
                    browser = p.chromium.connect_over_cdp(cdp)
                    ctx = browser.contexts[0] if browser.contexts else browser.new_context()
                    own = False
                else:
                    browser = _launch_any(p)
                    if browser is None:
                        raise RuntimeError(f"{lib}: no browser")
                    # 브라우저 자신의 UA 에서 'HeadlessChrome' 만 바꾼 것으로 (쿠키를 받을 때와 curl_cffi 가 보낼 때 같은 UA — Akamai 쿠키는 UA 에 묶인다)
                    probe = browser.new_page()
                    ua = probe.evaluate("navigator.userAgent").replace("HeadlessChrome", "Chrome")
                    probe.close()
                    ctx = browser.new_context(locale="en-US", viewport={"width": 1440, "height": 900}, user_agent=ua,
                                              **({"proxy": {"server": os.environ["LG_FETCH_PROXY"]}, "ignore_https_errors": True}
                                                 if os.environ.get("LG_FETCH_PROXY") else {}))
                    own = True
                try:
                    lg_rate.guard_context_sync(ctx)
                    if WARM_ABORT:   # 나중에 건 route 가 먼저 — 그림 · 글꼴은 lg.com 에 보내지 않고 끊고, 나머지는 guard 로 넘긴다
                        ctx.route("**/*", lambda route, req: route.abort() if req.resource_type in WARM_ABORT else route.fallback())
                    page = ctx.new_page()
                    opened = True
                    page.goto(f"https://www.lg.com/{cc}/", wait_until="domcontentloaded", timeout=45000)
                    page.wait_for_timeout(3500)          # Akamai 센서가 쿠키(_abck · bm_sz)를 채우는 시간
                    ua = page.evaluate("navigator.userAgent")
                    hints = page.evaluate("navigator.userAgentData ? {brands: navigator.userAgentData.brands, platform: navigator.userAgentData.platform} : null")
                    cookies = [c for c in ctx.cookies() if "lg.com" in (c.get("domain") or "")]
                    page.close()
                finally:
                    if own:
                        browser.close()
            ua = ua.replace("HeadlessChrome", "Chrome")
            ch = {}
            if hints and hints.get("brands"):
                ch["sec-ch-ua"] = ", ".join(f'"{"Google Chrome" if b["brand"] == "HeadlessChrome" else b["brand"]}";v="{b["version"]}"' for b in hints["brands"])
                ch["sec-ch-ua-platform"] = f'"{hints.get("platform") or "Linux"}"'
                ch["sec-ch-ua-mobile"] = "?0"
            log(f"[lg-worker] {lib} 쿠키 {len(cookies)}개 ({cc}) · {time.time() - t0:.1f}초")
            return {"ua": ua, "ch": ch, "cookies": cookies, "at": time.time(), "cc": cc, "lib": lib}
        except Exception as e:
            last = e
            log(f"[lg-worker] {lib} 쿠키 실패: {str(e)[:160]}")
            if opened:   # lg.com 이 늦거나 막은 것 — 다른 라이브러리로 또 45초를 쓰지 않는다 (2026-12-22). 브라우저가 안 뜬 때만 다음 것으로
                break
    raise RuntimeError(f"no browser to fetch lg.com cookies: {last}")


def load_saved() -> dict:
    try:
        d = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
        return d if time.time() - d.get("at", 0) < COOKIE_TTL else {}
    except Exception:
        return {}


def save(d: dict):
    try:
        SESSION_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = SESSION_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(d), encoding="utf-8")
        os.replace(tmp, SESSION_FILE)
        print(json.dumps({"event": "cookies", "file": str(SESSION_FILE)}), flush=True)
    except Exception as e:
        log(f"[lg-worker] 쿠키 저장 실패 {e}")


# ── 세션 풀 ──
class Sess:
    n = 0

    def __init__(self, jar: dict | None):
        from curl_cffi.requests import AsyncSession
        Sess.n += 1
        self.id, self.uses, self.errors, self.last, self.retired = Sess.n, 0, 0, 0.0, False
        px = os.environ.get("LG_FETCH_PROXY")   # (로컬 시험용 — 운영은 비움)
        self.s = AsyncSession(impersonate=IMPERSONATE, **({"proxy": px, "verify": os.environ.get("LG_FETCH_CA") or True} if px else {}))
        self.ua, self.ch = None, {}
        self.warmed = set()
        if jar:
            self.ua, self.ch = jar.get("ua"), jar.get("ch") or {}
            for c in jar.get("cookies") or []:
                try:
                    self.s.cookies.set(c["name"], c["value"], domain=c.get("domain") or ".lg.com", path=c.get("path") or "/")
                except Exception:
                    pass

    def headers(self, kind: str) -> dict:
        h = {"Accept-Language": "en-US,en;q=0.9", "Referer": "https://www.lg.com/"}
        if self.ua:   # 브라우저 쿠키를 쓸 때는 그 브라우저와 같은 UA · Client Hints
            h["User-Agent"] = self.ua
            h.update(self.ch)
        if kind == "image":
            h.update({"Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8", "sec-fetch-dest": "image",
                      "sec-fetch-mode": "no-cors", "sec-fetch-site": "same-origin"})
        return h


class Pool:
    def __init__(self, mode: str | None = None):
        self.mode = mode or COOKIES
        self.jar = load_saved() if self.mode == "browser" else {}
        self.sessions = [Sess(self.jar) for _ in range(NSESS)]
        self.sem = asyncio.Semaphore(CONC)
        self.rest_until = 0.0
        self.strikes = 0
        self.refreshing = None
        self.failed_at = 0.0           # 마지막 쿠키 받기 실패 시각 (COOKIE_RETRY 동안 다시 하지 않음)
        self.stats = {"ok": 0, "blocked": 0, "retired": 0, "refresh": 0, "refresh_failed": 0, "cookie_skip": 0}

    def pick(self) -> Sess:
        live = [s for s in self.sessions if not s.retired]
        while len(live) < NSESS:
            s = Sess(self.jar); self.sessions.append(s); live.append(s)
        return min(live, key=lambda s: s.last)

    def _start_refresh(self, cc: str):
        """쿠키 받기를 뒤에서 시작 (동시에 여러 번 하지 않게 · 실패한 뒤 COOKIE_RETRY 동안은 하지 않음) → 그 일 또는 None"""
        if self.mode != "browser":
            return None
        if self.refreshing:
            return self.refreshing
        if self.failed_at and time.time() - self.failed_at < COOKIE_RETRY:
            return None
        async def go():
            lg_rate.LOW.set(False)   # 쿠키 받기는 모두가 기다린다 — 디자이너 요청(low)이 시작했어도 보통 줄로
            try:
                self.jar = await asyncio.to_thread(browser_cookies, cc)
                save(self.jar)
                self.failed_at = 0.0
                self.stats["refresh"] += 1
                for s in self.sessions:   # 새 쿠키는 새 세션부터 — 쿠키 없이 쓰던 세션은 은퇴
                    if not (s.ua or s.ch):
                        s.retired = True
            except Exception as e:
                self.failed_at = time.time()
                self.stats["refresh_failed"] += 1
                log(f"[lg-worker] 브라우저 쿠키 실패 {str(e)[:160]} — {int(COOKIE_RETRY)}초 동안 쿠키 없이")
            finally:
                self.refreshing = None
        self.refreshing = asyncio.ensure_future(go())
        return self.refreshing

    async def refresh(self, cc: str, wait: float | None = None):
        """막혔을 때 · 쿠키가 없을 때: 브라우저로 쿠키를 새로. 최대 wait 초만 기다린다 (None = COOKIE_WAIT). 받기는 뒤에서 계속"""
        job = self._start_refresh(cc)
        if job is None:
            if self.mode == "browser":
                self.stats["cookie_skip"] += 1
            return
        try:
            await asyncio.wait_for(asyncio.shield(job), COOKIE_WAIT if wait is None else wait)
        except asyncio.TimeoutError:
            self.stats["cookie_skip"] += 1

    async def get(self, url: str, kind: str, head: bool) -> dict:
        cc = country_of(url)
        if self.mode == "browser" and not self.jar.get("cookies"):
            await self.refresh(cc)   # 최대 COOKIE_WAIT 초 — 못 받으면 쿠키 없이 (예전: 끝날 때까지, 실패하면 요청마다 또 45초)
        last = None
        for attempt in range(ATTEMPTS):
            async with self.sem:
                w = self.rest_until - time.time()
                if w > 0:
                    await asyncio.sleep(w)
                s = self.pick()
                gap = random.uniform(*GAP) - (time.time() - s.last)
                if gap > 0:
                    await asyncio.sleep(gap)
                s.last = time.time()
                if self.mode == "warm" and cc not in s.warmed:
                    s.warmed.add(cc)
                    try:
                        await s.s.get(f"https://www.lg.com/{cc}/", headers=s.headers("html"), timeout=30)
                    except Exception:
                        pass
                t0 = time.time()
                try:
                    if head and kind == "html":
                        text, status, final, ctype = await self._head(s, url)
                        body = None
                    else:
                        r = await s.s.get(url, headers=s.headers(kind), timeout=45, allow_redirects=True)
                        status, final, ctype = r.status_code, str(r.url), r.headers.get("content-type", "")
                        body = r.content
                        text = r.text if kind == "html" else ""
                    s.uses += 1
                    out = {"status": status, "url": final, "ctype": ctype, "session": s.id, "ms": int((time.time() - t0) * 1000)}
                    if not blocked(status, text if kind == "html" else ""):
                        self.strikes = 0
                        self.stats["ok"] += 1
                        if kind == "image":
                            out["b64"] = base64.b64encode(body or b"").decode()
                        else:
                            out["text"] = text
                        return out
                    # 막힘: 이 세션은 은퇴, 전체가 잠깐 쉬고, 쿠키를 새로
                    self.stats["blocked"] += 1
                    s.retired = True; self.stats["retired"] += 1
                    self.strikes = min(self.strikes + 1, 4)
                    self.rest_until = max(self.rest_until, time.time() + 2 * 2 ** (self.strikes - 1) + random.random())
                    last = {**out, "blocked": True}
                except Exception as e:
                    s.errors += 1
                    if s.errors >= 3:
                        s.retired = True
                    last = {"status": 0, "url": url, "error": str(e)[:200], "session": s.id}
            if last and last.get("blocked"):
                await self.refresh(cc)
        return last or {"status": 0, "url": url, "error": "no attempt"}

    async def _head(self, s: Sess, url: str):
        """</head> 까지만 읽고 끊는다 (업로드 매칭 확인 — 페이지 전체를 받지 않게)"""
        text, n = "", 0
        async with s.s.stream("GET", url, headers=s.headers("html"), timeout=45, allow_redirects=True) as r:
            async for chunk in r.aiter_content():
                n += len(chunk)
                text += chunk.decode("utf-8", "replace")
                if "</head>" in text.lower() or n > 384 * 1024:
                    break
            return text, r.status_code, str(r.url), r.headers.get("content-type", "")


def country_of(url: str) -> str:
    """lg.com/<cc>/... → cc · 이미지(/content/dam/.../wcms/[1-channel/]<cc>/...) → 그 cc · 모르면 sg
    (예전: 이미지 주소에서 'co'(콜롬비아)를 읽어 lg.com/co/ 첫 화면으로 쿠키를 받았다 — 2026-12-01 측정 2회차 로그)"""
    m = re.search(r"/wcms/(?:[^/]*channel/)?([a-z]{2})/", url) if "/content/" in url else re.search(r"lg\.com/([a-z]{2})(?:[/_-]|$)", url)
    return m.group(1) if m else "sg"


class Router:
    """종류별 풀 — 페이지와 이미지는 쿠키 · 머리 · 쉬는 시간을 따로 (한쪽이 막혀도 다른 쪽은 계속)"""
    def __init__(self):
        self.pools = {"html": Pool(COOKIES_HTML), "image": Pool(COOKIES_IMAGE)}

    async def get(self, url: str, kind: str, head: bool) -> dict:
        return await self.pools["image" if kind == "image" else "html"].get(url, kind, head)

    @property
    def stats(self):
        return {k: {**p.stats, "mode": p.mode} for k, p in self.pools.items()}

    @property
    def sessions(self):
        return [s for p in self.pools.values() for s in p.sessions]


async def main():
    pool = Router()
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader()
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)

    async def handle(job):
        if job.get("low"):   # 디자이너 앱 (lg-proxy.js) — 서버의 낮은 우선순위 줄로. 이 작업(task)의 맥락에만
            lg_rate.LOW.set(True)
        if job.get("high"):  # 벌크 Check (사람이 기다림) — 서버의 높은 우선순위 줄로 (2026-12-18)
            lg_rate.HIGH.set(True)
        if job.get("held"):  # 서버가 이미 자리를 받아 둠 — 첫 lg.com 요청은 줄을 다시 서지 않는다 (lg_rate.HELD)
            lg_rate.HELD.set([True])
        try:
            out = await pool.get(job["url"], job.get("kind") or "html", bool(job.get("head")))
        except Exception as e:  # noqa: BLE001
            out = {"status": 0, "url": job.get("url"), "error": str(e)[:200]}
        out["id"] = job.get("id")
        sys.stdout.write(json.dumps(out) + "\n")
        sys.stdout.flush()

    while True:
        line = await reader.readline()
        if not line:
            break
        try:
            job = json.loads(line)
        except Exception:
            continue
        if job.get("op") == "stats":
            sys.stdout.write(json.dumps({"id": job.get("id"), "stats": pool.stats, "sessions": len(pool.sessions)}) + "\n"); sys.stdout.flush()
            continue
        asyncio.ensure_future(handle(job))


if __name__ == "__main__":
    asyncio.run(main())
