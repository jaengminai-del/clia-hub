# -*- coding: utf-8 -*-
"""
pdp_clean.py — 미러 섹션 정리 세 가지 (2026-12-14, 재영 선임 피드백 · 장혁님 OK)

  ① PC · 모바일 짝 묶기 — 한 섹션의 「PC 만 있는 그림 + 모바일 전용 그림」 을 media_pair 로 다시 짝 짓는다 (같은 그림 두 장 방지)
  ② LG 구독(LG Subscribe) 홍보 블록 빼기 — 로고 · LG has Everything · 방문 케어 · 「LG Subscribe คืออะไร?」 안내 · 구독 디스클레이머
     근거: 그림 주소가 구독 공용 폴더(/subscribe-feature-card/ · /lge/<cc>/subscribe/ · lg-subscribe-…)이거나,
           글에 「LG Subscribe」 가 있다. TV 의 「free-subscription」(무료 채널 기능)은 제품 기능이라 남긴다.
  ③ 연속으로 붙은 같은 그림만 하나로 — 바로 앞 그림과 이름 열쇠가 같고 같은 feature 일 때만 (2026-12-14 정정: 예전엔
     앞 섹션 어디서든 쓴 그림을 뺐다 → 다른 feature 에서 다시 쓴 그림까지 빠졌다. 운영 AEM 299개 중 32개 제품 58장)
     (건조기 RV10VHP4B 스웨터 사진이 다른 섹션에 또 붙은 것은 aem_model_sl 의 「화면에 안 나오는 키 안 가져오기」 가 막는다)
  ④ 영상 · 캐러셀 조작 글자 빼기 — 「ก่อนหน้า」 · 「วิดีโอหยุดชั่วคราว」 · Play video 처럼 줄 전체가 버튼 글자인 줄 (2026-12-14 추가)
  ⑤ 탭 이름이 맨 위에 몰린 글 (ST0036 탭) — 「## 탭1 / ## 탭2 / ## 탭3 / 내용…」:
     바로 아래 탭 내용 섹션이 같은 글을 이미 가지면 이 소개 섹션을 빼고, 아니면 내용 줄 수가 탭 수로 나누어떨어질 때 탭마다 나눠 붙인다.
     나누어떨어지지 않으면 그대로 두고 「_review: tabs」 — 벌크 Review 에 표시된다 (content_gen/image_audit)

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
    own = (s.get("text") or "") + " " + " ".join(r.get("text") or "" for r in s.get("text_roles") or [] if r.get("role") != "disclaimer")
    if SUBSCRIBE_TEXT.search(own):
        return True
    # 각주에만 구독 글이 있으면: 제품 그림이나 글이 있는 섹션은 제품 섹션이다 — 구독 각주만 뺀다 (_drop_subscribe_notes).
    #   예전엔 섹션째 빼서 WT1410NHEG 의 맨 위 대표 그림 · 문구, AS60GHWG0 의 공기 정화 섹션이 PDP 에서 없어졌다 (2026-12-24)
    notes = " ".join(_notes(s))
    return not urls and not own.strip() and bool(SUBSCRIBE_TEXT.search(notes))


def _notes(s: dict) -> list:
    return list(s.get("disclaimers") or []) + [r.get("text") or "" for r in s.get("text_roles") or [] if r.get("role") == "disclaimer"]


def _drop_subscribe_notes(s: dict) -> dict:
    """제품 섹션에 붙은 구독 각주만 뺀다 (다른 각주 · 글 · 그림은 그대로)."""
    if s.get("specs") or not any(SUBSCRIBE_TEXT.search(d) for d in _notes(s)):
        return s
    out = dict(s)
    if s.get("disclaimers"):
        out["disclaimers"] = [d for d in s["disclaimers"] if not SUBSCRIBE_TEXT.search(d)]
    if s.get("text_roles") is not None:
        out["text_roles"] = [r for r in s["text_roles"] if r.get("role") != "disclaimer" or not SUBSCRIBE_TEXT.search(r.get("text") or "")]
    return out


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
        out.append(_drop_subscribe_notes(s))
    return out, n


def _keys(m: dict) -> set:
    return {P.picture_key(m[k]) for k in ("pc_url", "mobile_url", "unified_url") if m.get(k)}


def _alt(m: dict) -> str:
    return re.sub(r"\s+", " ", str(m.get("alt") or "")).strip().lower()


def _prefer(a: dict, b: dict):
    """PC · 모바일 관계로 보이는 두 그림이면 매체 설정(image_prefer)에 맞는 쪽을 남긴다 → 남길 쪽 (아니면 None)"""
    ua = a.get("pc_url") or a.get("mobile_url") or a.get("unified_url") or ""
    ub = b.get("pc_url") or b.get("mobile_url") or b.get("unified_url") or ""
    da, db = P.device_of(ua), P.device_of(ub)
    if not da or not db or da == db or P.name_score(ua, ub) < P.NAME_MIN:
        return None
    try:
        from content_gen import model as _m
        want = _m._IMAGE_PREFER
    except Exception:   # pragma: no cover
        want = "mobile"
    want = "pc" if want == "pc" else "mobile"
    return a if da == want else b


def drop_repeats(sections: list):
    """③ 연속으로 붙은 같은 그림만 하나로 (2026-12-14 장혁님 정정 — 떨어져 있거나 다른 feature 에서 다시 쓴 그림은 LG 의도일 수 있어 남긴다).
    자동으로 빼는 것: 바로 앞 그림(사이에 다른 그림 · 글 · 표 없음 — 섹션 글은 그림 위에 오므로 글이 있는 섹션의 첫 그림은
    앞 그림과 이어지지 않는다)과 이름 열쇠(picture_key)가 같고 그림 설명(alt)이 서로 다르지 않은 그림 → 뒤쪽을 뺀다
    (같은 섹션 · 또는 글이 없는 뒤 섹션 = 같은 feature).
    PC · 모바일 관계로 보이면 매체 설정(image_prefer)을 따른다. 그림이 이름만 다른 경우는 그릴 때 그림 비교(content_gen/image_audit)가 본다.
    → (섹션, 뺀 그림 수)"""
    out = [dict(s, media=list(s.get("media") or [])) if s.get("media") else s for s in sections]
    n, last = 0, None       # last: (섹션 번호, 그림)
    for si, s in enumerate(out):
        media = s.get("media") or []
        if s.get("specs") or not media:
            if (s.get("text") or "").strip() or s.get("specs"):
                last = None   # 글만 있는 섹션 · 표가 사이에 있으면 연속이 아니다
            continue
        i = 0
        while i < len(media):
            m = media[i]
            if m.get("type") == "video":
                last = None
                i += 1
                continue
            if last and last[0] != si and (s.get("text") or "").strip():
                last = None       # 이 섹션 글이 그림 위에 온다 — 앞 그림과 사이에 글이 낀다
            if last and (_keys(m) & _keys(last[1])):
                pi, pm = last
                aa, ab = _alt(pm), _alt(m)
                if not (aa and ab and aa != ab):      # 그림 설명이 다르면 다른 내용 (적층 type A / type B)
                    keep = _prefer(pm, m)
                    if keep is None:
                        keep = pm   # 뒤쪽을 뺀다 (다른 섹션이면 뒤 섹션은 글이 없는 쪽)
                    if keep is m:
                        out[pi]["media"].remove(pm)
                        last = (si, m)
                        if pi != si:      # 같은 섹션이면 앞 그림이 빠져 m 이 한 칸 당겨졌다
                            i += 1
                    else:
                        media.pop(i)
                    n += 1
                    continue
            last = (si, m)
            i += 1
    # 그림도 글도 없어진 섹션은 뺀다
    res = [s for s, o in zip(out, sections) if s.get("specs") or s.get("media") or (s.get("text") or "").strip() or not o.get("media")]
    return res, n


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


# 줄 전체가 영상 · 캐러셀 버튼 글자 (스크린 리더용) — 운영 미러 TH 51개 제품 「ก่อนหน้า」+「วิดีโอหยุดชั่วคราว」, SG 「Play video」·「Pause video」
CONTROL_LINES = {
    "previous", "next", "play", "pause", "play video", "pause video", "video paused", "video playing", "stop video",
    "ก่อนหน้า", "ถัดไป", "เล่น", "หยุดชั่วคราว", "วิดีโอหยุดชั่วคราว", "วิดีโอกำลังเล่น", "เล่นวิดีโอ", "หยุดวิดีโอ",
    "zurück", "weiter", "video abspielen", "video pausieren",
}
_HEAD = re.compile(r"^#{1,6}\s*")


def _plain(t: str) -> str:
    return re.sub(r"[\s\u200b\u00a0]+", " ", _HEAD.sub("", str(t or "").strip())).strip().lower()


def is_control(t: str) -> bool:
    return _plain(t) in CONTROL_LINES


def drop_controls(sections: list):
    """④ 버튼 글자 줄 빼기 (text · text_roles 둘 다). → (섹션, 뺀 줄 수)"""
    out, n = [], 0
    for s in sections:
        lines = (s.get("text") or "").split("\n")
        keep = [l for l in lines if not (l.strip() and is_control(l))]
        roles = s.get("text_roles")
        keep_roles = [r for r in roles if not is_control(r.get("text"))] if roles is not None else None
        gone = len(lines) - len(keep) + ((len(roles) - len(keep_roles)) if roles is not None else 0)
        if gone:
            n += len(lines) - len(keep)
            s = dict(s, text="\n".join(keep).strip("\n"), _controls=True, **({"text_roles": keep_roles} if roles is not None else {}))
        out.append(s)
    return out, n


def fix_tabs(sections: list):
    """⑤ 맨 위에 몰린 탭 이름 정리. → (섹션, 고친 수, Review 수)"""
    out, fixed, review, eyebrow = [], 0, 0, {}
    for i, s in enumerate(sections):
        if id(s) in eyebrow:   # 위 소개 섹션에서 옮긴 탭 이름 — 탭 내용 위 작은 이름으로
            name = eyebrow.pop(id(s))
            s = dict(s, text=name + "\n" + (s.get("text") or ""),
                     **({"text_roles": [{"role": "eyebrow", "text": name}] + list(s["text_roles"])} if s.get("text_roles") is not None else {}))
        lines = [l.strip() for l in (s.get("text") or "").split("\n") if l.strip()]
        k = 0
        while k < len(lines) and _HEAD.match(lines[k]):
            k += 1
        body = lines[k:]
        if k < 2 or not body or any(_HEAD.match(l) for l in body):
            out.append(s)
            continue
        cid = s.get("component_id")
        nxt = [x for x in sections[i + 1:i + 1 + k] if cid and x.get("component_id") == cid]
        # 탭 UI 인 근거가 있을 때만: 탭 컴포넌트(ST0036) · 버튼 글자가 섞여 있었음 · 아래가 탭 내용 섹션
        #   (목록형 제목 · FAQ · 스펙 표 머리처럼 제목만 여러 줄인 섹션은 건드리지 않는다)
        if not (cid == "ST0036" or s.get("_controls") or any(x.get("layout_type") == "tab_content" for x in nxt)):
            out.append(s)
            continue
        below = " ".join(_plain(x.get("text")) for x in nxt)
        if nxt and all(_plain(l) in below for l in body):
            # 아래 탭 내용 섹션들이 같은 글을 가진다 — 소개 섹션의 글은 반복 (TX2522DT5G · 50NU855BPSA). 그림이 있으면 그림만 남긴다.
            # 탭 이름은 탭 내용 섹션 위 작은 이름으로 옮긴다 (탭 수와 내용 섹션 수가 같을 때)
            fixed += 1
            if len(nxt) == k:
                for t, x in enumerate(nxt):
                    eyebrow[id(x)] = _HEAD.sub("", lines[t]).strip()
            if s.get("media"):
                out.append(dict(s, text="", text_roles=[]))
            continue
        if len(body) % k:
            review += 1
            out.append(dict(s, _review="tabs"))
            continue
        per, text, roles = len(body) // k, [], []
        for t in range(k):
            chunk = body[t * per:(t + 1) * per]
            text += [lines[t]] + chunk
            name = _HEAD.sub("", lines[t]).strip()
            if per == 1:
                roles += [{"role": "headline", "text": name}, {"role": "body", "text": chunk[0]}]
            else:
                roles += [{"role": "eyebrow", "text": name}, {"role": "headline", "text": chunk[0]}] + [{"role": "body", "text": c} for c in chunk[1:]]
        fixed += 1
        s2 = dict(s, text="\n".join(text))
        if s.get("text_roles") is not None:
            s2["text_roles"] = roles + [r for r in s["text_roles"] if r.get("role") == "disclaimer"]
        out.append(s2)
    return out, fixed, review


# ⑥ lg.com 자료의 찌꺼기 글 (2026-12-29 태국 벌크 — 사람이 하나씩 지우던 것): 스펙 이름 앞 '$ ' · 채우지 않은 금액 '$XXX' · 페이지 데이터 참조 '$10a'
_REF_LINE = re.compile(r"^\s*\$(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])[0-9a-f]{3,4}\s*$")
_NO_AMOUNT = re.compile(r"\s*\(\s*มูลค่า\s*\$X{2,}\s*\)|\s*มูลค่า\s*\$X{2,}(?![A-Za-z0-9])")


def _junk_text(t: str) -> str:
    if "$" not in (t or ""):
        return t
    return "\n".join(_NO_AMOUNT.sub("", l) for l in t.split("\n") if not _REF_LINE.match(l))


def drop_junk(sections: list) -> list:
    """그릴 때만 (미러는 그대로). 스펙은 이름에 '$ ' 가 붙은 행만 이름 · 값에서 뗀다 — 값만 '$ 100' 이면 금액일 수 있다 (bulk-jobs.js sameRow 와 같은 규칙)."""
    out = []
    for s in sections:
        ls = [l.strip() for l in (s.get("text") or "").split("\n") if l.strip()]
        if len(ls) > 1 and _plain(ls[0]) == "ซื้อโดยตรง" and all(re.match(r"\$ +\S+$", l) for l in ls[1:]) and not (s.get("media") or s.get("specs") or s.get("cards")):
            continue   # lg.com 구매 상자 (「ซื้อโดยตรง / $ 모델명」, FB1209S5M)
        s = dict(s)
        for k in ("text", "heading", "group_heading"):
            if s.get(k):
                s[k] = _junk_text(s[k])
        for k in ("text_roles", "cards"):
            if s.get(k):
                s[k] = [x if not isinstance(x, dict) or "$" not in (x.get("text") or "") else dict(x, text=_junk_text(x["text"])) for x in s[k]]
                if k == "text_roles":
                    s[k] = [x for x in s[k] if (x.get("text") or "").strip()]
        if s.get("disclaimers"):
            s["disclaimers"] = [d for d in (_junk_text(d) for d in s["disclaimers"]) if d.strip()]
        if s.get("specs"):
            cut = lambda v: re.sub(r"^\s*\$ +", "", str(v or ""))
            s["specs"] = [dict(p, label=cut(p.get("label")), value=cut(p.get("value"))) if re.match(r"\s*\$ +\S", str(p.get("label") or "")) else p for p in s["specs"]]
        out.append(s)
    return out


def drop_repeat_heads(sections: list, drawn=lambda s: True) -> list:
    """⑦ 같은 제목이 이어서 두 번 (2026-12-29, 태국 304개 중 31개): 글은 한 번씩 다 남기고 반복만 뺀다. 카드 행으로 묶은 뒤에 부른다.
      · 제목만 있는 글 섹션: 바로 다음 섹션이 그 제목으로 시작하면 뺀다
      · 카드 행 대제목: 바로 앞에 보인 큰 제목과 같으면 뺀다
      · 앞 섹션과 글이 모두 같은 그림 섹션: 그림만 남긴다
    drawn: 이 매체가 그리는 섹션인가 — 그리지 않는 섹션(eBay 의 글만 있는 섹션)이 가진 제목은 보인 것으로 치지 않는다"""
    lines = lambda s: [_plain(l) for l in (s.get("text") or "").split("\n") if _plain(l)]
    row = lambda s: s.get("layout_type") == "card_row"
    bare = lambda s: not (s.get("specs") or s.get("media") or s.get("cards") or s.get("disclaimers") or s.get("bundle_item"))
    disc = lambda s: isinstance(s.get("order"), str) and "disclaimer" in s["order"]
    top = lambda s: (lines({"text": s.get("heading")}) if row(s) else lines(s))[:1]

    def head(s):   # 이 섹션이 마지막에 보여 준 큰 제목
        src = (s.get("heading") if row(s) else s.get("text")) or ""
        hs = [_plain(l) for l in src.split("\n") if (row(s) or _HEAD.match(l.strip())) and _plain(l)]
        return (hs[:1] if row(s) else hs[-1:]) or [""]
    out, last = [], ""
    for i, s in enumerate(sections):
        nx = sections[i + 1] if i + 1 < len(sections) else None
        ls = lines(s)
        if len(ls) == 1 and _HEAD.match((s.get("text") or "").strip()) and bare(s) and nx is not None and not disc(s) and not nx.get("specs") and top(nx) == ls:
            continue
        if not drawn(s):
            out.append(s)
            continue
        if row(s) and s.get("heading") and last and head(s)[0] == last:
            s = dict(s, heading="")
        elif out and s.get("media") and ls and not s.get("specs") and not disc(s) and lines(out[-1]) == ls and out[-1].get("media") and drawn(out[-1]) and not s.get("disclaimers"):
            s = dict(s, text="", text_roles=[])
        if disc(s) or s.get("specs"):
            last = ""
        else:
            last = head(s)[0] or last
        out.append(s)
    return out


def clean_sections(sections: list, same=None):
    """① 짝 → ② 구독 → ③ 반복 그림 → ④ 버튼 글자 → ⑤ 탭 글. → (섹션, 통계)."""
    secs, joined, left = pair_sections(list(sections or []), same=same)
    secs, sub = drop_subscribe(secs)
    secs, rep = drop_repeats(secs)
    secs, ctl = drop_controls(secs)
    secs, tabs, tabs_review = fix_tabs(secs)
    return secs, {"paired": joined, "pair_suspects_left": left, "subscribe_dropped": sub, "repeat_images_dropped": rep,
                  "control_lines_dropped": ctl, "tabs_fixed": tabs, "tabs_review": tabs_review}
