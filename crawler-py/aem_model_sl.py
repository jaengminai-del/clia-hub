# -*- coding: utf-8 -*-
"""
aem_model_sl.py — [Shopee·Lazada 용, pdp_pipeline_sl.py 가 씀. 원본의 aem_model.py 와 다른 파일]
LG.com 페이지에 실려 오는 AEM 컴포넌트 모델(Next.js flight 데이터)로 미러 섹션 만들기 (2026-11-07)

왜: 예전 형식 PDP(heroimage · keybenefitssummary · imagetextfoldingfeature …)는 CCG 컴포넌트 파서가
    읽지 못해 스펙 표만 남고, 그 뒤 AI 경로는 서버 스크린샷이 LG 봇 차단(Access Denied)에 막혀
    기능 컨텐츠가 통째로 빠졌다 (TH 배치 537개 중 281개가 기능 이미지 0%). 그런데 페이지 HTML 안의
    self.__next_f.push(...) 데이터에 그 페이지의 컴포넌트 모델(글·이미지·순서)이 그대로 들어 있다.
    → 스크린샷·AI 없이 원문 그대로의 섹션을 만든다. 글·주소는 원문 그대로, 생성 서술 없음.

또한 받은 HTML 이 정말 요청한 제품 페이지인지 확인한다 (page_check): Firecrawl 이 가끔 차단 화면이나
LG 홈/프로모션 페이지를 돌려줘서, 엉뚱한 페이지가 그 제품의 미러로 저장되던 문제 (as35ggw10 등).

  page_check(html, url)  → (ok, 이유)
  extract(html, url)     → mirror dict (sections 등) 또는 None (모델 없음)
"""
import html as _html
import json
import re
from urllib.parse import urlparse

import media_pair as P
import pdp_clean

BLOCK_RE = re.compile(r"Access Denied|You don't have permission to access|errors\.edgesuite\.net", re.I)

# 컨테이너(안의 컴포넌트를 순서대로 펼침)
CONTAINER_TYPES = re.compile(r"/(parsys|container|responsivegrid|xfpage|experiencefragment|tabs?|productoverview|carousel)$")
# 제품 컨텐츠가 아닌 것: FAQ · 멤버 가입 · 공유 · 구매 버튼 · 분할결제 팝업 · 쇼룸 · 빵부스러기
SKIP_TYPES = re.compile(r"/(faq|joinmembers|socialshare|productcardbuttons|klarnapopup|breadcrumb|"
                        r"reviews?|buyingguide|countdown|cookie|productpage|wheretobuy|personalizationbanner)$")
# 구독(LG Subscribe) 등 판매 안내 블록 — 제품 기능이 아님
SKIP_PATH = re.compile(r"/subscribe/|subscribe-feature|lg-subscribe|/promotion/|/sample/", re.I)
# 짝을 이름으로 못 찾은 PC · 모바일 그림을 비교하는 함수 (pc_url, mobile_url) → 그림 거리 | None. pdp_pipeline_sl 이 lg.com 속도 상한 안에서 받는
# 함수로 채운다 (media_pair.picture_distance). None 이면 이름까지만.
SAME_PICTURE = None
# 텍스트 v2 (2026-11-17, pdp_pipeline_sl 이 켬): 글 역할(text_roles) · 디스클레이머 · 소개 제목을 남긴다.
# 꺼져 있으면 예전과 똑같은 결과.
GEN2 = False
_ROLE_OF_KEY = {"eyebrow": "eyebrow", "keyBenefitsTitleText": "headline", "imageText": "headline", "jcrTitle": "headline",
                "title": "headline", "headline": "headline", "subTitle": "subcopy", "subtitle": "subcopy"}
TEXT_KEYS = ("eyebrow", "keyBenefitsTitleText", "imageText", "jcrTitle", "title", "headline", "subTitle", "subtitle",
             "keyBenefitsContentDesc", "description", "bodyCopy", "bodycopy", "desc", "text")
LIST_KEYS = ("keyBenefitsSummaryItems", "blockImageList", "featureIconTabsList", "mediaDescriptionList",
             "mediaContent", "items", "slides", "cards", "tabList", "iconList")
IMG_DESK = ("imageRef", "desktopImageAddr", "keyBenefitsFileRefDesk", "imageRefDesktop", "fileReference",
            "animationThumbnailImageRef", "videoThumbnailImageRef", "iconImageRef")
IMG_MOB = ("imageRefMobile", "keyBenefitsFileRefMob", "mobileImageAddr", "animationThumbnailImageRefMobile",
           "videoThumbnailImageRefMobile")
VIDEO = ("animationRef",)


# ── flight 데이터 ────────────────────────────────────────────────────
def _flight_text(h: str) -> str:
    return "".join(json.loads(m.group(1)) for m in
                   re.finditer(r'self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)', h))


def _flight_rows(t: str) -> list:
    """Next.js RSC flight → JSON 행 목록 (T 텍스트 행은 UTF-8 바이트 길이만큼 건너뜀)."""
    dec, rows, pos, n = json.JSONDecoder(), [], 0, len(t)
    rid = re.compile(r"([0-9a-f]+):")
    while pos < n:
        if t[pos] == "\n":
            pos += 1; continue
        m = rid.match(t, pos)
        if not m:
            break
        pos = m.end()
        if t.startswith("T", pos):
            c = t.index(",", pos); L = int(t[pos + 1:c], 16); pos = c + 1
            lo, hi = 0, min(L, n - pos)
            while lo < hi:
                mid = (lo + hi + 1) // 2
                if len(t[pos:pos + mid].encode()) <= L: lo = mid
                else: hi = mid - 1
            pos += lo; continue
        k = pos
        while k < n and t[k].isupper(): k += 1
        try:
            v, end = dec.raw_decode(t, k)
            rows.append(v); pos = end
        except Exception:
            nl = t.find("\n", pos); pos = n if nl < 0 else nl + 1
    return rows


def _walk(o, pred):
    if isinstance(o, dict):
        if pred(o): yield o
        for v in o.values(): yield from _walk(v, pred)
    elif isinstance(o, list):
        for v in o: yield from _walk(v, pred)


def _site_lang(cc: str, html: str = "") -> str:
    """AEM 경로의 언어 칸: 태국 /content/lge/th/th/ · 싱가포르 /content/lge/sg/en/ (2026-11-23 실측).
    페이지에 실린 경로에서 가장 많이 쓰인 것을 고르고, 페이지가 없으면 국가 코드 그대로 (예전 동작)."""
    if html:
        found = re.findall(rf"/content/lge/{re.escape(cc)}/([a-z_]{{2,5}})/", html[:3000000].replace("\\/", "/"))
        if found:
            return max(set(found), key=found.count)
    return cc


def _page_path(url: str, html: str = "") -> str:
    """https://www.lg.com/th/laundry/x/t2515vbtb/ → /content/lge/th/th/laundry/x/t2515vbtb/
    (싱가포르는 /content/lge/sg/en/… — 언어 칸은 html 에서 읽는다)"""
    parts = [p for p in urlparse(url).path.split("/") if p]
    if not parts: return ""
    cc = parts[0]
    return f"/content/lge/{cc}/{_site_lang(cc, html)}/" + "/".join(parts[1:]).lower() + "/"


def _canonical(html: str) -> str:
    for pat in (r'<link[^>]+rel="canonical"[^>]*href="([^"]+)"', r'<link[^>]+href="([^"]+)"[^>]*rel="canonical"'):
        m = re.search(pat, (html or "")[:300000])
        if m: return _html.unescape(m.group(1))
    return ""


def _product_and_overview(html: str, url: str):
    """(제품 컨테이너, 그 안의 기능 영역 키) — 기능 영역 앞뒤에 직접 놓인 히어로·텍스트도 컨텐츠라서."""
    want = _page_path(_canonical(html) or url, html)
    for row in _flight_rows(_flight_text(html)):
        for d in _walk(row, lambda d: isinstance(d.get("resourcePath"), str) and ":items" in d
                       and d["resourcePath"].lower().startswith(want)
                       and re.search(r"/container/container/product[^/]*$", d["resourcePath"])
                       and "overview-section" in (d.get(":items") or {})):
            return d, "overview-section"
    return None, None


def _overview(html: str, url: str):
    want = _page_path(_canonical(html) or url, html)   # 옮겨진 제품은 새 주소의 컴포넌트 경로
    for row in _flight_rows(_flight_text(html)):
        for d in _walk(row, lambda d: isinstance(d.get("resourcePath"), str) and ":items" in d
                       and d["resourcePath"].lower().startswith(want)
                       and d["resourcePath"].rstrip("/").endswith("/overview-section")):
            return d
    return None


def product_title(html: str, url: str = "") -> str:
    """페이지 제품 데이터의 userFriendlyName (화면 h1 과 같은 제품명). 없으면 ''.
    flight 데이터를 JSON 으로 풀어 읽는다 (제품명 안의 따옴표 — 24" 모니터 등 — 때문에 정규식은 잘림).
    url 이 있으면 modelUrlPath 가 그 페이지인 항목을 우선한다 (관련 제품 목록의 다른 이름이 아니라)."""
    want = urlparse(_canonical(html) or url).path.rstrip("/").lower() if url else ""
    first = ""
    try:
        for row in _flight_rows(_flight_text(html or "")):
            for d in _walk(row, lambda d: isinstance(d.get("userFriendlyName"), str) and d["userFriendlyName"].strip()):
                t = re.sub(r"\s+", " ", _html.unescape(d["userFriendlyName"])).strip()
                if re.search(r"\bnull\b", t, re.I):
                    continue
                if want and str(d.get("modelUrlPath") or "").rstrip("/").lower() == want:
                    return t
                first = first or t
    except Exception:
        pass
    return first


def has_overview(html: str, url: str) -> bool:
    """이 페이지에 기능 컨텐츠 영역(overview-section)이 있는가 — 없으면 액세서리 등 기능 소개가 없는 페이지."""
    try:
        ov = _overview(html, url)
        return ov is not None and len(_flatten(ov)) > 0
    except Exception:
        return True


# ── 페이지 확인 ──────────────────────────────────────────────────────
def page_check(html: str, url: str):
    if not html or len(html) < 5000:
        return False, f"HTML too short ({len(html or '')} chars)"
    if BLOCK_RE.search(html[:20000]) and "__next_f" not in html:
        return False, "LG bot-block page (Access Denied)"
    # 요청한 페이지인가: canonical / og:url 의 경로가 요청 경로와 같아야 한다 (나라 무관).
    # 둘 다 없으면 AEM 경로(/content/lge/<cc>/<언어>/…)로, 그것도 없으면 주소 마지막 조각(모델)으로 확인.
    want = urlparse(url).path.rstrip("/").lower()
    for pat in (r'<link[^>]+rel="canonical"[^>]*href="([^"]+)"', r'<link[^>]+href="([^"]+)"[^>]*rel="canonical"',
                r'property="og:url"\s+content="([^"]+)"', r'content="([^"]+)"\s+property="og:url"'):
        m = re.search(pat, html[:300000])
        if m and urlparse(_html.unescape(m.group(1))).path:
            got = urlparse(_html.unescape(m.group(1))).path.rstrip("/").lower()
            if got == want:
                return True, ""
            # LG 가 제품을 다른 카테고리 주소로 옮긴 경우(같은 모델 조각, 리다이렉트) — 같은 제품
            if got.rsplit("/", 1)[-1] == want.rsplit("/", 1)[-1] and got.split("/")[1:2] == want.split("/")[1:2]:
                return True, ""
            return False, f"different page (canonical {got} ≠ requested {want})"
    low = html.lower().replace("\\/", "/")
    if _page_path(url, low) in low:
        return True, ""
    seg = (want.rsplit("/", 1)[-1] or "")
    if seg and low.count(seg) >= 3:
        return True, ""
    return False, "not the requested product page (no canonical, AEM path or model code found)"


# ── 글 ──────────────────────────────────────────────────────────────
def _clean(s: str) -> str:
    s = re.sub(r"(?i)<br\s*/?>", "\u2028", s or "")   # LG 원문 줄바꿈 — 같은 요소 안의 줄바꿈 (렌더러가 <br>)
    s = re.sub(r"(?i)</(p|div|li|h\d)>", "\n", s)
    s = re.sub(r"(?i)<li[^>]*>", "• ", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = _html.unescape(s).replace("\xa0", " ")
    s = "\n".join(re.sub(r" *\u2028[ \u2028]*", "\u2028", re.sub(r"[ \t\r]+", " ", ln)).strip(" \u2028") for ln in s.split("\n"))
    return re.sub(r"\n{2,}", "\n", s).strip()


def _add_role(roles, role: str, text: str) -> None:
    """글 역할 기록 (텍스트 v2). 본문은 줄마다, '*'·'※' 로 시작하는 줄은 디스클레이머."""
    if roles is None:
        return
    lines = [text] if role in ("headline", "eyebrow") else [l for l in text.split("\n") if l.strip()]
    for l in lines:
        r = "disclaimer" if l.lstrip().startswith(("*", "※")) else role
        if not roles or roles[-1]["text"] != l.strip():
            roles.append({"role": r, "text": l.strip()})


def _title_role(o: dict) -> str:
    """LG 예전 형식은 제목·보조 문구·본문이 모두 title(h2) 컴포넌트 — 역할은 PC 글자 크기 클래스(font-w-<굵기>-<px>)로.
    48px 이상 제목 · 24~47px 보조 문구 · 그보다 작으면 본문. 클래스가 없으면 제목."""
    m = re.search(r"font-w-[a-z]+-(\d+)", o.get("appliedCssClassNames") or "")
    if not m:
        return "headline"
    px = int(m.group(1))
    return "headline" if px >= 48 else "subcopy" if px >= 24 else "body"


def _texts(o, out=None, depth=0, roles=None):
    """컴포넌트 안의 글을 화면 순서로 (제목 노드 → '## ', 본문 노드 → 그대로). roles 를 주면 글 역할도 같은 순서로."""
    out = [] if out is None else out
    if depth > 8: return out
    if isinstance(o, dict):
        ty = o.get(":type") or ""
        if ty.endswith("/title") and isinstance(o.get("text"), str):
            t = _clean(o["text"]).replace("\n", " ")
            if t: out.append("## " + t); _add_role(roles, _title_role(o), t)
            return out
        if ty.endswith("/text") and isinstance(o.get("text"), str):
            t = _clean(o["text"])
            if t: out.append(t); _add_role(roles, "body", t)
            return out
        for k in TEXT_KEYS:
            v = o.get(k)
            if isinstance(v, str) and k != "text" and not v.startswith("/content/") and not v.startswith("http"):
                t = _clean(v)
                if t and len(t) > 1:
                    out.append(("## " + t.replace("\n", " ")) if k in ("keyBenefitsTitleText", "jcrTitle", "imageText", "headline", "title") else t)
                    _add_role(roles, _ROLE_OF_KEY.get(k, "body"), t.replace("\n", " ") if _ROLE_OF_KEY.get(k) == "headline" else t)
        order = o.get(":itemsOrder") or []
        items = o.get(":items") or {}
        for k in order:
            if k in items: _texts(items[k], out, depth + 1, roles)
        for k, v in o.items():
            if k in (":items", ":itemsOrder", "dataLayer", "ctaModel", "scheduleUsabilityModel") or k in LIST_KEYS:
                continue
            if isinstance(v, dict) and k == "mediaDescriptionModel":
                _texts(v, out, depth + 1, roles)
    elif isinstance(o, list):
        for v in o: _texts(v, out, depth + 1, roles)
    # 연속 중복 제거
    ded = []
    for t in out:
        if not ded or ded[-1] != t: ded.append(t)
    out[:] = ded
    return out


def _v2_fields(o) -> dict:
    """텍스트 v2: {text_roles, disclaimers} — 디스클레이머 줄은 블록 아래로 따로."""
    roles = []
    _texts(o, roles=roles)
    disc = [r["text"] for r in roles if r["role"] == "disclaimer" and r["text"].lstrip("*※ ").strip()]
    out = {"text_roles": [r for r in roles if r["role"] != "disclaimer"]}
    if disc:
        out["disclaimers"] = disc
    return out


def _v2_group(sections: list) -> list:
    """텍스트 v2: 예전 형식은 제목 · 보조 문구 · 이미지가 각각 다른 컴포넌트다. 글만 있는 블록이 이어지면 하나로 묶고,
    바로 뒤 이미지 블록에 자기 제목이 없으면 그 블록 위 글로 합친다 (닷컴에서 한 덩어리로 보이는 단위)."""
    out, buf = [], []

    def text_only(s):
        return (not s.get("media") and not s.get("specs") and not s.get("item_group") and s.get("text_roles") is not None
                and not s.get("list_head") and not str(s.get("order")).startswith("disclaimer"))

    def merged(group, into=None):
        base = dict(into or group[0])
        parts = group + ([into] if into else [])
        base["text"] = "\n".join(x.get("text") or "" for x in parts if x.get("text"))
        base["text_roles"] = [r for x in parts for r in x.get("text_roles") or []]
        disc = [d for x in parts for d in x.get("disclaimers") or []]
        base.pop("disclaimers", None)
        if disc:
            base["disclaimers"] = list(dict.fromkeys(disc))
        if into:
            base.pop("intro", None)
        elif any(r["role"] == "headline" for r in base["text_roles"]):
            base["intro"] = True
        return base

    for s in sections:
        if text_only(s):
            buf.append(s); continue
        if buf:
            own_head = any(r["role"] == "headline" for r in s.get("text_roles") or [])
            if s.get("media") and not s.get("item_group") and s.get("text_roles") is not None and not own_head:
                out.append(merged(buf, s)); buf = []; continue
            out.append(merged(buf)); buf = []
        out.append(s)
    if buf:
        out.append(merged(buf))
    for i, s in enumerate(out, 1):
        if not str(s.get("order")).startswith("disclaimer"):
            s["order"] = i
        roles = s.get("text_roles") or []
        # 제목 없이 보조 문구로 시작하는 블록(기능 이름 + 설명) — 그 보조 문구가 블록 제목
        if roles and roles[0]["role"] == "subcopy" and not any(r["role"] == "headline" for r in roles):
            s["text_roles"] = [dict(roles[0], role="headline")] + roles[1:]
    return out


# ── 이미지 ──────────────────────────────────────────────────────────
def _abs(origin: str, p: str) -> str:
    if not p: return ""
    return p if p.startswith("http") else origin + p


_IMG_EXT = re.compile(r"\.(jpe?g|png|webp|gif)$", re.I)
_VID_EXT = re.compile(r"\.(mp4|webm|mov)$", re.I)
_ONOFF = re.compile(r"[_-](on|off)(\.[a-z]+)$", re.I)


def _fold(p: str) -> str:
    """데스크톱/모바일/태블릿·크기 변형을 한 그림으로 — 규칙은 media_pair.stem 한 곳 (2026-12-14)."""
    return P.stem(p)


# mediaTypeItems (AEM 이 화면에 그리는 미디어 종류) → 그 종류가 아닌 키는 화면에 안 나온다 (2026-12-14):
#   건조기 RV10VHP4B imagetextfoldingfeature 는 'animation' 인데 imageRef 에 앞 섹션의 스웨터 사진이 남아 있어
#   곰인형 · 콘덴서 섹션에 그 사진이 또 붙었다. LG 는 애니메이션(+썸네일)만 그린다.
_MEDIA_KEYS = {"image": re.compile(r"^(imageref|imageaddr|zoomimage|desktopimageaddr|mobileimageaddr|iconblockimageref)", re.I),
               "animation": re.compile(r"^animation", re.I),
               "video": re.compile(r"^videothumbnail", re.I)}
_ANY_MEDIA_KEY = re.compile(r"^(imageref|desktopimageaddr|mobileimageaddr|animation|videothumbnail)", re.I)


def _shown_keys(o: dict):
    """o 의 mediaTypeItems 로 화면에 나오는 DAM 키만 → set, 판단할 수 없으면 None (모두 씀)."""
    kind = str(o.get("mediaTypeItems") or "").strip().lower()
    want = _MEDIA_KEYS.get(kind)
    if not want:
        return None
    dam = [k for k, v in o.items() if isinstance(v, str) and v.startswith("/content/dam")]
    shown = {k for k in dam if want.match(k) or not _ANY_MEDIA_KEY.match(k)}
    return shown if any(want.match(k) for k in shown) else None


def _all_media(o, origin, out=None, seen=None, depth=0):
    """컴포넌트 안의 DAM 이미지·동영상. 아이콘·태블릿·탭 ON/OFF·샘플은 제외,
    데스크톱/모바일은 한 장으로 묶는다 (모바일 주소는 mobile_url 로).
    짝 근거 (2026-12-14): ① 같은 객체의 PC 키 ↔ 모바일 키 (imageRef ↔ imageRefMobile …, 이름과 무관)
    ② 이름 (media_pair.stem — 기기 토큰이 어디에 있든) ③ 남은 것은 섹션 단위로 pdp_clean 이 다시 (이름 유사도 · 그림)."""
    out = [] if out is None else out
    seen = {} if seen is None else seen
    if depth > 10: return out
    if isinstance(o, dict):
        shown = _shown_keys(o)
        cand = []
        for k, v in o.items():
            if not (isinstance(v, str) and v.startswith("/content/dam") and not SKIP_PATH.search(v)):
                continue
            if shown is not None and k not in shown:
                continue
            kl = k.lower()
            # 아이콘 블록 그림(iconBlockImageRef: 테두리 없는 디자인·틸트 등 기능 픽토그램+설명)은 컨텐츠,
            # 탭 버튼 아이콘(iconImageRef/offIconImageRef)·태블릿·탭 ON/OFF 상태는 화면 조작용이라 제외
            # 수상 배지(awardList 의 iconImageRef — OFF 짝 없음)도 컨텐츠. 탭 버튼(iconImageRef + offIconImageRef 짝)은 제외
            tab_icon = "icon" in kl and kl != "iconblockimageref" and (
                kl != "iconimageref" or any("officon" in str(x).lower() for x in o))
            if tab_icon or "tablet" in kl or _ONOFF.search(v):
                continue
            cand.append((k, v))
        # ① 구조 짝: 같은 객체에서 기기만 다른 키 (imageRef/imageRefMobile · …FileRefDesk/…FileRefMob · desktop/mobileImageAddr)
        mob_of = {}
        bases = {}
        for k, v in cand:
            bases.setdefault(P.key_base(k), []).append((k, v))
        for b, kvs in bases.items():
            pcs = [v for k, v in kvs if P.key_device(k) == "pc"]
            mos = [v for k, v in kvs if P.key_device(k) == "mobile"]
            if pcs and mos:
                for pv in pcs:
                    mob_of.setdefault(pv, mos[0])
        struct_mobiles = set(mob_of.values())
        mobiles = {}
        for k, v in cand:
            if P.key_device(k) == "mobile":
                if v not in struct_mobiles:
                    mobiles[_fold(v)] = v
                continue
            if _VID_EXT.search(v):
                key = "vid:" + _fold(v)
                if key not in seen:
                    seen[key] = True
                    out.append({"pc_url": _abs(origin, v), "mobile_url": "", "unified_url": "", "type": "video", "role": "content"})
                continue
            if not _IMG_EXT.search(v):
                continue
            key = _fold(v)
            if key in seen:
                if isinstance(seen[key], dict) and v in mob_of and not seen[key]["mobile_url"]:
                    seen[key]["mobile_url"] = _abs(origin, mob_of[v])
                continue
            m = {"pc_url": _abs(origin, v), "mobile_url": _abs(origin, mob_of[v]) if v in mob_of and _IMG_EXT.search(mob_of[v]) else "",
                 "unified_url": "", "type": "image", "role": "content",
                 "alt": _clean(o.get("imageAltText") or o.get("keyBenefitsFileRefAlt") or o.get("animationThumbnailAltText") or "")[:250]}
            seen[key] = m; out.append(m)
            if m["mobile_url"]:
                seen.setdefault(_fold(mob_of[v]), m)
        for fk, mv in mobiles.items():           # 모바일 짝 붙이기 (짝 없는 모바일 전용 이미지는 그 자체로)
            if fk in seen and isinstance(seen[fk], dict):
                seen[fk]["mobile_url"] = seen[fk]["mobile_url"] or _abs(origin, mv)
            elif fk not in seen and _IMG_EXT.search(mv) and not _ONOFF.search(mv):
                m = {"pc_url": _abs(origin, mv), "mobile_url": _abs(origin, mv), "unified_url": "", "type": "image", "role": "content", "alt": ""}
                seen[fk] = m; out.append(m)
        order = o.get(":itemsOrder") or []
        keys = [k for k in o if k != ":items"] + ([":items"] if ":items" in o else [])
        for k in keys:
            v = o[k]
            if k in ("dataLayer", "ctaModel", "scheduleUsabilityModel"): continue
            if k == ":items" and isinstance(v, dict):
                for ik in order or list(v):
                    if ik in v: _all_media(v[ik], origin, out, seen, depth + 1)
            elif isinstance(v, (dict, list)):
                _all_media(v, origin, out, seen, depth + 1)
    elif isinstance(o, list):
        for v in o: _all_media(v, origin, out, seen, depth + 1)
    return out


# ── 컴포넌트 → 섹션 ──────────────────────────────────────────────────
def _flatten(container: dict) -> list:
    out = []
    items = container.get(":items") or {}
    for k in container.get(":itemsOrder") or list(items):
        c = items.get(k)
        if not isinstance(c, dict): continue
        ty = c.get(":type") or ""
        if SKIP_TYPES.search(ty): continue
        if CONTAINER_TYPES.search(ty) and not any(c.get(x) for x in LIST_KEYS):
            out.extend(_flatten(c)); continue
        out.append(c)
    return out


def _list_items(c: dict):
    for k in LIST_KEYS:
        v = c.get(k)
        if isinstance(v, list) and len(v) >= 2 and all(isinstance(x, dict) for x in v):
            return k, v
    return None, None


def _layout(ty: str, media: list) -> str:
    name = ty.rsplit("/", 1)[-1]
    if not media: return "text_block"
    if name in ("heroimage", "imagetextfoldingfeature", "blockimagetextoverlay", "fullwidthimage", "videobanner"):
        return "hero_full_width"
    if name in ("sideimage", "imagetext", "textimage"):
        return "image_text_right"
    return "hero_full_width"


_DAM_RE = re.compile(r'/content/dam/[^"\\\s]+')


def _subscribe_comps(comps: list) -> set:
    """LG 구독 홍보 컴포넌트 index — 그림이 모두 구독 공용 그림(pdp_clean.SUBSCRIBE_URL)인 컴포넌트와,
    그런 컴포넌트 사이에 낀 글만 있는 컴포넌트(「LG has Everything」 · 「ดูสิว่าเราดูแลคุณอย่างไร」 제목 textblock)."""
    kind = []
    for c in comps:
        dam = _DAM_RE.findall(json.dumps(c, ensure_ascii=False))
        if dam:
            kind.append("sub" if all(pdp_clean.SUBSCRIBE_URL.search(u) for u in dam) else "prod")
        else:
            kind.append("text")
    out = {i for i, k in enumerate(kind) if k == "sub"}
    for i, k in enumerate(kind):
        if k != "text":
            continue
        prev = next((kind[j] for j in range(i - 1, -1, -1) if kind[j] != "text"), None)
        nxt = next((kind[j] for j in range(i + 1, len(kind)) if kind[j] != "text"), None)
        if prev == "sub" and nxt == "sub":
            out.add(i)
    # 구독 블록 바로 뒤의 디스클레이머 (「*วิดีโอนี้จัดทำขึ้นเพื่อการสาธิตเท่านั้น…」 — 방문 케어 영상 안내)
    for i, k in enumerate(kind):
        if k == "text" and i - 1 in out:
            t = "\n".join(_texts(comps[i])).lstrip("# ").strip()
            if comps[i].get("blockType") == "disclaimer" or t.startswith(("*", "※")) or pdp_clean.SUBSCRIBE_TEXT.search(t):
                out.add(i)
    return out


def extract(html: str, url: str):
    """→ mirror dict (product_title 은 호출 쪽에서 채움) 또는 None."""
    ov = _overview(html, url)
    if not ov:
        return None
    origin = "https://" + (urlparse(url).netloc or "www.lg.com")
    # 제품 컨테이너에 기능 영역과 나란히 놓인 컴포넌트(맨 위 인트로 히어로 등)도 화면 순서대로.
    # 기능 영역 사본(overview_section_cop… — 예약/A·B 변형)과 지원 영역(pdp-support)은 제외
    comps = _flatten(ov)
    prod, ok_key = _product_and_overview(html, url)
    if prod is not None:
        comps, items = [], prod.get(":items") or {}
        for k in prod.get(":itemsOrder") or list(items):
            c = items.get(k)
            if not isinstance(c, dict): continue
            if k == ok_key:
                comps.extend(_flatten(c)); continue
            ty = c.get(":type") or ""
            if "overview" in k.lower() or k.startswith("pdp-") or SKIP_TYPES.search(ty) or not ty.startswith("lge/"):
                continue
            comps.extend(_flatten(c) if CONTAINER_TYPES.search(ty) else [c])
    sub = _subscribe_comps(comps)
    sections, order = [], 0
    for idx, c in enumerate(comps):
        if idx in sub:      # LG 구독 홍보 블록 (2026-12-14 장혁님 결정)
            continue
        ty = c.get(":type") or ""
        name = ty.rsplit("/", 1)[-1]
        rp = (c.get("resourcePath") or "")
        if SKIP_PATH.search(json.dumps(c, ensure_ascii=False)[:4000]) and not _all_media(c, origin):
            continue
        lk, items = _list_items(c)
        cid = "AEM:" + name
        if items:
            head = _texts({":itemsOrder": c.get(":itemsOrder") or [], ":items": c.get(":items") or {}})
            # 목록 밖에 있는 컴포넌트 자체의 이미지(대표 그림) — 목록 항목 이미지와 겹치지 않는 것만
            item_keys = {_fold(m["pc_url"]) for it in items for m in _all_media(it, origin)}
            own = [m for m in _all_media({k: v for k, v in c.items() if k != lk}, origin)
                   if _fold(m["pc_url"]) not in item_keys]
            own_imgs = [m for m in own if m["type"] == "image"]
            if head or own_imgs:
                order += 1
                sections.append({"order": order, "text": "\n".join(head), "specs": [], "item_group": False,
                                 "group_heading": "", "media": own_imgs + [m for m in own if m["type"] == "video"][:1],
                                 # 대표 그림이 있으면 별도 섹션(카드 행에 섞이지 않게), 글만이면 카드 행 대제목으로 쓰이게 같은 묶음
                                 "component_id": cid, "component_dom_index": (-1 - idx) if own_imgs else idx,
                                 "layout_type": _layout(ty, own_imgs) if own_imgs else "text_block",
                                 "columns": 1, "column_count": 1,
                                 **({"list_head": True} if GEN2 else {})})
            n = len(items)
            cols = n if n <= 4 else (3 if n % 3 == 0 else 4 if n % 4 == 0 else 3)
            for it in items:
                _im = _all_media(it, origin)
                media = [m for m in _im if m["type"] == "image"] + [m for m in _im if m["type"] == "video"][:1]
                text = "\n".join(_texts(it))
                if not media and not text: continue
                order += 1
                sections.append({"order": order, "text": text, "specs": [], "item_group": True,
                                 "group_heading": (head[0][3:] if head and head[0].startswith("## ") else ""),
                                 "media": media, "component_id": cid, "component_dom_index": idx,
                                 "layout_type": f"grid_{cols}_column", "columns": cols, "column_count": cols,
                                 **(_v2_fields(it) if GEN2 else {})})
            continue
        text = "\n".join(_texts(c))
        if re.search(r"lorem ipsum", text, re.I):   # 작성 중 자리표시 블록 (페이지에 보이지 않음)
            continue
        media = _all_media(c, origin)
        imgs = [m for m in media if m["type"] == "image" and m["role"] != "icon"]
        if not text and not imgs:
            continue
        disclaimer = name == "textblock" and (c.get("blockType") == "disclaimer")
        if GEN2 and disclaimer and not imgs and sections:
            # v2: 디스클레이머 블록은 바로 앞 블록 아래로 (따로 두면 렌더에서 빠진다)
            lines = [re.sub(r"^#+\s*", "", l).strip() for l in text.split("\n")]
            lines = [l for l in lines if l]
            sections[-1]["disclaimers"] = list(dict.fromkeys((sections[-1].get("disclaimers") or []) + lines))
            continue
        order += 1
        if GEN2:
            v2 = _v2_fields(c)
            roles = v2["text_roles"]
            # 글만 있는 소개 제목 블록 (예: 'Why LG AI TV?') — 렌더에서 글만 있는 섹션을 빼도 남게 표시
            if (not imgs and not disclaimer and any(r["role"] == "headline" for r in roles)
                    and sum(len(r["text"]) for r in roles) <= 1200):
                v2.update(intro=True)
        sections.append({"order": f"disclaimer-{order}" if disclaimer else order, "text": text, "specs": [],
                         "item_group": False, "group_heading": "", "media": imgs + [m for m in media if m["type"] == "video"][:1],
                         "component_id": cid, "component_dom_index": idx,
                         "layout_type": _layout(ty, imgs), "columns": 1, "column_count": 1,
                         "_aem_path": rp.rsplit("/jcr:content/", 1)[-1][:120],
                         **(v2 if GEN2 else {})})
    # 짝 다시 보기 (이름 유사도 · 그림) · LG 구독 홍보 빼기 · 앞 섹션의 그림 다시 붙이지 않기 (2026-12-14, pdp_clean)
    sections, clean = pdp_clean.clean_sections(sections, same=SAME_PICTURE)
    if GEN2:
        sections = _v2_group(sections)
    feats = sum(len(s["media"]) for s in sections)
    return {"sections": sections, "note": "lg.com 원문 미러 (페이지 컴포넌트 모델) — 모든 텍스트/URL은 원본 그대로, AI 생성 서술 없음",
            "_aem_stats": {"components": len(comps), "sections": len(sections), "media": feats, "clean": clean}}
