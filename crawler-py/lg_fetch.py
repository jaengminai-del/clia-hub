"""lg_fetch.py — 크롤러(파이썬)가 lg.com 에 가는 요청은 모두 여기로 (2026-12-01, 장혁 결정 — Node 쪽 lg-fetch.js 와 같은 규칙)

기본은 직접 접속이되 '진짜 Chrome 처럼':
  서버 안에서 돌 때(CLIA_LG_FETCH — server.js 가 넣어 줌): 서버의 상시 Chrome 페이지(lg-fetch.js)로 — Chrome 지문 · Akamai 쿠키 ·
    서버 전체 속도 조절 · 막히면 쉬었다 다시 · 마지막 Firecrawl 을 같이 쓴다
  따로 돌 때(로컬): Chrome 과 같은 머리(UA · Accept · Accept-Language · sec-ch-ua* · sec-fetch-* · Referer)를 붙인 requests 세션
    (keep-alive, 첫 화면 쿠키) → 403/429 면 잠깐 쉬고 다시 → 그래도 막히면 Firecrawl(FIRECRAWL_API_KEY, LG_FIRECRAWL_FALLBACK=0 이면 끔)
  fetch_html(url, head_only=False) → (html, status, final_url)
  fetch_bytes(url)                  → bytes  (서버 이미지 사본 CLIA_IMAGE_CACHE / CLIA_IMAGE_PROXY 먼저 — 같은 이미지는 lg.com 에 한 번만)
"""
from __future__ import annotations

import base64
import os
import random
import time
from urllib.parse import quote, unquote

import requests

import lg_rate   # 직접 lg.com 에 갈 때도 서버 하나의 초당 상한 · CLIA-Bot UA (2026-12-14)
lg_rate.install()

CHROME_MAJOR = 131
UA = (f"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      f"Chrome/{CHROME_MAJOR}.0.0.0 Safari/537.36")
_CH = f'"Google Chrome";v="{CHROME_MAJOR}", "Chromium";v="{CHROME_MAJOR}", "Not_A Brand";v="24"'


def headers(kind: str = "html") -> dict:
    img = kind == "image"
    h = {
        "User-Agent": UA,
        "Accept": ("image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8" if img else
                   "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,"
                   "application/signed-exchange;v=b3;q=0.7"),
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "sec-ch-ua": _CH, "sec-ch-ua-mobile": "?0", "sec-ch-ua-platform": '"Windows"',
        "sec-fetch-dest": "image" if img else "document", "sec-fetch-mode": "no-cors" if img else "navigate",
        "sec-fetch-site": "same-origin" if img else "none",
        "Referer": "https://www.lg.com/", "Connection": "keep-alive",
    }
    if not img:
        h.update({"sec-fetch-user": "?1", "Upgrade-Insecure-Requests": "1"})
    return h


_session = None
_warm = set()


def _sess(url: str):
    """curl_cffi(impersonate=chrome — TLS · HTTP2 지문까지 Chrome) 가 있으면 그것, 없으면 requests (Chrome 머리만)"""
    global _session
    if _session is None:
        try:
            if os.environ.get("LG_DIRECT") == "only":   # 롤백: 예전처럼 requests (Chrome 머리만)
                raise ImportError
            from curl_cffi import requests as cr
            _session = cr.Session(impersonate=os.environ.get("LG_IMPERSONATE") or "chrome")
        except Exception:
            _session = requests.Session()
    from lg_worker import country_of   # 이미지(/content/dam/...)에서 'co' 를 읽지 않게
    cc = country_of(url) if "lg.com/" in url else ""
    if cc and cc not in _warm:   # 첫 화면 한 번 (Akamai 쿠키)
        _warm.add(cc)
        try:
            _session.get(f"https://www.lg.com/{cc}/", headers=None if _cffi(_session) else headers("html"), timeout=30)
        except Exception:
            pass
    return _session


def _cffi(sess) -> bool:
    return type(sess).__module__.startswith("curl_cffi")


def _fc_on() -> bool:
    return os.environ.get("LG_FIRECRAWL_FALLBACK", "1") != "0" and bool(os.environ.get("FIRECRAWL_API_KEY"))


def _firecrawl(url: str, fmt: str, timeout: int = 90) -> dict:
    r = requests.post(f"{os.environ.get('FIRECRAWL_API_BASE', 'https://api.firecrawl.dev').rstrip('/')}/v2/scrape",
                      json={"url": url, "formats": [fmt], "onlyMainContent": False, "proxy": "auto", "timeout": timeout * 1000},
                      headers={"Authorization": f"Bearer {os.environ['FIRECRAWL_API_KEY']}"}, timeout=timeout + 30)
    j = r.json() if r.content else {}
    if r.status_code != 200 or j.get("success") is False:
        raise RuntimeError(f"firecrawl {r.status_code}")
    return j.get("data") or {}


def _blocked(status: int, text: str = "") -> bool:
    return status in (403, 429) or (status == 200 and "<title>Access Denied</title>" in (text or "")[:4000])


def internal_headers() -> dict:
    """이 서버 자신의 API 를 부를 때 붙이는 머리 (Node 가 띄울 때 CLIA_INTERNAL 로 넘긴다 — auth/guard.js, 2026-12-07).
    없으면 AUTH_MODE=on 에서 이미지 사본 · lg-fetch · 이미지 중계가 401 로 막힌다."""
    v = os.environ.get("CLIA_INTERNAL")
    return {"x-clia-internal": v} if v else {}


# 마지막 페이지 받기에서 무슨 일이 있었나 (2026-12-19) — 받은 HTML 이 비면 크롤 실패 사유에 붙인다.
#   예전엔 「HTML too short (0 chars)」 뿐이라 lg.com 이 막았는지(403) · 일꾼이 죽었는지 · 연결이 끊겼는지 알 수 없었다
LAST = {"why": ""}


def _note(*parts):
    LAST["why"] = " → ".join(x for x in [LAST["why"], *parts] if x)[-400:]


def _server(url: str, kind: str, head_only: bool, firecrawl: bool = True):
    base = os.environ.get("CLIA_LG_FETCH")   # (LG_DIRECT=only 면 서버도 예전 방식으로 받는다 — lg-fetch.js)
    if not base:
        return None
    try:
        r = requests.get(f"{base}?url={quote(url, safe='')}&kind={kind}{'&head=1' if head_only else ''}{'' if firecrawl else '&fc=0'}{'&low=1' if os.environ.get('CLIA_LG_LOW') == '1' else ''}",
                         headers=internal_headers(), timeout=180)
        if r.status_code != 200:
            _note(f"server {r.status_code}: {r.text[:160]}")
            return None
        _note(f"server via {r.headers.get('X-LG-Via') or '?'} lg {r.headers.get('X-LG-Status') or 0} · {len(r.content)} bytes")
        return r.content, int(r.headers.get("X-LG-Status") or 0), unquote(r.headers.get("X-LG-Url") or url)
    except Exception as e:
        _note(f"server: {type(e).__name__} {str(e)[:120]}")
        return None


def fetch_html(url: str, timeout: int = 60, head_only: bool = False, firecrawl: bool = True):
    """→ (html, status, final_url). 서버 Chrome → (따로 돌 때) Chrome 머리 직접 → Firecrawl
    firecrawl=False: 마지막 Firecrawl 폴백을 하지 않는다 (서버 쪽도 — fc=0). PDP 직접 1순위가 Firecrawl 을 따로 마지막에 부를 때 (2026-12-14)
    LAST["why"]: 어디서 무엇을 받았나 (비면 실패 사유로)"""
    LAST["why"] = ""
    got = _server(url, "html", head_only, firecrawl)
    if got:
        body, status, final = got
        return body.decode("utf-8", "replace"), status, final
    last = ("", 0, url)
    for wait in (0, 5, 15):
        if wait:
            time.sleep(wait + random.random())
        try:
            ss = _sess(url)
            r = ss.get(url, headers=None if _cffi(ss) else headers("html"), timeout=timeout)
            if not _blocked(r.status_code, r.text):
                _note(f"direct lg {r.status_code} · {len(r.text)} chars")
                return r.text, r.status_code, r.url
            _note(f"direct lg {r.status_code} blocked")
            last = (r.text, r.status_code, r.url)
        except Exception as e:
            _note(f"direct: {type(e).__name__} {str(e)[:120]}")
    if firecrawl and _fc_on():
        try:
            d = _firecrawl(url, "rawHtml")
            md = d.get("metadata") or {}
            return d.get("rawHtml") or "", int(md.get("statusCode") or 0), md.get("url") or url
        except Exception:
            pass
    return last


# 이 프로세스(크롤 하나) 안에서 받은 그림 — 배지 자르기 · 오버레이 자르기 · 짝 확인이 같은 그림을 lg.com 에서 또 받지 않게 (2026-12-18)
_BYTES: dict = {}
_BYTES_MAX = 96 * 1024 * 1024
_bytes_size = [0]
_bytes_lock = __import__("threading").Lock()


def fetch_bytes(url: str, timeout: int = 60) -> bytes:
    """이미지 · 파일 — 이 크롤에서 받은 것 → 서버 이미지 사본 → 직접 → Firecrawl. 받으면 「있음」, 404 면 「없음」을 media_seen 에 적는다"""
    with _bytes_lock:
        b = _BYTES.get(url)
    if b is not None:
        return b
    import media_seen
    try:
        b = _fetch_bytes(url, timeout)
    except FileNotFoundError:
        media_seen.bad(url, "HTTP 404")
        raise
    if len(b) >= 300:
        media_seen.ok(url)
    with _bytes_lock:
        if _bytes_size[0] + len(b) <= _BYTES_MAX:
            _BYTES[url] = b
            _bytes_size[0] += len(b)
    return b


def _fetch_bytes(url: str, timeout: int = 60) -> bytes:
    """이미지 · 파일 — 서버 이미지 사본(로컬 · 버킷 → 서버 Chrome → Firecrawl) 먼저, 없으면 직접(Chrome 머리) → Firecrawl"""
    cache = os.environ.get("CLIA_IMAGE_CACHE") or (os.environ.get("CLIA_IMAGE_PROXY") or "")
    if cache:
        try:
            r = requests.get(cache + quote(url, safe=""), headers=internal_headers(), timeout=timeout + 60)
            if r.status_code == 200 and r.content:
                return r.content
            if r.status_code == 404:
                raise FileNotFoundError(url)
        except FileNotFoundError:
            raise
        except Exception:
            pass
    got = _server(url, "image", False)
    if got and got[1] == 200 and got[0]:
        return got[0]
    for wait in (0, 5):
        if wait:
            time.sleep(wait + random.random())
        try:
            ss = _sess(url)
            r = ss.get(url, headers={"Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8", "Referer": "https://www.lg.com/"} if _cffi(ss) else headers("image"), timeout=timeout)
            if r.status_code in (404, 410):
                raise FileNotFoundError(url)
            if r.status_code == 200 and r.content:
                return r.content
        except FileNotFoundError:
            raise
        except Exception:
            pass
    if _fc_on():
        d = _firecrawl(url, "rawBase64")
        b64 = str(d.get("rawBase64") or "")
        b64 = b64.split(",", 1)[1] if b64.startswith("data:") else b64
        if b64:
            return base64.b64decode(b64)
    raise RuntimeError(f"lg.com image not fetched: {url[:120]}")
