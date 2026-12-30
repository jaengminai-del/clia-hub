# -*- coding: utf-8 -*-
"""
model.py — [A] 공통 컨텐츠 모델 (1차 컨텐츠 생성)

크롤 결과(mirror.json)를 매체와 무관한 '블록' 목록으로 정리한다. 매체별 렌더러는 이 블록만 보고
매체 규격(media/<매체>/spec.json)에 맞춰 HTML·이미지를 만든다.

블록 종류
  {"kind": "spec_table", "section": s}                      라벨/값 스펙 표
  {"kind": "card_row", "component_id", "cols", "heading", "cards": [{"img", "text"}]}
  {"kind": "divider", "section": s}                          번들 PTO 구분 헤더 띠배너 (section.bundle_item)
                                                             같은 컴포넌트의 N열 카드 행 (닷컴 한 행 복원)
  {"kind": "section", "section": s, "kv": bool}             일반 섹션 (kv = 문서 최상단 히어로)

규칙(rules, 매체 spec.json)
  skip_layouts            제외할 layout_type (예: product_gallery)
  skip_disclaimer         디스클레이머 섹션 제외
  drop_text_only_sections 이미지 없는 텍스트-only 섹션 제외 (카드 행·스펙 표는 예외)
  max_card_columns        DOM 컬럼 수가 없을 때 카드 행 최대 열 수
  unify_awards            true면 수상·인증 배지(ST0053 또는 배지 파일명 이미지)를 작은 로고+텍스트 카드로 통일
  use_group_heading       true면 카드 묶음(item_group)의 대제목(group_heading)을 카드 행 제목으로 (F6)
  legacy_gallery_path_filter  true면 모든 섹션에 예전 규칙(주소에 /gallery/ 가 있으면 제외) — 되돌리기용.
                          기본(false): 컴포넌트 구조로 만든 섹션(component_id 있음)의 이미지는 LG.com 그 컴포넌트에
                          실제로 보이는 컨텐츠이므로 모두 쓴다 (독일 등은 기능 이미지도 DAM /gallery/ 폴더에 둠).
                          예전 Gemini 방식 섹션(component_id 없음)만 예전 규칙 유지 — 갤러리 썸네일 혼입 방지.
"""
import re

from make_mirror import _section_signature
import pdp_clean
from text_filters import spec_tab_label_only

try:
    from component_parser import AWARD_FILE_RE
except Exception:                       # 파서 구버전 폴백
    AWARD_FILE_RE = re.compile(r"badge|award(?![-_ ]?winning)|reddot|winner", re.I)

AWARD_IDS = {"ST0053"}                  # Award 컴포넌트 (수상·인증·보증 배지 슬라이드)


# 언론 시험·평가 인증(테스트 씰) 파일명 — 독일 등 매체 시험 결과 로고 (Testsiegel·Testurteil·Testsieger·Best Picks)
TEST_SEAL_RE = re.compile(r"test[-_ %20]*(siegel|urteil|sieger)|best[-_ %20]*picks?", re.I)


def _is_award_url(u: str) -> bool:
    path = (u or "").split("?")[0]
    name = path.rsplit("/", 1)[-1]
    # LG DAM 의 수상 폴더(…/awards/…) 이미지 = 수상·매체 평가 로고 (이미 크롤된 제품에도 적용)
    return bool(AWARD_FILE_RE.search(name) or TEST_SEAL_RE.search(name) or re.search(r"/awards?/", path, re.I))


def _is_award_media(m: dict) -> bool:
    """배지 이미지: 배지 파일명이거나, 크롤러가 수상 배너에서 배지 영역(crop kind=badge)을 찾은 이미지."""
    return (m.get("crop") or {}).get("kind") == "badge" or _is_award_url(best_image_url(m))

_VID_EXT = (".mp4", ".webm", ".mov")
# 갤러리 썸네일 렌디션·탭 ON/OFF 상태 이미지 — 컨텐츠화 금지
_THUMB_RE = re.compile(r"thum-\d+x\d+", re.I)
_LEGACY_GALLERY_RE = re.compile(r"/gallery/", re.I)
_ONOFF_RE = re.compile(r"[_-](on|off)\.(png|jpe?g)$", re.I)


_IMAGE_PREFER = "mobile"


def set_image_prefer(prefer: str) -> None:
    """매체 규격 rules.image_prefer ("mobile" | "pc") 를 적용한다 — content_gen.generate 가 렌더 전에 부른다.
    원본 CLIA(2026-11-09)는 eBay·Shopee/Lazada 모두 모바일 우선, TH 배치(Shopee/Lazada Live 결과)는 PC 우선으로
    만들어져 있어, 두 저장소를 합칠 때 매체별로 고를 수 있게 했다 (media/<medium>/spec.json rules.image_prefer)."""
    global _IMAGE_PREFER
    _IMAGE_PREFER = "pc" if str(prefer or "").strip().lower() == "pc" else "mobile"


def best_image_url(media: dict) -> str:
    """미디어 객체에서 최적 이미지 URL — 기본은 모바일 우선 (2026-11-09, 사용자 결정: eBay·Shopee/Lazada 는 모바일 환경 기준).
    예외: PC 이미지 기준으로 계산된 자르기(crop: 수상 배지·PC 빈 영역)가 붙어 있고 모바일로 바꾸지 않은 이미지는 PC 유지
    (자르기 좌표가 PC 이미지 픽셀 기준). Amazon 은 별도 선택(content_gen/amazon/features._best_url, PC·모바일 자동 선택).
    rules.image_prefer = "pc" 인 매체는 PC 우선 (set_image_prefer)."""
    pc, mob = media.get("pc_url") or "", media.get("mobile_url") or ""
    if _IMAGE_PREFER == "pc" or (media.get("crop") and not media.get("use_mobile")):
        return pc or media.get("unified_url") or mob
    return mob or pc or media.get("unified_url") or ""


def usable_media(section: dict) -> list:
    """컨텐츠로 쓸 미디어만: 아이콘/갤러리/탭상태/비디오 제외."""
    out = []
    for m in section.get("media", []):
        u = best_image_url(m)
        low = u.lower().split("?")[0]
        if not u or m.get("role") == "icon" or low.endswith(_VID_EXT):
            continue
        if _THUMB_RE.search(u) or _ONOFF_RE.search(low):
            continue
        out.append(m)
    return out


def is_disclaimer(section: dict) -> bool:
    order = section.get("order")
    return isinstance(order, str) and "disclaimer" in order


def _cardish(section: dict) -> bool:
    # 카드 그리드형 컴포넌트: N열 그리드 + Key Benefit Summary(icon_grid, ST0027 등
    # column-N 클래스 없이 swiper로 N열 구현하는 컴포넌트)
    # + item_group: 파서가 항목(캐러셀 슬라이드/카드) 단위로 쪼갠 섹션 —
    #   닷컴에서 한 화면에 나란히 보이므로 한 행 카드로 되돌린다.
    lt = section.get("layout_type") or ""
    return lt.startswith("grid_") or lt == "icon_grid" or bool(section.get("item_group"))


def _dedupe(sections: list) -> list:
    """이미지·텍스트가 모두 같은 섹션은 한 번만 (캐러셀 루프 복제 슬라이드 등)."""
    seen, out = set(), []
    for s in sections:
        sig = _section_signature(s)
        if (sig[0] or sig[1] or sig[2]) and sig in seen:
            continue
        seen.add(sig)
        out.append(s)
    return out


def _unused_text(s: dict, cards: list, heading: str) -> bool:
    """그림 없는 섹션의 글 가운데 카드 · 대제목 어디에도 없는 줄이 있는가 (있으면 버리면 안 된다)."""
    plain = lambda t: re.sub(r"\s+", " ", re.sub(r"^#+\s*", "", t.strip())).lower()
    used = {plain(l) for t in [heading, *(c.get("text") or "" for c in cards)] for l in t.split("\n")}
    return any(l.strip() and plain(l) not in used for l in (s.get("text") or "").split("\n"))


def _merge_card_rows(sections: list, max_cols: int, use_group_heading: bool = False, keep_text: bool = False) -> list:
    """연속된 '단일 이미지 grid_N' 섹션 병합 → 한 행 카드(card_row).
    lg.com에선 한 행 비교 카드인데 크롤 구조상 섹션이 갈라지는 케이스 복원.
    DOM 선언 컬럼 수(column_count)가 있으면 그 수만큼씩 청크로 나눠 정확히 N열 카드 행을 만든다
    (없으면 max_cols 폴백).
    keep_text: 그림 없는 칸(동영상만 있는 탭 등)의 글을 버리지 않고 제자리에 글 섹션으로 둔다 — 글만 있는 섹션을 그리는 매체만.
      예전엔 카드 행으로 묶으면서 버려, 세탁기 TT20XP5TG 등의 「RollerJet 3D」 탭이 PDP 에서 통째로 없어졌다 (2026-12-24)"""
    merged, i = [], 0
    while i < len(sections):
        s = sections[i]
        dom = s.get("component_dom_index")
        if _cardish(s) and not is_disclaimer(s) and dom is not None and dom >= 0:
            cc = s.get("column_count") or 0
            # 같은 컴포넌트(dom_index)의 연속 섹션을 모두 수집 —
            # 이미지 섹션은 카드로, 중간 텍스트-only 중복은 흡수(##는 행 대제목)
            cards, heading_text, j = [], "", i
            texts = []       # (앞에 있는 카드 수, 그림 없는 섹션) — keep_text 일 때 제자리에
            while j < len(sections):
                nx = sections[j]
                if nx.get("component_dom_index") != dom or is_disclaimer(nx):
                    break
                um = usable_media(nx)
                if um and use_group_heading and not heading_text and nx.get("group_heading"):
                    heading_text = "## " + nx["group_heading"]   # 컴포넌트 대제목 (F6)
                if um:
                    for mm in um:
                        cards.append({"img": best_image_url(mm), "text": nx.get("text", ""),
                                      **({"text_roles": nx["text_roles"]} if nx.get("text_roles") is not None else {}),
                                      **({"disclaimers": nx["disclaimers"]} if nx.get("disclaimers") else {}),
                                      **({"crop": mm["crop"]} if mm.get("crop") else {}),
                                      **({"alt": mm["alt"]} if mm.get("alt") else {})})   # 그림 설명 — 마지막 그림 검사(아이콘 판단)가 쓴다
                elif nx.get("text", "").strip().startswith("##") and not heading_text:
                    heading_text = nx["text"]      # ## 대제목 → 카드 행 헤딩
                if not um and (nx.get("text") or "").strip():
                    texts.append((len(cards), nx))
                j += 1
            if len(cards) >= 2:
                # 직전 텍스트-only 섹션도 대제목 후보 (컴포넌트 밖 헤딩)
                if not heading_text and merged and merged[-1].get("layout_type") != "card_row" \
                        and not is_disclaimer(merged[-1]) and not usable_media(merged[-1]) \
                        and merged[-1].get("text") and not _v2_intro_keep(merged[-1]):
                    heading_text = merged.pop()["text"]
                # 대제목이 첫 카드 제목과 같으면 생략 (탭형 컴포넌트는 대제목 칸에 첫 항목 제목을 넣는다)
                if use_group_heading and heading_text:
                    _first = next((re.sub(r"^#+\s*", "", l).strip() for l in (cards[0].get("text") or "").split("\n") if l.strip()), "")
                    if re.sub(r"^#+\s*", "", heading_text.strip()).strip().lower() == _first.lower():
                        heading_text = ""
                per = cc if cc in range(2, max_cols + 1) else min(len(cards), max_cols)
                # 대제목은 첫 줄만 그린다 (render_card_row) — 나머지 줄은 쓰이지 않은 글로 본다
                shown = next((l for l in heading_text.split("\n") if l.strip()), "")
                left = [(n, t) for n, t in texts if _unused_text(t, cards, shown)] if keep_text else []
                cuts = sorted({k for k in range(0, len(cards), per)} | {n for n, _ in left if n < len(cards)})
                for k, end in zip(cuts, cuts[1:] + [len(cards)]):
                    merged += [t for n, t in left if n == k]
                    merged.append({
                        "layout_type": "card_row",
                        "component_id": s.get("component_id", ""),
                        "order": s.get("order"),
                        "source_keys": s.get("source_keys") or [],
                        "bundle_part": s.get("bundle_part"),
                        "cols": per,
                        "heading": heading_text if k == 0 else "",
                        "cards": cards[k:end],
                        **({"disclaimers": list(dict.fromkeys(d for c in cards[k:end] for d in (c.get("disclaimers") or [])))}
                           if any(c.get("disclaimers") for c in cards[k:end]) else {}),
                        "media": [], "text": "",
                    })
                merged += [t for n, t in left if n >= len(cards)]
                i = j
                continue
        merged.append(s)
        i += 1
    return merged


def _v2_intro_keep(s: dict) -> bool:
    """v2 소개 섹션에 제목 말고 다른 글(눈썹·본문)도 있으면 카드 행 대제목으로 흡수하지 않는다 (제목 한 줄만 옮겨지고 나머지가 사라짐)."""
    roles = [r for r in (s.get("text_roles") or []) if r.get("role") != "disclaimer"]
    return bool(s.get("intro")) and len(roles) > 1


def _drop_gallery_media(sections: list, legacy: bool) -> list:
    """제품 갤러리 이미지 제외 (섹션은 복사본, mirror 원본은 그대로)."""
    def keep(m, s):
        if legacy or not s.get("component_id"):
            return not _LEGACY_GALLERY_RE.search(best_image_url(m))
        return True

    return [dict(s, media=[m for m in s.get("media", []) if keep(m, s)]) for s in sections]


def _carry_section_titles(sections: list) -> list:
    """예전 형식 PDP(AEM 모델)의 섹션 제목(sectiontitle)은 글만 있는 별도 섹션이라 '글만 있는 섹션 제외'
    규칙에 걸려 빠졌다 — 바로 다음 섹션의 맨 위 제목으로 붙인다 (LG 원문 글을 빠짐없이, 2026-11-10)."""
    out, pending = [], []
    for s in sections:
        # v2 크롤 결과(intro 표시)는 소개 제목 블록으로 따로 그린다 — 다음 섹션 글에 붙이면 text_roles 에 없어 빠짐
        if s.get("component_id") == "AEM:sectiontitle" and not usable_media(s) and not s.get("specs") and not s.get("intro"):
            pending.append((s.get("text") or "").strip())
            continue
        if pending and not (usable_media(s) or s.get("specs") or s.get("layout_type") == "card_row"):
            out.append(s)          # 각주·글만 있는 섹션은 건너뛰고 다음 그림 있는 섹션에 붙인다
            continue
        if pending:
            s = dict(s)
            s["text"] = "\n".join([t for t in pending if t] + [s.get("text") or ""]).strip()
            pending = []
        out.append(s)
    return out


# lg.com 작성 중 자리표시 글 — 페이지에 보이지 않는다 (aem_model_sl 도 같은 블록을 뺀다). 글만 있는 섹션을 그리면서
# (Shopee·Lazada drop_text_only_sections=false, 2026-12-16) 그 섹션·카드에 섞인 자리표시 줄이 그대로 나오지 않게 — 이미 크롤한 미러에도
PLACEHOLDER_RE = re.compile(r"lorem\s+ipsum", re.I)


def _strip_placeholder(item: dict) -> dict:
    """섹션·카드의 text · text_roles · 묶음 제목(group_heading · heading)에서 자리표시 줄만 뺀다 (나머지 글·이미지는 그대로)."""
    text = item.get("text") or ""
    roles = item.get("text_roles")
    heads = [k for k in ("group_heading", "heading") if PLACEHOLDER_RE.search(item.get(k) or "")]
    if not heads and not PLACEHOLDER_RE.search(text) and not any(PLACEHOLDER_RE.search(r.get("text") or "") for r in roles or []):
        return item
    out = dict(item, text="\n".join(l for l in text.split("\n") if not PLACEHOLDER_RE.search(l)).strip(),
               **{k: "" for k in heads})
    if roles is not None:
        out["text_roles"] = [r for r in roles if not PLACEHOLDER_RE.search(r.get("text") or "")]
    return out


# LG.com 원문에 남은 CSV 식 따옴표: ""Prepare to Dry"" → "Prepare to Dry" · \\" → " (2026-12-24, WT1410NHEG 각주).
#   짝이 맞는 것만 — 55"" 처럼 하나만 있는 것은 손대지 않는다. 크롤 결과(mirror)는 그대로 두고 그릴 때만
_DOUBLED = re.compile(r'""(?=[^\s"])([^"\n]*[^\s"])""')


def _quotes(v, key: str = ""):
    if isinstance(v, str):
        return v if key.endswith(("url", "img", "src", "href")) or '"' not in v else _DOUBLED.sub(r'"\1"', v.replace('\\"', '"'))
    if isinstance(v, list):
        return [_quotes(x, key) for x in v]
    return {k: _quotes(x, k) for k, x in v.items()} if isinstance(v, dict) else v


def build_blocks(mirror: dict, rules: dict) -> list:
    """mirror → 블록 목록 (화면 순서)."""
    skip_layouts = set(rules.get("skip_layouts") or [])
    sections = [_quotes(s) for s in mirror.get("sections", []) if s.get("layout_type") not in skip_layouts]
    # 표 없는 규격 영역(치수 도면만)에 남은 탭 이름('สรุป' 등)은 그리지 않는다 — 이미 크롤한 결과에도 적용
    sections = [dict(s, text="", text_roles=[]) if spec_tab_label_only(s) else s for s in sections]
    sections = [dict(_strip_placeholder(s), cards=[_strip_placeholder(c) for c in s["cards"]]) if s.get("cards")
                else _strip_placeholder(s) for s in sections]
    sections = _drop_gallery_media(sections, bool(rules.get("legacy_gallery_path_filter")))
    # PC · 모바일 짝(이름) · LG 구독 홍보 빼기 · 앞 섹션의 그림 다시 붙이지 않기 — 이미 크롤한 미러에도 (2026-12-14, pdp_clean)
    sections, _ = pdp_clean.clean_sections(pdp_clean.drop_junk(sections))
    sections = _dedupe(sections)
    sections = _merge_card_rows(sections, int(rules.get("max_card_columns") or 4),
                                bool(rules.get("use_group_heading")), not rules.get("drop_text_only_sections", True))

    sections = pdp_clean.drop_repeat_heads(_carry_section_titles(sections), lambda s: (
        not rules.get("drop_text_only_sections", True) or s.get("specs") or s.get("layout_type") == "card_row" or usable_media(s) or (rules.get("v2") and s.get("intro"))))
    blocks, kv_seen = [], False
    for s in sections:
        if rules.get("skip_disclaimer", True) and is_disclaimer(s):
            continue
        # 번들 PTO 구분 헤더 → 띠배너 (구분 라인 + 모델명 + UFN), Amazon divider-band 와 같은 디자인 (2026-11-09)
        if s.get("bundle_item"):
            blocks.append({"kind": "divider", "section": s})
            continue
        # 스펙 짝(라벨/값)이 있으면 표 — 이미지가 없어도 완결된 정보이므로 텍스트-only 제외보다 먼저
        if s.get("specs"):
            blocks.append({"kind": "spec_table", "section": s})
            continue
        if s.get("layout_type") == "card_row":
            cards = s.get("cards", [])
            award = bool(rules.get("unify_awards")) and (
                s.get("component_id") in AWARD_IDS or (cards and all(
                    (c.get("crop") or {}).get("kind") == "badge" or _is_award_url(c.get("img")) for c in cards)))
            blocks.append({"kind": "card_row", "component_id": s.get("component_id", ""),
                           "cols": s.get("cols"), "heading": s.get("heading", ""),
                           "source_keys": s.get("source_keys") or [],
                           "bundle_part": s.get("bundle_part"),
                           "cards": cards, "award": award,
                           **({"disclaimers": s["disclaimers"]} if s.get("disclaimers") else {})})
            continue
        has_media = bool(usable_media(s))
        if rules.get("drop_text_only_sections", True) and not has_media and not (rules.get("v2") and s.get("intro")):
            continue
        if not has_media and not (s.get("text") or "").strip() and not any(r.get("text") for r in s.get("text_roles") or []):
            continue                     # 글도 이미지도 없는 섹션 (자리표시만 있던 것 등) — 빈 칸을 그리지 않는다
        # KV: 문서 최상단의 첫 히어로(이미지 보유)
        kv = False
        if not kv_seen and has_media and s.get("layout_type") in ("hero_full_width", "text_over_image"):
            kv = kv_seen = True
        um = usable_media(s)
        award = bool(rules.get("unify_awards")) and bool(um) and (
            s.get("component_id") in AWARD_IDS or s.get("award_list") or all(_is_award_media(m) for m in um))
        blocks.append({"kind": "section", "section": s, "kv": kv and not award, "award": award})
    if rules.get("unify_awards"):
        _spread_award_rows(blocks)
    n_img = sum(len(usable_media(b["section"])) for b in blocks if b["kind"] == "section") \
        + sum(len(b.get("cards") or []) for b in blocks if b["kind"] == "card_row")
    if n_img < int(rules.get("gallery_fallback_min_images", 2)):
        blocks = _gallery_fallback(mirror, mirror.get("sections") or [], rules) + blocks
    return blocks


def _gallery_fallback(mirror: dict, sections: list, rules: dict) -> list:
    """이미지가 2장 미만일 때(rules.gallery_fallback_min_images; 예전 형식·번들 페이지: 기능 이미지 없이 제품 갤러리만 있음) 빈 컨텐츠가
    되지 않도록 제품 갤러리 사진과 핵심 특징 글로 채운다 (2026-11-06 TH 배치: 145개 중 다수가 빈 HTML).
    이미지가 하나라도 있는 일반 페이지는 건드리지 않는다. rules.gallery_fallback_max 로 장수 조절(기본 8, 0=끄기)."""
    limit = int(rules.get("gallery_fallback_max", 0) or 0)   # 규격에서 켠 매체만 (Shopee·Lazada 8장) — 기본 0 = 끔
    def original(g):   # DAM 렌디션(.../jcr:content/renditions/thum-WxH.jpeg) → 원본 — usable_media 의 썸네일 제외를 피함
        u = re.sub(r"/jcr:content/renditions/[^?]*", "", best_image_url(g)).split("?")[0]
        return {"pc_url": u, "mobile_url": "", "unified_url": "", "type": "image", "role": "gallery_fallback"}
    gal = [original(g) for g in (mirror.get("_gallery") or []) if best_image_url(g)][:limit]
    if not gal:
        return []
    is_intro = lambda s: ((s.get("text") or "").strip() and not s.get("specs") and not is_disclaimer(s)
                          and any(k in (s.get("text") or "") for k in ("คุณลักษณะที่สำคัญ", "Key Features")))
    # 제품명(# 제목)으로 시작하는 요약 섹션 → '핵심 특징' 이 있는 섹션 → 아무 글 섹션 순
    intro = next((s for s in sections if is_intro(s) and (s.get("text") or "").lstrip().startswith("# ")), None) \
        or next((s for s in sections if is_intro(s)), None)
    if intro is None:
        intro = next((s for s in sections if (s.get("text") or "").strip() and not s.get("specs")
                      and not is_disclaimer(s)), None)
    out = [{"kind": "section", "kv": True, "award": False,
            "section": {"order": "gallery-1", "text": (intro or {}).get("text", ""), "media": [gal[0]],
                        "layout_type": "hero_full_width"}}]
    for i, g in enumerate(gal[1:], start=2):
        out.append({"kind": "section", "kv": False, "award": False,
                    "section": {"order": f"gallery-{i}", "text": "", "media": [g], "layout_type": "hero_full_width"}})
    return out


def _spread_award_rows(blocks: list) -> None:
    """같은 컴포넌트가 연달아 놓인 '이미지 1장 + 텍스트' 섹션 묶음에 수상·시험 인증 로고가 하나라도 있으면
    묶음 전체를 같은 로고 카드 양식으로 (매체 로고 목록: 파일명에 award 가 없는 로고도 같은 양식·크기로, 2026-11-01)."""
    def one_logo(b):
        s = b.get("section") or {}
        return (b["kind"] == "section" and len(usable_media(s)) == 1 and not s.get("text_overlay")
                and s.get("layout_type") in ("image_text_left", "image_text_right", "image_text", "card"))
    i = 0
    while i < len(blocks):
        j = i
        if one_logo(blocks[i]):
            cid = blocks[i]["section"].get("component_id")
            while j + 1 < len(blocks) and one_logo(blocks[j + 1]) and blocks[j + 1]["section"].get("component_id") == cid:
                j += 1
            run = blocks[i:j + 1]
            if len(run) >= 2 and any(b["award"] for b in run):
                for b in run:
                    b["award"], b["kv"] = True, False
        i = j + 1
