# -*- coding: utf-8 -*-
"""
pdp_clean.py — 미러 섹션 정리 세 가지 (2026-12-14, 재영 선임 피드백 · 장혁님 OK)

  ① PC · 모바일 짝 묶기 — 한 섹션의 「PC 만 있는 그림 + 모바일 전용 그림」 을 media_pair 로 다시 짝 짓는다 (같은 그림 두 장 방지)
  ② LG 구독(LG Subscribe) 홍보 블록 빼기 — 로고 · LG has Everything · 방문 케어 · 「LG Subscribe คืออะไร?」 안내 · 구독 디스클레이머
     근거: 그림 주소가 구독 공용 폴더(/subscribe-feature-card/ · /lge/<cc>/subscribe/ · lg-subscribe-…)이거나,
           글에 「LG Subscribe」 가 있다. TV 의 「free-subscription」(무료 채널 기능)은 제품 기능이라 남긴다.
  ③ 같은 그림을 다시 붙이지 않기 — 앞 섹션에서 이미 쓴 그림(PC · 모바일 어느 쪽이든 같은 이름)은 뒤 섹션에서 뺀다.
     (건조기 RV10VHP4B: 애니메이션 섹션에 남은 AEM imageRef 가 스웨터 사진이라 곰인형 · 콘덴서 섹션에 또 붙었다)

쓰는 곳: aem_model_sl.extract (크롤할 때, 그림 비교까지) · content_gen/model.build_blocks (그릴 때, 이미 크롤한 미러 — 이름만).
"""
from __future__ import annotations

import re

import media_pair as P

# 구독 프로그램 공용 그림 (TH 2025: /common/subscribe-feature-card/ · 옛 TH: /lge/th/subscribe/images/ · 파일 lg-subscribe-…)
SUBSCRIBE_URL = re.compile(r"subscribe-feature|/subscribe/|lg-subscribe", re.I)
# 글: 「LG Subscribe」, 또는 태국어 문장 안의 「Subscribe」(「ค่าบริการและระยะเวลา Subscribe …」 구독 디스클레이머).
#   영어 「subscription」(TV 무료 채널 「No subscription」) · 소문자 subscribe 는 걸지 않는다
SUBSCRIBE_TEXT = re.compile(r"\bLG\s*Subscribe\b|[\u0E00-\u0E7F]\s*Subscribe\b|\bSubscribe\s*[\u0E00-\u0E7F]", re.I)


def _urls(s: dict):
    for m in s.get("media") or []:
        for k in ("pc_url", "mobile_url", "unified_url"):
            if m.get(k):
                yield m[k]
    for c in s.get("cards") or []:
        if c.get("img"):
            yield c["img"]


def is_subscribe(s: dict) -> bool:
    """구독 홍보 섹션: 그림이 모두 구독 공용 그림이거나(하나라도 있고 제품 그림이 없음), 글에 「LG Subscribe」."""
    urls = list(_urls(s))
    if urls and all(SUBSCRIBE_URL.search(u) for u in urls):
        return True
    text = (s.get("text") or "") + " " + " ".join(r.get("text") or "" for r in s.get("text_roles") or [])
    text += " " + " ".join(s.get("disclaimers") or [])
    return bool(SUBSCRIBE_TEXT.search(text))


def drop_subscribe(sections: list):
    """→ (남은 섹션, 뺀 수). 구독 섹션 바로 뒤에 붙은 디스클레이머 섹션도 같이 뺀다."""
    out, n, prev = [], 0, False
    for s in sections:
        disc = isinstance(s.get("order"), str) and "disclaimer" in s["order"]
        if s.get("specs"):
            out.append(s); prev = False; continue
        if is_subscribe(s) or (prev and disc and not s.get("media")):
            n += 1; prev = True; continue
        prev = False
        out.append(s)
    return out, n


def _keys(m: dict) -> set:
    return {P.picture_key(m[k]) for k in ("pc_url", "mobile_url", "unified_url") if m.get(k)}


def drop_repeats(sections: list):
    """앞 섹션에서 쓴 그림은 뒤 섹션에서 뺀다 (글은 남김). 그림도 글도 없어진 섹션은 뺀다. → (섹션, 뺀 그림 수)."""
    seen, out, n = set(), [], 0
    for s in sections:
        media = s.get("media") or []
        if s.get("specs") or not media:
            out.append(s); continue
        keep, mine = [], set()
        for m in media:
            ks = _keys(m)
            if m.get("type") != "video" and ks and ks & seen:
                n += 1; continue
            keep.append(m); mine |= ks
        seen |= mine
        if len(keep) != len(media):
            if not keep and not (s.get("text") or "").strip():
                continue
            s = dict(s, media=keep)
        out.append(s)
    return out, n


def pair_sections(sections: list, same=None):
    """섹션마다 media_pair.pair_media → (섹션, 묶은 수, 남은 의심 수)."""
    out, joined, left = [], 0, 0
    for s in sections:
        media = s.get("media") or []
        new, rest = P.pair_media(media, same=same)
        if len(new) != len(media):
            joined += len(media) - len(new)
            s = dict(s, media=new)
        left += rest
        out.append(s)
    return out, joined, left


def clean_sections(sections: list, same=None):
    """① 짝 → ② 구독 → ③ 반복 그림. → (섹션, 통계)."""
    secs, joined, left = pair_sections(list(sections or []), same=same)
    secs, sub = drop_subscribe(secs)
    secs, rep = drop_repeats(secs)
    return secs, {"paired": joined, "pair_suspects_left": left, "subscribe_dropped": sub, "repeat_images_dropped": rep}
