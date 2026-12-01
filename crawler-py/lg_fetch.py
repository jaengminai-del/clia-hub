"""lg_fetch.py — 크롤러(파이썬)가 lg.com 에 가는 요청은 모두 여기로 (2026-12-01, 장혁 결정 — Node 쪽 lg-fetch.js 와 같은 규칙)

Railway 주소는 lg.com(Akamai)이 자주 막는다 → lg.com 페이지 · 이미지는 Firecrawl 로 (기존 FIRECRAWL_API_KEY 만 쓴다).
  mode()                 'firecrawl' (기본) · 'firecrawl+direct' (LG_DIRECT=1 — Firecrawl 실패 뒤 직접) · 'direct' (LG_DIRECT=only — 예전처럼 직접만)
  direct_allowed()       직접 접속을 해도 되는지
  fetch_html(url)        → (html, status, final_url)   Firecrawl v2 rawHtml
  fetch_bytes(url)       → bytes                        서버의 이미지 사본(CLIA_IMAGE_PROXY / CLIA_IMAGE_CACHE — 로컬 · 버킷 → Firecrawl) 먼저,
                                                        없으면 Firecrawl v2 rawBase64
  final_url(url)         → 최종 주소 (넘겨주기 확인용, Firecrawl 1회)
"""
from __future__ import annotations

import base64
import os
from urllib.parse import quote

import requests

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
BASE = os.environ.get("FIRECRAWL_API_BASE", "https://api.firecrawl.dev").rstrip("/")


def mode() -> str:
    d = (os.environ.get("LG_DIRECT") or "").strip().lower()
    if d == "only":
        return "direct"
    if d in ("1", "true", "fallback"):
        return "firecrawl+direct"
    return "firecrawl"


def direct_allowed() -> bool:
    return mode() != "firecrawl"


def _key() -> str:
    return os.environ.get("FIRECRAWL_API_KEY", "")


def _scrape(url: str, formats: list, timeout: int = 90) -> dict:
    if not _key():
        raise RuntimeError("FIRECRAWL_API_KEY is not set (lg.com requests go through Firecrawl; LG_DIRECT=1 allows a direct fallback)")
    r = requests.post(f"{BASE}/v2/scrape", json={"url": url, "formats": formats, "onlyMainContent": False,
                                                  "proxy": "auto", "timeout": timeout * 1000},
                      headers={"Authorization": f"Bearer {_key()}"}, timeout=timeout + 30)
    j = r.json() if r.content else {}
    if r.status_code != 200 or j.get("success") is False:
        raise RuntimeError(f"firecrawl {r.status_code}: {str(j.get('error') or '')[:160]}")
    return j.get("data") or {}


def _direct(url: str, timeout: int, binary: bool):
    r = requests.get(url, headers={"User-Agent": UA, "Referer": "https://www.lg.com/"}, timeout=timeout)
    return (r.content if binary else r.text), r.status_code, r.url


def fetch_html(url: str, timeout: int = 90):
    """→ (html, status, final_url). Firecrawl 먼저, 직접은 LG_DIRECT 일 때만"""
    if mode() == "direct":
        return _direct(url, timeout, False)
    try:
        d = _scrape(url, ["rawHtml"], timeout)
        md = d.get("metadata") or {}
        return d.get("rawHtml") or d.get("html") or "", int(md.get("statusCode") or 0), md.get("url") or md.get("sourceURL") or url
    except Exception:
        if not direct_allowed():
            raise
        return _direct(url, timeout, False)


def final_url(url: str, timeout: int = 60) -> tuple[str, int]:
    _, status, final = fetch_html(url, timeout)
    return final, status


def fetch_bytes(url: str, timeout: int = 60) -> bytes:
    """이미지 · 파일. 서버 사본(로컬 · 버킷 → Firecrawl) 먼저 — 같은 이미지는 lg.com 에 한 번만 간다"""
    cache = os.environ.get("CLIA_IMAGE_CACHE") or (os.environ.get("CLIA_IMAGE_PROXY", "") and os.environ["CLIA_IMAGE_PROXY"].rstrip("?&") + "?url=")
    if cache and mode() != "direct":
        try:
            r = requests.get(cache + quote(url, safe=""), timeout=timeout)
            if r.status_code == 200 and r.content:
                return r.content
            if r.status_code == 404:
                raise FileNotFoundError(url)
        except FileNotFoundError:
            raise
        except Exception:
            pass
    if mode() == "direct":
        body, status, _ = _direct(url, timeout, True)
        if status != 200:
            raise RuntimeError(f"lg.com {status}")
        return body
    try:
        d = _scrape(url, ["rawBase64"], timeout)
        status = int((d.get("metadata") or {}).get("statusCode") or 0)
        if status in (404, 410):
            raise FileNotFoundError(url)
        b64 = d.get("rawBase64") or ""
        if "," in b64[:80] and b64.startswith("data:"):
            b64 = b64.split(",", 1)[1]
        data = base64.b64decode(b64) if b64 else b""
        if status not in (0, 200) or not data:
            raise RuntimeError(f"lg.com {status} via firecrawl")
        return data
    except FileNotFoundError:
        raise
    except Exception:
        if not direct_allowed():
            raise
        body, status, _ = _direct(url, timeout, True)
        if status != 200:
            raise RuntimeError(f"lg.com {status}")
        return body
