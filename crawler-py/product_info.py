# -*- coding: utf-8 -*-
"""product_info.py — 제품 페이지 소스에 든 제품 정보를 out/<slug>/product.json 으로 (2026-12-22).

mirror.json 은 화면 콘텐츠(글 · 그림 · 스펙)이고, SKU · 분류 · 바코드 · 상태 · 가격은 페이지 소스에만 있다.
  - 미국 외: Next.js 데이터 조각(self.__next_f.push) 의 productInfo · specInfo · productSpecComplianceDocList
  - 미국:    __NEXT_DATA__ 의 props.pageProps.productData
  - 공통:    ld+json (Product · BreadcrumbList · FAQPage · VideoObject)
lg.com 에 더 요청하지 않는다 — 크롤이 이미 받은 HTML 만 읽는다. 실패해도 크롤은 그대로 간다(save).

값은 고치지 않고 있는 그대로 둔다:
  - 바코드: 제품 데이터(modelEanCode)와 스펙표 값이 다른 제품이 있다 → barcodes 에 출처와 함께 모두, 다르면 barcode_conflict
  - 가격: 판매가가 정가보다 큰 제품이 있다 → price.above_msrp 로 표시만
  - year 는 LG 의 모델 연도(modelYear)이고 출시일이 아니다
리뷰는 평점 · 개수만 (글 · 작성자 이름은 저장하지 않는다).

기존 크롤 결과에서 만들기 (받아 둔 원본 HTML 이 있는 제품만): python product_info.py --backfill [out 폴더]
"""
import json
import re
import sys
from pathlib import Path
from typing import Optional
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

SCHEMA = 1
FILE = "product.json"
RAW_FILES = ("pc_raw.html", "pc.raw.html", "pc.html")
_PUSH_RE = re.compile(r'self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)')
_NEXT_DATA_RE = re.compile(r'<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
_REF_RE = re.compile(r"^\$(?:undefined|[LS@]?[0-9a-f]+(?::.*)?)$")   # Next.js 조각 참조 ("$undefined" · "$93:props:…")
_BARCODE_NAME_RE = re.compile(r"\b(?:EAN|UPC|GTIN|bar\s?codes?)\b|บาร์โค้ด|código de barras|code-barres|codice a barre", re.I)
_DEC = json.JSONDecoder(strict=False)


def _clean(v):
    """빈 값 · Next.js 참조를 뺀다 (0 · False 는 남긴다)"""
    if isinstance(v, dict):
        return {k: c for k, c in ((k, _clean(x)) for k, x in v.items()) if c not in (None, "", [], {})}
    if isinstance(v, list):
        return [c for c in (_clean(x) for x in v) if c not in (None, "", [], {})]
    if isinstance(v, str):
        v = v.strip()
        return None if v == "null" or _REF_RE.match(v) else v
    return v


def _num(v):
    try:
        n = float(str(v).replace(",", ""))
    except (TypeError, ValueError):
        return None
    if not 0 < n < float("inf"):   # 0 = 가격 없음
        return None
    return int(n) if n == int(n) else n


def _path(u: str) -> str:
    return re.sub(r"\.html?$", "", urlparse(u or "").path.rstrip("/").lower())


def _same_page(a: str, b: str) -> bool:
    """같은 제품은 카테고리 주소가 여럿일 수 있다 (…/all-tvs/x/ · …/oled-evo/x/) → 나라와 주소 끝(모델)으로 본다"""
    a, b = _path(a).strip("/").split("/"), _path(b).strip("/").split("/")
    return a[0] == b[0] and a[-1] == b[-1]


def _html_text(v) -> str:
    v = str(v if v is not None else "")
    return re.sub(r"\s+", " ", BeautifulSoup(v, "html.parser").get_text(" ") if "<" in v else v).strip()


def _values(t: str, key: str, kind: str):
    """글 t 안의 "key":{…} · "key":[…] 를 차례로"""
    for m in re.finditer(re.escape(f'"{key}":') + r"(?=" + re.escape(kind) + ")", t):
        try:
            yield _DEC.raw_decode(t, m.end())[0]
        except ValueError:
            continue


def _ld(html: str) -> list:
    out = []
    for s in BeautifulSoup(html, "html.parser").find_all("script", type="application/ld+json"):
        try:
            d = _DEC.decode((s.string or "").strip())
        except ValueError:
            continue
        for e in d if isinstance(d, list) else [d]:
            if isinstance(e, dict):
                out += [x for x in e.get("@graph", [e]) if isinstance(x, dict)]
    return out


def _of(ld: list, kind: str) -> list:
    return [e for e in ld if e.get("@type") == kind]


def _spec_rows(groups, title: str, rows: str, name: str, value: str) -> list:
    out = []
    for g in groups or []:
        for r in (g.get(rows) or []) if isinstance(g, dict) else []:
            n, v = _html_text(r.get(name)), _html_text(r.get(value))
            row = {"group": _html_text(g.get(title)), "name": n, "value": v}
            if n and v and row not in out:
                out.append(row)
    return out


def _barcodes(main, specs: list) -> list:
    out = [{"value": str(main), "source": "product_data"}] if main else []
    for s in specs:
        if any(_BARCODE_NAME_RE.search(x) for x in (s["name"], s["group"])) or re.match(r"(?:EAN|UPC)\W*\d", s["value"]):
            for v in re.findall(r"(?<!\d)\d{12,14}(?!\d)", s["value"]):
                b = {"value": v, "source": "spec"}
                if b not in out:
                    out.append(b)
    return out


def _from_ld(ld: list, url: str) -> dict:
    """모든 나라 공통 — ld+json"""
    prods = _of(ld, "Product")
    p = next((x for x in prods if _same_page(str(x.get("@id") or x.get("url") or ""), url)), prods[0] if len(prods) == 1 else {})
    offers = p.get("offers") or {}
    offers = (offers[0] if offers else {}) if isinstance(offers, list) else offers
    rating = p.get("aggregateRating") or {}
    crumbs = (_of(ld, "BreadcrumbList") or [{}])[0].get("itemListElement") or []
    faqs = [q for e in _of(ld, "FAQPage") for q in (e.get("mainEntity") or [])]
    return {
        "name": p.get("name"), "model": p.get("mpn") or p.get("sku"),
        "breadcrumb": [_html_text(c.get("name")) for c in crumbs if isinstance(c, dict)],
        "price": {"currency": offers.get("priceCurrency"), "price": _num(offers.get("price")),
                  "availability": str(offers.get("availability") or "").rsplit("/", 1)[-1]},
        "rating": {"average": _num(rating.get("ratingValue")), "count": _num(rating.get("reviewCount") or rating.get("ratingCount"))},
        "faq": [{"q": _html_text(q.get("name")), "a": _html_text((q.get("acceptedAnswer") or {}).get("text"))} for q in faqs],
        "videos": [{"name": v.get("name"), "url": v.get("contentUrl") or v.get("embedUrl")} for v in _of(ld, "VideoObject")],
    }


def _seo(html: str) -> dict:
    s = BeautifulSoup(html, "html.parser")
    meta = lambda **a: (s.find("meta", attrs=a) or {}).get("content")
    canon = s.find("link", rel="canonical")
    return {"title": s.title.get_text(strip=True) if s.title else None, "description": meta(name="description"),
            "og_title": meta(property="og:title"), "og_image": meta(property="og:image"),
            "canonical": canon.get("href") if canon else None}


def _global(html: str, url: str) -> Optional[dict]:
    """미국 외 — Next.js 데이터 조각"""
    t = "".join(json.loads(c, strict=False) for c in _PUSH_RE.findall(html))
    if not t:
        return None
    # 추천 · 비교 상품도 같은 모양이다 → 이 페이지 주소의 것만, 그중 항목이 가장 많은 것을 바탕으로 나머지로 채운다
    recs = sorted((r for r in _values(t, "productInfo", "{") if r.get("sku") and _same_page(r.get("modelUrlPath"), url)),
                  key=lambda r: -len(_clean(r)))
    if not recs:
        return None
    rec = {}
    for r in recs:
        if r.get("sku") == recs[0]["sku"]:
            for k, v in _clean(r).items():
                rec.setdefault(k, v)
    sku = rec["sku"]
    # 스펙 · 문서: 이 SKU 의 specInfo, 없으면 페이지의 스펙 목록
    infos = [i for lst in _values(t, "specInfo", "[") for i in lst if isinstance(i, dict) and i.get("sku") == sku]
    first = lambda k: next((i[k] for i in infos if i.get(k)), None)
    tech = first("techSpecs") or next((x for x in _values(t, "productSpecTechSpecList", "[") if x), [])
    specs = _spec_rows(tech, "title", "spec", "name", "value")
    site = "https://" + urlparse(url).netloc + "/" + urlparse(url).path.strip("/").split("/")[0] + "/"
    docs = []
    for d in next((x for x in _values(t, "productSpecComplianceDocList", "[") if x), []) or first("gsri") or []:
        q = d.get("pdfUrl") or (f"DOC_ID={d['cedocId']}" if d.get("cedocId") else "")
        if q:
            docs.append({"type": d.get("docTypeName"), "name": d.get("originalFileName") or d.get("fileName"),
                         "url": q if q.startswith("http") else f"{site}lgecs.downloadFile.ldwf?{q}"})
    dim = first("dimensionMap") or {}
    img = lambda p: urljoin("https://www.lg.com/content/dam/channel/wcms/", p.lstrip("/")) if p and not p.startswith("http") else p
    return {
        "source": "lg_global", "name": rec.get("userFriendlyName"), "model": rec.get("modelName"), "sku": sku,
        "sku_suffix": rec.get("salesSuffixCode"), "model_id": rec.get("modelId"), "status": rec.get("modelStatusCode"),
        "year": rec.get("modelYear"), "business_type": rec.get("bizType"), "affiliate": rec.get("affiliateCode"),
        "bu": rec.get("buName1") or rec.get("classificationFlagLv1"),
        "category": [rec[k] for k in (f"classificationFlagLv{i}" for i in range(1, 5)) if rec.get(k)]
                    or [rec[k] for k in ("buName1", "buName2", "buName3") if rec.get(k)],
        "menu_category": [{"id": rec.get(a + "Id"), "name": rec.get(a + "Name")} for a in ("superCategory", "category", "subCategory")],
        "barcodes": _barcodes(rec.get("modelEanCode"), specs), "price": {"msrp": _num(rec.get("msrp"))},
        "sold_online": rec.get("obsSellFlag") == "Y",
        "rating": {"average": _num(rec.get("srating2") or rec.get("srating")), "count": _num(rec.get("pcount"))},
        "features": [_html_text(b.get("bulletFeatureDesc")) for b in rec.get("bulletFeatures") or [] if isinstance(b, dict)],
        "specs": specs, "documents": docs, "dimension_image": img(dim.get("imagePathName")),
        "screen_inch": _num(rec.get("inchCode")),
        "energy": {"grade": rec.get("energyLabelName"), "image": img(rec.get("energyLabelImageAddr"))},
        "bundle": rec.get("bundleModelFlag") == "Y",
        "compatible_models": [m.get("model") for m in rec.get("compatibleModels") or [] if isinstance(m, dict)],
        "siblings": rec.get("siblings"),
        "delivery": {"text": rec.get("productDeliveryTag"), "from": rec.get("productDeliveryTagBeginDay"), "to": rec.get("productDeliveryTagEndDay")},
        "raw": rec,
    }


def _us(html: str, url: str) -> Optional[dict]:
    """미국 — __NEXT_DATA__"""
    m = _NEXT_DATA_RE.search(html)
    if not m:
        return None
    try:
        page = json.loads(m.group(1), strict=False)["props"]["pageProps"]
        data = page["productData"]
        rec = data["product"]
    except (ValueError, KeyError, TypeError):
        return None
    if not isinstance(rec, dict) or not rec.get("sku") or _path(url).split("/us", 1)[-1] != _path(rec.get("pdpUrl")).split("/us", 1)[-1]:
        return None
    cat = page.get("pageCategoryData") or {}
    price, stock, ident = rec.get("price") or {}, rec.get("stockStatus") or {}, rec.get("productIdentifier") or {}
    val = lambda k: _num((price.get(k) or {}).get("value"))
    specs = _spec_rows(data.get("allInfo"), "subtitle", "tableData", "term", "description")
    docs = data.get("documents") or {}
    warranty = next((o.get("info") for o in data.get("ownerSection") or [] if isinstance(o, dict) and o.get("info")), None)
    raw = dict(rec)
    raw["mediaAssets"] = [{k: v for k, v in a.items() if k != "blurDataURL"} for a in rec.get("mediaAssets") or [] if isinstance(a, dict)]
    levels = sorted(cat.get("categoryInfo") or [], key=lambda c: str(c.get("level")))
    return {
        "source": "lg_us", "name": rec.get("title"), "model": rec.get("sku"), "sku": rec.get("sku"),   # 주문용 번호(MD….OBS)는 raw.mdsku
        "model_id": rec.get("modelCode"), "status": rec.get("modelStatus"), "bu": cat.get("businessUnit"),
        "category": [c.get("categoryName") for c in levels],
        "menu_category": [{"id": c.get("categoryCode"), "name": c.get("categoryName")} for c in levels],
        "breadcrumb": [b.get("label") for b in page.get("breadcrumbData") or [] if isinstance(b, dict)],
        "barcodes": _barcodes(ident.get("value"), specs),
        "price": {"currency": price.get("currency"), "msrp": val("msrp"), "price": val("finalPrice"), "availability": stock.get("statusCode")},
        "sold_online": rec.get("ctaTypeCode") == "CART",
        "rating": {"average": _num((rec.get("review") or {}).get("points")), "count": _num((rec.get("review") or {}).get("reviewers"))},
        "features": [_html_text(f.get("feature")) for f in rec.get("keyFeatures") or [] if isinstance(f, dict)],
        "specs": specs,
        "documents": [{"type": n, "url": docs.get(k)} for k, n in (("energyGuideLink", "ENERGY GUIDE"), ("specSheetLink", "SPEC SHEET")) if docs.get(k)],
        "warranty": warranty,
        "siblings": [{"sku": o.get("sku"), "value": o.get("variantDescription"), "url": urljoin("https://www.lg.com/us/", str(o.get("pdpUrl") or "").lstrip("/"))}
                     for o in data.get("options") or [] if isinstance(o, dict)],
        "raw": raw,
    }


def extract(html: str, url: str) -> dict:
    """제품 페이지 HTML → 제품 정보. 제품 데이터가 없으면 {}"""
    if not html:
        return {}
    ld = _ld(html)
    main, common = _global(html, url) or _us(html, url), _from_ld(ld, url)
    if not main and not common["model"]:
        return {}
    main = _clean(main or {"source": "ld_json"})
    info = {**_clean(common), **main}
    for k in ("price", "rating"):   # 두 곳의 값을 합친다 (제품 데이터가 먼저)
        info[k] = {**(_clean(common[k]) or {}), **main.get(k, {})}
    p = info["price"]
    if p.get("price") and p.get("msrp"):
        p["above_msrp"] = p["price"] > p["msrp"]
    codes = info.get("barcodes") or []
    info["ean"] = codes[0]["value"] if codes else None
    info["barcode_conflict"] = len({c["value"].lstrip("0") for c in codes}) > 1
    seg = urlparse(url).path.strip("/").split("/")[0].lower()
    info = {"_schema": SCHEMA, "url": url, "site": seg, "country": seg[:2], **info, "seo": _clean(_seo(html))}
    return {k: v for k, v in info.items() if v not in (None, "", [], {})}


def save(html: str, url: str, out: Path) -> bool:
    """out/product.json 을 쓴다. 정보를 못 찾거나 오류가 나도 크롤은 계속된다"""
    try:
        info = extract(html, url)
        if not info:
            print("   ! [제품 정보] 페이지 소스에 제품 데이터가 없음")
            return False
        tmp = Path(out) / (FILE + ".tmp")
        tmp.write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(Path(out) / FILE)
        print(f"   ✓ [제품 정보] {info.get('sku') or info.get('model')} · 스펙 {len(info.get('specs', []))} · 바코드 {info.get('ean', '없음')}")
        return True
    except Exception as e:
        print(f"   ! [제품 정보] 실패 (크롤은 계속): {type(e).__name__} {str(e)[:120]}")
        return False


def backfill(root: Path) -> dict:
    r = {"made": 0, "have": 0, "no_data": 0}
    for d in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith("_")):
        if (d / FILE).exists():
            r["have"] += 1
            continue
        try:
            url = json.loads((d / "source.json").read_text(encoding="utf-8"))["url"]
        except (OSError, ValueError, KeyError):
            continue
        ok = any(save((d / f).read_text(encoding="utf-8", errors="replace"), url, d) for f in RAW_FILES if (d / f).exists())
        r["made" if ok else "no_data"] += 1
    return r


def brief(html: str, url: str) -> dict:
    """비교에 쓰는 값만 (admin-lg.js)"""
    d = extract(html, url)
    p = d.get("price") or {}
    return {"sku": d.get("sku"), "id": d.get("model_id"), "model": d.get("model"), "name": d.get("name"), "st": d.get("status"),
            "cat": d.get("category"), "ean": d.get("ean"), "price": p.get("price") or p.get("msrp"), "cur": p.get("currency")}


def lines():
    """표준 입력의 한 줄 {"html", "url"} 마다 brief() 한 줄. 한 페이지가 잘못돼도 계속한다"""
    for line in sys.stdin:
        try:
            q = json.loads(line)
            out = brief(q["html"], q["url"])
        except Exception as e:
            out = {"error": f"{type(e).__name__} {str(e)[:120]}"}
        try:
            print(json.dumps(out, ensure_ascii=False), flush=True)
        except BrokenPipeError:   # 부른 서버가 꺼짐
            return


if __name__ == "__main__":
    if sys.argv[1:] == ["--lines"]:
        lines()
    elif len(sys.argv) in (2, 3) and sys.argv[1] == "--backfill":
        print(json.dumps(backfill(Path(sys.argv[2]) if len(sys.argv) == 3 else Path(__file__).resolve().parent / "out")))
    else:
        sys.exit("usage: product_info.py --backfill [out_dir]")
