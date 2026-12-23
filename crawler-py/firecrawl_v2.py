# -*- coding: utf-8 -*-
"""Firecrawl v2 scrape (2026-12-20) — /v1/scrape 는 Firecrawl 이 없앴다 (ENDPOINT_REMOVED).

lg.com 이 이 서버를 막을 때(403 · 429)만 쓰는 비상용 (장혁님 2026-12-20 「Firecrawl v2 PR 만들어」).
유료: 1번 = 1 크레딧. lg.com 허용 목록(고정 IP · CLIA-Bot UA)과 상관없이 Firecrawl 의 IP 로 간다.

v1 과 다른 점
  - 전체 화면 캡처: "screenshot@fullPage" → {"type": "screenshot", "fullPage": True}
  - 캐시: v2 는 기본으로 Firecrawl 캐시(최대 2일)를 돌려줄 수 있다 → maxAge 0 (늘 지금 lg.com — 정확도)
  - proxy "auto": 막히면 Firecrawl 이 더 센 프록시로 다시 (lg_fetch._firecrawl · lg-fetch.js 와 같음)
결과 data.metadata.statusCode = lg.com 의 상태 코드 (404 · 410 = 사라진 페이지)
"""
import os

import requests


def base() -> str:
    return os.environ.get("FIRECRAWL_API_BASE", "https://api.firecrawl.dev").rstrip("/")


def body(url: str, formats: list, *, mobile: bool = False, actions=None, wait_for: int = 0,
         timeout_ms: int = 120000, full_page_shot: bool = False) -> dict:
    """v2 요청 본문 (순수 — 시험에서 바로 본다). formats 는 "markdown" · "html" · "rawHtml" · "screenshot" 이름으로"""
    fm = []
    for f in formats:
        if f in ("screenshot", "screenshot@fullPage"):
            fm.append({"type": "screenshot", "fullPage": bool(full_page_shot or f == "screenshot@fullPage")})
        else:
            fm.append(f)
    b = {"url": url, "formats": fm, "onlyMainContent": False, "timeout": timeout_ms, "maxAge": 0, "proxy": "auto"}
    if mobile:
        b["mobile"] = True
    if wait_for:
        b["waitFor"] = wait_for
    if actions:
        b["actions"] = actions[:48] + actions[-2:] if len(actions) > 50 else actions   # Firecrawl 은 동작 50개까지
    return b


def scrape(url: str, formats: list, *, key: str = "", http_timeout: int = 180, **kw) -> dict:
    """→ data (markdown · html · rawHtml · screenshot · metadata). 실패면 RuntimeError (Firecrawl 의 코드 · 말 앞부분)"""
    key = key or os.environ.get("FIRECRAWL_API_KEY", "")
    if not key:
        raise RuntimeError("FIRECRAWL_API_KEY 없음")
    r = requests.post(f"{base()}/v2/scrape", headers={"Authorization": f"Bearer {key}"},
                      json=body(url, formats, **kw), timeout=http_timeout)
    try:
        j = r.json()
    except Exception:
        j = {}
    if not (r.ok and j.get("success") is not False and j.get("data") is not None):
        raise RuntimeError(f"Firecrawl {r.status_code}: {str(j or r.text)[:240]}")
    return j["data"]


def status_of(data: dict) -> int:
    """lg.com 이 돌려준 상태 코드 (모르면 0)"""
    try:
        return int(((data or {}).get("metadata") or {}).get("statusCode") or 0)
    except Exception:
        return 0
