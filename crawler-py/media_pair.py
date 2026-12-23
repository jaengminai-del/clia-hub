# -*- coding: utf-8 -*-
"""
media_pair.py — PC · 모바일 이미지 짝 찾기 (2026-12-14, 한 곳에 모은 규칙)

왜: 짝을 파일 이름 끝(-d/-m/-desktop/-mobile …)으로만 찾아서, 이름이 조금만 달라도(AIDD-Dv2/AIDD-Mv2 · AllinOne-D2/-M2 ·
    SmartThinQ-D/SmartThinQ_M-V · Desktop-3/Mobile-3) 모바일 그림이 「모바일 전용」 으로 따로 들어가 같은 그림이 두 번 나왔다
    (운영 F2515RTGV · 재영 선임 피드백). 이름은 앞으로 더 다양해진다고 보고 근거를 여러 개 쓴다:
      ① AEM 데이터 구조 — 같은 객체 안의 PC 키(imageRef …)와 모바일 키(imageRefMobile …) = 짝 (aem_model_sl 이 씀, key_base)
      ② 이름 — 기기 토큰(desktop/mobile/pc/mo/d/m/dt/mb/web/app/sp …)이 앞 · 중간 · 끝 어디에 있든, 대소문자 · 숫자 · 버전이 붙어도
      ③ 이름 유사도 — 토큰이 거의 같고 숫자 토큰이 같으면
      ④ 그래도 남으면 그림 비교 — 작은 썸네일 dHash (모바일은 잘리거나 비율이 달라도: PC 가운데를 모바일 비율로 잘라서도 비교)
    한 섹션에 「PC 만 있는 그림 + 모바일 전용 그림」 이 같이 남으면 짝 의심으로 보고 ②→③→④ 로 다시 검사한다 (pair_media).

JS 쪽 같은 규칙: shared/media-pair.js (lg-visibility · server.js · shopee-lazada-pdp). 두 구현은
tests/fixtures/media-pair-cases.json 의 같은 사례로 함께 시험한다 — 한쪽을 바꾸면 그 파일과 다른 쪽도 고친다.

  device_of(url)            → "pc" | "mobile" | ""
  stem(url)                 → 비교용 이름 (기기 토큰 · 버전 · 크기 · 확장자 뺌)
  key_base(key)             → AEM 키의 기기 없는 이름 (imageRefMobile → imageref)
  pair_media(media, same=)  → (짝 지은 media, 남은 의심 수)   same(pc, mobile) → 그림 거리 | None
  picture_distance(a, b, fetch) → 두 그림의 dHash 거리 (fetch(url) → bytes)
"""
from __future__ import annotations

import difflib
import io
import re

_EXT = re.compile(r"\.(jpe?g|png|webp|gif|avif|svg|mp4|webm|mov)$", re.I)
# 기기 토큰 (이름 안 어디든). 글자 뒤에 붙은 숫자 · 버전은 따로 떼어 남긴다 (Dv2 → d + v2, D09 → d + 09)
_PC = ("desktop", "desk", "dsk", "dt", "pc", "web", "d")
_MO = ("mobile", "moblie", "mobil", "mobi", "mob", "mo", "mb", "m", "sp", "app")
_DEV_TOKEN = re.compile(r"^(desktop|desk|dsk|dt|pc|web|d|mobile|moblie|mobil|mobi|mob|mo|mb|m|sp|app)(v+\d{0,3}|\d{1,4})?$")
_LONG_DEV = ("desktop", "desk", "mobile", "moblie", "mobil", "mobi")
# 짝을 볼 때 무시하는 꼬리표: 버전(v · v2 · ver2) · 고친 판(new · final · vf · edit · re) · 크기(1600 · 1280x720) · 썸네일
_NOISE = re.compile(r"^(v|v\d+|ver\d*|new|final|vf|edit|re|copy|thumbnail|thumb|\d{3,4}x\d{3,4}|\d{3,4}w|\d{4})$")
_SEP = re.compile(r"[-_ .()+,~]+")
_PATH_DEV = re.compile(r"/(desktop|pc|d|dt|web|mobile|mo|m|mob|sp)/", re.I)


def _name(u: str) -> str:
    f = str(u or "").split("?")[0].split("#")[0].rstrip("/").rsplit("/", 1)[-1].lower()
    return _EXT.sub("", f)


def _tokens(u: str):
    """→ [(토큰, 기기 "pc"/"mobile"/"")] — 글자+숫자 기기 토큰은 (기기, 숫자 토큰) 둘로."""
    out = []
    for t in _SEP.split(_name(u)):
        if not t:
            continue
        m = _DEV_TOKEN.match(t)
        if m:
            dev = "pc" if m.group(1) in _PC else "mobile"
            out.append(("", dev))
            suf = m.group(2) or ""
            # 긴 기기 낱말에 붙은 꼬리(desktopvv · mobile_v · desktop1111/mobile2222)는 버전 찌꺼기 — 버린다.
            # 한 글자 기기 토큰에 붙은 숫자(D2 · M2 · d1 · Dv2 → 2)는 그림 번호일 수 있어 남긴다
            if suf and m.group(1) not in _LONG_DEV:
                suf = suf.lstrip("v")
                if suf:
                    out.append((suf, ""))
            continue
        out.append((t, ""))
    return out


def device_of(u: str) -> str:
    """파일 이름의 기기 토큰 (한쪽만 있을 때) → 없으면 폴더 이름 (/desktop/ · /mobile/). 애매하면 ''."""
    devs = {d for _, d in _tokens(u) if d}
    if len(devs) == 1:
        return devs.pop()
    if not devs:
        m = _PATH_DEV.findall(str(u or "").split("?")[0].lower())
        if m:
            return "pc" if m[-1] in ("desktop", "pc", "d", "dt", "web") else "mobile"
    return ""


def stem(u: str) -> str:
    """비교용 이름 — 기기 토큰 · 버전 · 크기 · 확장자를 뺀 파일 이름 토큰 (소문자, '-' 로 이음)."""
    toks = [t for t, d in _tokens(u) if not d and t and not _NOISE.match(t)]
    return "-".join(toks) or _name(u)


def picture_key(u: str) -> str:
    """같은 그림 판정 열쇠 (섹션을 넘어 비교할 때): 폴더(기기 폴더 /desktop/ · /mobile/ 등은 뺌) + stem.
    'Desktop-3.jpg' 처럼 이름만으로는 흔한 그림이 다른 제품 폴더의 다른 그림과 섞이지 않게."""
    path = str(u or "").split("?")[0].split("#")[0].lower()
    path = re.sub(r"^https?://[^/]+", "", path)
    folder = "/".join(p for p in path.rsplit("/", 1)[0].split("/") if p and not _DEV_TOKEN.match(p))
    return folder + "/" + stem(u)


def key_base(key: str) -> str:
    """AEM 키의 기기 없는 이름: imageRefMobile·imageRef → imageref, keyBenefitsFileRefMob·…Desk → keybenefitsfileref,
    mobileImageAddr·desktopImageAddr → imageaddr."""
    k = str(key or "").lower()
    return re.sub(r"(mobile|mob|desktop|desk|pc)", "", k)


def key_device(key: str) -> str:
    k = str(key or "").lower()
    if "tablet" in k:
        return "tablet"
    return "mobile" if re.search(r"mob", k) else "pc"


def _num_tokens(u: str):
    return [t for t, d in _tokens(u) if not d and t.isdigit()]


def name_score(a: str, b: str) -> float:
    """두 이름이 같은 그림의 PC · 모바일판일 가능성 (0~1). 같은 stem = 1."""
    sa, sb = stem(a), stem(b)
    if sa == sb:
        return 1.0
    na, nb = _num_tokens(a), _num_tokens(b)
    if na != nb:
        # 글자 토큰은 같고 번호가 맨 끝에서만 다른 것(magic-remote-d / magic-remote-m111 · …-Desktop / …-Mobile-01 ·
        # …-d-4 / …-m-41 · …-d_1 / …-m_3)은 「비슷함」 — 이름만으로는 짓지 않고 그림 비교로 확인한다.
        # 가운데 번호가 다르면(01-1 / 01-2 · 13-cloud / 15-cloud) 다른 그림
        wa = [t for t in sa.split("-") if not t.isdigit()]
        wb = [t for t in sb.split("-") if not t.isdigit()]
        ta, tb = sa.split("-"), sb.split("-")
        lead = lambda ts: ts[:max([i for i, t in enumerate(ts) if not t.isdigit()] + [-1]) + 1]
        if wa and wa == wb and lead(ta) == lead(tb):
            return NEAR
        return 0.0
    ta, tb = sa.split("-"), sb.split("-")
    # 한쪽 이름이 다른 쪽에 접두어만 더 붙은 것 (XD-TrueSteam_D_new / TrueSteam_M_new)
    if len(ta) != len(tb) and (ta[-len(tb):] == tb or tb[-len(ta):] == ta):
        return 0.9
    return difflib.SequenceMatcher(None, sa, sb).ratio()


NAME_MIN = 0.88     # 이 이상이면 이름만으로 짝
NEAR = 0.7          # 이름이 비슷함 — 그림 거리 HASH_NEAR 이하면 짝


def _pc_only(m: dict) -> bool:
    return (m.get("type") != "video" and bool(m.get("pc_url")) and not m.get("mobile_url")
            and device_of(m["pc_url"]) != "mobile")


def _mobile_only(m: dict) -> bool:
    """모바일 그림만 있는 항목 — pc_url 자리에도 모바일 주소가 들어 있다 (aem_model_sl 의 「모바일 전용」)."""
    mo = m.get("mobile_url") or ""
    return (m.get("type") != "video" and bool(mo) and (not m.get("pc_url") or m.get("pc_url") == mo)
            and device_of(mo) != "pc")


def suspects(media: list):
    """짝 의심: 같은 목록 안의 (PC만 있는 항목 index 들, 모바일 전용 index 들) — 둘 다 있을 때만 의미."""
    pcs = [i for i, m in enumerate(media) if _pc_only(m)]
    mos = [i for i, m in enumerate(media) if _mobile_only(m)]
    return (pcs, mos) if pcs and mos else ([], [])


def pair_media(media: list, same=None):
    """같은 섹션의 media 목록에서 PC만 · 모바일 전용으로 갈라진 같은 그림을 한 항목으로.
    same(pc_url, mobile_url) → 그림 거리(None = 모름) 를 주면 이름으로 못 찾은 나머지를 그림으로 비교한다.
    → (새 목록, 남은 의심 수). 원래 목록은 바꾸지 않는다."""
    media = [dict(m) for m in media or []]
    pcs, mos = suspects(media)
    if not pcs:
        return media, 0
    used_pc, drop = set(), set()

    def join(pi, mi):
        media[pi]["mobile_url"] = media[mi]["mobile_url"]
        if not media[pi].get("alt") and media[mi].get("alt"):
            media[pi]["alt"] = media[mi]["alt"]
        used_pc.add(pi); drop.add(mi)

    # ② · ③ 이름: 점수가 높은 짝부터 (1:1)
    cand = sorted(((name_score(media[p]["pc_url"], media[q]["mobile_url"]), p, q) for p in pcs for q in mos), reverse=True)
    for sc, p, q in cand:
        if sc < NAME_MIN:
            break
        if p in used_pc or q in drop:
            continue
        join(p, q)
    # ④ 그림 비교 (남은 것끼리): same(pc, mobile) → 거리(0~64, 못 받으면 None).
    #    이름이 비슷하면(NEAR 이상) HASH_NEAR 까지, 이름이 다르면 HASH_STRICT 까지만 (모바일판은 글 · 구도를 바꾸는 일이 많아
    #    그림 거리만으로는 같은 그림 · 다른 그림이 겹친다 — 실측 같은 그림 0~30, 다른 그림 8~38)
    if same is not None:
        for q in [q for q in mos if q not in drop]:
            best = None
            for p in [p for p in pcs if p not in used_pc]:
                try:
                    dist = same(media[p]["pc_url"], media[q]["mobile_url"])
                except Exception:
                    dist = None
                if dist is None:
                    continue
                lim = HASH_NEAR if name_score(media[p]["pc_url"], media[q]["mobile_url"]) >= NEAR else HASH_STRICT
                if dist <= lim and (best is None or dist < best[0]):
                    best = (dist, p)
            if best:
                join(best[1], q)
    left = min(len([p for p in pcs if p not in used_pc]), len([q for q in mos if q not in drop]))
    return [m for i, m in enumerate(media) if i not in drop], left


# ── 그림 비교 ───────────────────────────────────────────────────────
# dHash 64비트 중 다른 비트 수 상한. 실측 (운영 미러 25제품, 구조로 확인된 짝 75쌍 · 섞은 짝 75쌍, 2026-12-14):
#   같은 그림 PC·모바일 0~30 (중앙 12) · 다른 그림 8~38 (가장 작은 값 8, 그다음 13) → 이름 근거 없이는 6 이하만
HASH_STRICT = 6
HASH_NEAR = 14


def _dhash(img, w=9, h=8) -> int:
    g = img.convert("L").resize((w, h))
    px = list(g.getdata())
    bits = 0
    for y in range(h):
        for x in range(w - 1):
            bits = (bits << 1) | (px[y * w + x] > px[y * w + x + 1])
    return bits


def _crops(img, ratio: float):
    """img 에서 ratio(가로/세로) 비율로 다섯 자리(처음 · 1/4 · 가운데 · 3/4 · 끝) 자르기 — 모바일판은 PC 그림의 일부를 쓰는 일이 많다."""
    W, H = img.size
    out = [img]
    if W / H > ratio:          # 가로를 자른다
        cw = max(1, int(H * ratio))
        for x in (0, (W - cw) // 4, (W - cw) // 2, 3 * (W - cw) // 4, W - cw):
            out.append(img.crop((x, 0, x + cw, H)))
    elif W / H < ratio:        # 세로를 자른다
        ch = max(1, int(W / ratio))
        for y in (0, (H - ch) // 4, (H - ch) // 2, 3 * (H - ch) // 4, H - ch):
            out.append(img.crop((0, y, W, y + ch)))
    return out


def hash_distance(pc_bytes: bytes, mo_bytes: bytes) -> int:
    from PIL import Image
    a = Image.open(io.BytesIO(pc_bytes)); a.load()
    b = Image.open(io.BytesIO(mo_bytes)); b.load()
    hb = _dhash(b)
    best = 64
    for c in _crops(a, b.size[0] / max(1, b.size[1])):
        best = min(best, bin(_dhash(c) ^ hb).count("1"))
    # 모바일이 PC 를 위아래로 쌓은 판(글 + 그림)일 때: 모바일의 위 · 아래 절반과도
    W, H = b.size
    if H > W * 1.2:
        ha = _dhash(a)
        for part in (b.crop((0, 0, W, H // 2)), b.crop((0, H // 2, W, H))):
            for c in _crops(a, part.size[0] / max(1, part.size[1])):
                best = min(best, bin(_dhash(c) ^ _dhash(part)).count("1"))
        best = min(best, bin(ha ^ hb).count("1"))
    return best


def picture_distance(pc_url: str, mo_url: str, fetch):
    """fetch(url) → bytes. → 그림 거리 (0~64), 받지 못하면 None (짝 짓지 않음 — 그대로 둔다). pair_media 의 same 으로."""
    try:
        return hash_distance(fetch(pc_url), fetch(mo_url))
    except Exception:
        return None
