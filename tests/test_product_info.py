"""페이지 소스의 제품 정보 → product.json (product_info, 2026-12-22)"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import product_info as P  # noqa: E402

TH = "https://www.lg.com/th/laundry/wash-tower/wt1/"
US = "https://www.lg.com/us/washers/lg-wm1-washer"
LD = {"@type": "Product", "@id": TH, "name": "Tower", "mpn": "WT1",
      "offers": {"priceCurrency": "THB", "price": "42210", "availability": "https://schema.org/InStock"}}
REC = {"sku": "WT1.ABW.EATH.TH.C", "modelName": "WT1", "modelUrlPath": "/th/laundry/wash-tower/wt1/", "modelStatusCode": "ACTIVE",
       "modelYear": "2024", "modelEanCode": "8806096167861", "msrp": 35990, "classificationFlagLv1": "HS", "classificationFlagLv2": "Appliance",
       "classificationFlagLv3": "Washer & Dryer", "classificationFlagLv4": "$undefined", "obsSellFlag": "Y"}


def page(data, ld=LD):
    """Next.js 처럼 데이터를 조각으로 나눠 담은 페이지"""
    t = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    half = len(t) // 2
    push = "".join(f"<script>self.__next_f.push([1,{json.dumps(c)}])</script>" for c in (t[:half], t[half:]))
    return f'<html><head><title>WT1</title><script type="application/ld+json">{json.dumps(ld)}</script></head><body>{push}</body></html>'


def test_global_page_takes_this_product_not_the_recommended_one():
    other = {**REC, "sku": "OTHER.X", "modelUrlPath": "/th/other/", "extra1": "a", "extra2": "b"}
    i = P.extract(page([{"productInfo": other}, {"productInfo": REC}, {"productSpecComplianceDocList": [
        {"docTypeName": "ENERGY LABEL", "originalFileName": "a.pdf", "pdfUrl": "DOC_ID=1&TC=DwnCmd"}]}]), TH)
    assert (i["sku"], i["status"], i["year"]) == ("WT1.ABW.EATH.TH.C", "ACTIVE", "2024")
    assert i["category"] == ["HS", "Appliance", "Washer & Dryer"]   # "$undefined" 는 값이 아니다
    assert i["documents"][0]["url"] == "https://www.lg.com/th/lgecs.downloadFile.ldwf?DOC_ID=1&TC=DwnCmd"


def test_same_product_under_another_category_address():
    html = page({"productInfo": REC})
    assert P.extract(html, "https://www.lg.com/th/laundry/all-laundry/wt1/")["sku"] == REC["sku"]
    assert "sku" not in P.extract(html, "https://www.lg.com/vn/laundry/wash-tower/wt1/")   # 다른 나라
    assert "sku" not in P.extract(html, "https://www.lg.com/th/laundry/wash-tower/wt2/")


def test_disagreeing_values_are_kept_and_flagged():
    spec = [{"sku": REC["sku"], "techSpecs": [{"title": "Barcode", "spec": [{"name": "Barcode", "value": "8806096721513"}]}]}]
    i = P.extract(page([{"productInfo": REC}, {"specInfo": spec}]), TH)
    assert [b["value"] for b in i["barcodes"]] == ["8806096167861", "8806096721513"]
    assert i["barcode_conflict"] is True
    assert i["price"] == {"currency": "THB", "price": 42210, "availability": "InStock", "msrp": 35990, "above_msrp": True}


def test_us_page():
    data = {"props": {"pageProps": {
        "productData": {"product": {"sku": "WM1", "mdsku": "MD1.OBS", "modelStatus": "ACTIVE", "pdpUrl": "/washers/lg-wm1-washer", "title": "Washer",
                                    "productIdentifier": {"type": "UPC", "value": "195174052990"},
                                    "price": {"currency": "USD", "msrp": {"value": 0}, "finalPrice": {"value": 799}}},
                        "allInfo": [{"subtitle": "Capacity", "tableData": [{"term": "Capacity", "description": "4.5 cu. ft."}]}]},
        "pageCategoryData": {"businessUnit": "HA", "categoryInfo": [{"categoryName": "Washers", "level": "2"}, {"categoryName": "Appliances", "level": "1"}]}}}}
    html = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(data)}</script></html>'
    i = P.extract(html, US)
    assert (i["sku"], i["ean"], i["category"]) == ("WM1", "195174052990", ["Appliances", "Washers"])
    assert i["price"] == {"currency": "USD", "price": 799}   # msrp 0 = 가격 없음
    assert i["specs"] == [{"group": "Capacity", "name": "Capacity", "value": "4.5 cu. ft."}]
    assert P.extract(html, US + "-other") == {}   # 다른 제품 페이지


def test_no_product_data_never_breaks_the_crawl(tmp_path):
    assert P.save("<html><p>Access denied</p></html>", TH, tmp_path) is False
    assert P.save(None, TH, tmp_path) is False
    assert P.save(page({"productInfo": REC}, ld=["x", 1]), TH, tmp_path / "missing") is False
    assert not list(tmp_path.iterdir())


def test_backfill_uses_saved_html(tmp_path):
    d = tmp_path / "wt1"
    d.mkdir()
    (d / "source.json").write_text(json.dumps({"url": TH}))
    (d / "pc_raw.html").write_text(page({"productInfo": REC}), encoding="utf-8")
    assert P.backfill(tmp_path) == {"made": 1, "have": 0, "no_data": 0}
    assert json.loads((d / "product.json").read_text())["sku"] == REC["sku"]
    assert P.backfill(tmp_path)["have"] == 1


def test_only_uses_packages_in_requirements():
    """운영 이미지에는 requirements.txt 의 것만 있다 — lxml 이 없어도 읽어야 한다 (2026-12-22)"""
    import json, subprocess, sys
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    root = root if (root / "product_info.py").exists() else root / "crawler-py"
    page = '<html><head><title>T</title><script type="application/ld+json">{"@type":"Product","name":"N","sku":"A1.ATH","model":"A1"}</script></head></html>'
    code = "import sys; sys.modules['lxml'] = None; import product_info; product_info.lines()"
    r = subprocess.run([sys.executable, "-c", code], cwd=root, input=json.dumps({"html": page, "url": "https://www.lg.com/th/tvs/a1/"}) + "\n", capture_output=True, text=True)
    assert "error" not in json.loads(r.stdout), r.stdout + r.stderr
