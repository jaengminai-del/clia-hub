# -*- coding: utf-8 -*-
"""마지막 단계 그림 검사 (2026-12-14, 장혁님 OK · 같은 날 정정) — 슬라이스에 들어갈 그림끼리 직접 비교한다.
LLM · 유료 API · 새 의존성 없음 (numpy · Pillow 만).

build_blocks 가 만든 블록(화면 순서)의 그림을 받아:
  ① 연속으로 붙은 같은 그림만 본다 — 16×16 dHash 거리 ≤ SAME_DHASH 이고, 결과물에서 바로 이어진 두 그림
     (사이에 다른 그림이나 글 · 표가 있는 블록이 없음).
     · 같은 feature (같은 섹션 · 같은 제목 · 한쪽에 글이 없음) → 하나를 뺀다: 글이 없는 쪽, 둘 다 같으면 뒤쪽.
       PC · 모바일 관계로 보이면 매체 설정(image_prefer)을 따른다
     · 같은 캐러셀(같은 섹션 · 같은 컴포넌트가 이어진 섹션 · 같은 카드 줄)에서 설명이 다른 두 장 → 남기고 「비슷한 그림」 표시
     · 다른 feature 에서 설명이 다른 두 장이 이어짐 → 남기고 「같은 그림 연속」 표시
     · 수상 배지끼리(분야만 다른 같은 배지) → 그대로 · 표시 없음 (배지 ↔ 일반 그림은 위 규칙 그대로)
     · 떨어져 있는 같은 그림 · 다른 feature 에서 다시 쓴 그림 · 요약 목록 ↔ 상세 → 그대로 (LG 의도일 수 있다)
  ② 거의 검은 그림 — 빈 검은 상자가 그림의 BLACK_BOX 이상 → 뺀다 (영상 자리만 남은 그림)
  ③ 작은 그림 — 원본 폭 < SMALL_PX 인 그림만 있고 글이 없는 섹션: 아이콘·설명서 이름이면 뺀다, 아니면 「작은 그림」 표시
결과: (블록, 보고) — 보고는 Review 화면의 표시(flags)와 PR 숫자에 쓴다.
기준값 근거: 운영 미러 PDP 그림 쌍 분포 (PR #231 참고)."""
import io
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

import numpy as np
from PIL import Image

from .model import _is_award_media, _is_award_url, best_image_url, usable_media

# 기준값 근거 (운영 미러 50개 제품 · 그림 쌍 17,393 — PR #231): 16×16 dHash 거리
#   같은 그림 0~19 (F2515RTGV WD-TopGun2-07-D ↔ Big-Capacity-D = 19) · 어두운 화면의 다른 그림 23~28 · 나머지 대부분 80 이상
SAME_DHASH = 20
BLACK_BOX = 0.6        # 빈 검은 직사각형이 그림 넓이의 60% 이상 → 빈 영상 자리 (빈 상자 0.725 · 다음으로 큰 실제 그림 0.547)
SMALL_PX = 480         # slices.SMALL_IMAGE_PX 와 같다 — 원본 폭이 이보다 작으면 늘리지 않는 그림
MAX_IMAGES = 80        # 한 제품에서 비교할 그림 수 상한
FETCH_BUDGET_S = 60    # 그림 받기 전체 시간 상한 — 넘으면 받은 것만으로 비교
_ICON_NAME = re.compile(r"icon|manual|guide|faq|download|pictogram|คู่มือ|ไอคอน|handbuch|anleitung", re.I)


# ── 그림 받기 ──
def fetch_bytes(url: str, timeout: int = 30) -> bytes:
    """서버 이미지 사본(CLIA_IMAGE_CACHE — 슬라이스 그리기와 같은 사본) → 없으면 lg.com 직접 (유료 경로 없음)."""
    import requests
    cache = os.environ.get("CLIA_IMAGE_CACHE") or ""
    if cache:
        h = {"x-clia-internal": os.environ["CLIA_INTERNAL"]} if os.environ.get("CLIA_INTERNAL") else {}
        r = requests.get(cache + quote(url, safe=""), headers=h, timeout=timeout)
        r.raise_for_status()
        return r.content
    r = requests.get(url, headers={"User-Agent": "Mozilla/5.0 (compatible; CLIA-Bot/1.0; +https://clia.lge-d2c.com)",
                                   "Referer": "https://www.lg.com/"}, timeout=timeout)
    r.raise_for_status()
    return r.content


class Pic:
    """그림 하나 — 원본 크기 · dHash · 빈 검은 상자 비율"""
    __slots__ = ("url", "w", "h", "hash", "black")

    def __init__(self, url: str, data: bytes):
        im = Image.open(io.BytesIO(data))
        self.url, (self.w, self.h) = url, im.size
        if im.mode in ("P", "LA", "RGBA", "PA"):
            im = im.convert("RGBA")
            bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
            bg.alpha_composite(im)
            im = bg
        g = im.convert("L")
        if g.width > 640:
            g = g.resize((640, max(1, round(g.height * 640 / g.width))), Image.BILINEAR)
        self.hash = dhash(g)
        self.black = empty_black(g)


def dhash(g: Image.Image, n: int = 16) -> np.ndarray:
    """가로 이웃 밝기 비교 n×n 비트 (그림 전체를 (n+1)×n 으로 줄여서)"""
    a = np.asarray(g.resize((n + 1, n), Image.LANCZOS), dtype=np.int16)
    return (a[:, :-1] > a[:, 1:]).ravel()


def hash_distance(a: np.ndarray, b: np.ndarray) -> int:
    return int(np.count_nonzero(a != b))


def _max_rect(mask: np.ndarray) -> int:
    """True 칸만으로 된 가장 큰 직사각형 넓이 (막대그래프 방법)"""
    h, w = mask.shape
    hist, best = np.zeros(w, int), 0
    for r in range(h):
        hist = np.where(mask[r], hist + 1, 0)
        st = []
        for i in range(w + 1):
            cur, start = (hist[i] if i < w else 0), i
            while st and st[-1][1] >= cur:
                s, hh = st.pop()
                best = max(best, hh * (i - s))
                start = s
            st.append((start, cur))
    return best


def empty_black(g: Image.Image, thr: int = 18) -> float:
    """아무것도 없는 검은 직사각형이 그림 넓이에서 차지하는 비율 (64×40 으로 줄여서)"""
    a = np.asarray(g.resize((64, 40), Image.BILINEAR))
    return _max_rect(a < thr) / a.size


def same_picture(a: Pic, b: Pic) -> tuple:
    """(같은가, 근거) — 16×16 dHash 거리"""
    d = 0 if a.url == b.url else hash_distance(a.hash, b.hash)
    return d <= SAME_DHASH, {"dhash": d}


# ── 블록 안의 그림 자리 ──
def _alt(m: dict) -> str:
    return re.sub(r"\s+", " ", str(m.get("alt") or "")).strip().lower()


def _first(t: str) -> str:
    """글의 첫 줄 (제목) — 같은 feature 인지 볼 때"""
    for ln in (t or "").split("\n"):
        if ln.strip():
            return re.sub(r"\s+", " ", re.sub(r"^\s*(#+|[-*•])\s*", "", ln)).strip().lower()
    return ""


def slots(blocks: list) -> list:
    """블록 순서대로 그림 자리: {b: 블록 번호, i: 그 블록 안 번호, card, url, alt, title, text, group}
    title = 그 그림이 속한 feature 의 제목 (카드 = 카드 글 첫 줄, 섹션 = 섹션 글 첫 줄) · text = 그 자리에 글이 붙었는가"""
    out, group, prev = [], -1, None
    for bi, b in enumerate(blocks):
        if b.get("kind") == "card_row":
            key = ("card", b.get("component_id"))
        elif b.get("kind") == "section":
            key = ("section", (b.get("section") or {}).get("component_id"))
        else:
            key = None
        # 같은 컴포넌트가 이어진 블록 = 한 캐러셀 · 탭 (A/B 처럼 나뉜 슬라이드)
        if key is None or key != prev or not key[1]:
            group += 1
        prev = key
        if b.get("kind") == "card_row":
            for i, c in enumerate(b.get("cards") or []):
                if c.get("img"):
                    t = _first(c.get("text") or "")
                    has = bool((c.get("text") or "").strip())
                    # 카드 글은 그림 아래 — 다음 그림과 사이에 글이 낀다
                    out.append({"b": bi, "i": i, "card": True, "url": c["img"], "alt": (_alt(c) or t), "title": t,
                                "text": has, "before": False, "after": has, "group": group,
                                "award": bool(b.get("award") or (c.get("crop") or {}).get("kind") == "badge" or _is_award_url(c["img"]))})
        elif b.get("kind") == "section":
            s = b.get("section") or {}
            ov = (s.get("text_overlay") or {}).get("pc") in ("left", "right")
            t = _first(s.get("text") or "")
            has = bool((s.get("text") or "").strip())
            um = usable_media(s)
            # 탭 · 캐러셀: 제목(## 줄)이 그림 수만큼 있으면 그림마다 제목이 따로다 (TX2522DT5G Power motion / TurboDrum / JetSpray)
            heads = [_first(ln) for ln in (s.get("text") or "").split("\n") if ln.lstrip().startswith("#")]
            per = len(um) >= 2 and len(heads) >= len(um)
            for i, m in enumerate(um):
                if m.get("type") == "video":
                    continue
                u = best_image_url(m)
                # 그릴 때 모바일 그림으로 바꾸는 섹션 (render_html.prefer_mobile_media — 글이 PC 그림 위에 떠 있던 섹션)
                if ov and m.get("mobile_url") and (m.get("crop") or {}).get("kind") != "badge":
                    u = m["mobile_url"]
                if u:
                    # 섹션 글은 그림 위 — 앞 블록 그림과 이 섹션 첫 그림 사이에 글이 낀다
                    out.append({"b": bi, "i": i, "card": False, "url": u, "alt": _alt(m), "title": heads[i] if per else t,
                                "text": has, "before": has, "after": False, "group": group, "media": m,
                                "award": bool(b.get("award") or _is_award_media(m))})
    return out


def _filled(b: dict) -> bool:
    """사이에 끼면 연속을 끊는 블록인가 (글 · 그림 · 표가 있음)"""
    k = b.get("kind")
    if k == "section":
        s = b.get("section") or {}
        return bool((s.get("text") or "").strip() or usable_media(s) or s.get("specs"))
    if k == "card_row":
        return bool(b.get("cards"))
    return k not in ("divider", None)


def adjacent(blocks: list, A: dict, B: dict) -> bool:
    """A 바로 다음 그림이 B 일 때, 결과물에서 둘 사이에 글 · 그림 · 표가 없는가
    (같은 블록 = 이어짐 · 다른 블록 = 사이 블록이 비었고, A 아래 카드 글 · B 위 섹션 글이 없음)"""
    if A["b"] == B["b"]:
        return True
    return not A["after"] and not B["before"] and not any(_filled(blocks[k]) for k in range(A["b"] + 1, B["b"]))


def same_feature(A: dict, B: dict) -> bool:
    """같은 feature — 제목이 같거나 한쪽에 없고, 그림 설명(alt)도 서로 다르지 않음.
    설명이 다르면(RV10VHP4B 적층 「type A」 / 「type B」) 한쪽에 글이 없어도 다른 내용이다"""
    if A["alt"] and B["alt"] and A["alt"] != B["alt"]:
        return False
    return not A["title"] or not B["title"] or A["title"] == B["title"]


def _device_pick(A: dict, B: dict):
    """PC · 모바일 관계로 보이는 두 그림이면 매체 설정(image_prefer)에 맞는 쪽 (아니면 None)"""
    try:
        import media_pair as P
        from . import model as _m
    except Exception:   # pragma: no cover
        return None
    da, db = P.device_of(A["url"]), P.device_of(B["url"])
    if not da or not db or da == db or P.name_score(A["url"], B["url"]) < P.NAME_MIN:
        return None
    want = "pc" if _m._IMAGE_PREFER == "pc" else "mobile"
    return A if da == want else B


def _load(urls: list, fetch, budget_s: float) -> dict:
    t0, pics = time.time(), {}

    def one(u):
        if time.time() - t0 > budget_s:
            return u, None
        try:
            return u, Pic(u, fetch(u))
        except Exception:
            return u, None
    with ThreadPoolExecutor(6) as ex:
        for u, p in ex.map(one, urls):
            if p is not None:
                pics[u] = p
    return pics


def audit(blocks: list, fetch=None, budget_s: float = FETCH_BUDGET_S) -> tuple:
    """블록 → (고친 블록, 보고). 보고: removed[] · flags[] · stats{}"""
    fetch = fetch or fetch_bytes
    S = slots(blocks)[:MAX_IMAGES]
    pics = _load(list(dict.fromkeys(x["url"] for x in S)), fetch, budget_s)
    rep = {"images": len(S), "checked": sum(1 for x in S if x["url"] in pics), "removed": [], "flags": [], "pairs": []}
    drop = set()          # (블록 번호, 그 안 번호)
    drop_blocks = set()

    def remove(x, why, keep=None, **ev):
        if (x["b"], x["i"]) in drop:
            return
        drop.add((x["b"], x["i"]))
        rep["removed"].append({"url": x["url"], "why": why, **({"keep": keep["url"]} if keep else {}), **ev})

    # ② 빈 검은 상자
    for x in S:
        p = pics.get(x["url"])
        if p and p.black >= BLACK_BOX:
            remove(x, "black", black=round(p.black, 2))

    # ① 연속으로 붙은 같은 그림
    last = None
    for x in S:
        if (x["b"], x["i"]) in drop:
            continue                      # 뺀 그림은 결과물에 없다 — 앞뒤가 이어진다
        if x["url"] not in pics:
            last = None                   # 못 받은 그림 — 비교할 수 없으니 연속을 끊는다
            continue
        A = last
        last = x
        if A is None or not adjacent(blocks, A, x):
            continue
        if A["award"] and x["award"]:
            continue                      # 수상 배지끼리 — 분야가 달라 LG 가 일부러 나란히 둔 것 (지우지도 표시하지도 않음)
        same, ev = same_picture(pics[A["url"]], pics[x["url"]])
        if not same:
            continue
        rep["pairs"].append({"a": A["url"], "b": x["url"], **ev})
        if same_feature(A, x):
            keep = _device_pick(A, x)
            if keep is None:              # 글이 없는 쪽을 뺀다 · 둘 다 같으면 뒤쪽
                keep = x if (A["b"] != x["b"] and x["text"] and not A["text"]) else A
            gone = x if keep is A else A
            remove(gone, "repeat", keep=keep, **ev)
            last = keep
        elif A["group"] == x["group"]:
            # 같은 캐러셀 · 카드 줄의 비슷한 슬라이드 (A/B 처럼 내용이 다름) — 지우지 않음
            rep["flags"].append({"code": "similar", "a": A["url"], "b": x["url"], **ev})
        else:
            # 다른 feature 가 같은 그림으로 이어짐 — 사람이 판단
            rep["flags"].append({"code": "adjacent", "a": A["url"], "b": x["url"], **ev})

    # ③ 작은 그림만 있고 글이 없는 섹션 · 카드 줄 (RV10VHP4B 설명서 · 사용 설명 아이콘 카드 줄)
    by_block = {}
    for x in S:
        by_block.setdefault(x["b"], []).append(x)
    for bi, xs in by_block.items():
        b = blocks[bi]
        if b.get("award") or b.get("kv"):
            continue
        if b.get("kind") == "section":
            if ((b.get("section") or {}).get("text") or "").strip():
                continue
        elif b.get("kind") != "card_row" or any(x.get("text") for x in xs):
            continue
        left = [x for x in xs if (x["b"], x["i"]) not in drop]
        if not left or any(x["url"] not in pics or pics[x["url"]].w >= SMALL_PX for x in left):
            continue
        if all(_ICON_NAME.search(x["alt"] + " " + x["url"].rsplit("/", 1)[-1]) for x in left):
            for x in left:
                remove(x, "icon_only", width=pics[x["url"]].w)
        else:
            rep["flags"].append({"code": "small", "urls": [x["url"] for x in left]})

    # 글 정리가 애매했던 섹션 (pdp_clean ⑤ 탭 글) — 그대로 두고 표시만
    for b in blocks:
        if b.get("kind") == "section" and (b.get("section") or {}).get("_review") == "tabs":
            rep["flags"].append({"code": "tabs", "order": (b.get("section") or {}).get("order")})

    # 고친 블록
    out = []
    for bi, b in enumerate(blocks):
        gone = {i for (bb, i) in drop if bb == bi}
        if not gone:
            out.append(b)
            continue
        if b.get("kind") == "card_row":
            cards = [c for i, c in enumerate(b.get("cards") or []) if i not in gone]
            if not cards:
                drop_blocks.add(bi)
                continue
            out.append(dict(b, cards=cards, cols=min(int(b.get("cols") or len(cards)), len(cards))))
        else:
            s = b["section"]
            um = usable_media(s)
            dead = {id(um[i]) for i in gone if i < len(um)}
            media = [m for m in s.get("media") or [] if id(m) not in dead]
            s2 = dict(s, media=media)
            if not usable_media(s2) and not (s2.get("text") or "").strip():
                drop_blocks.add(bi)
                continue
            out.append(dict(b, section=s2))
    rep["stats"] = {
        "removed": len(rep["removed"]),
        "repeat": sum(1 for r in rep["removed"] if r["why"] == "repeat"),
        "black": sum(1 for r in rep["removed"] if r["why"] == "black"),
        "icon_only": sum(1 for r in rep["removed"] if r["why"] == "icon_only"),
        "blocks_dropped": len(drop_blocks),
        "review": len(rep["flags"]),
    }
    return out, rep
