#!/usr/bin/env python3
"""qa-lab 의 가짜 파이썬 (CRAWLER_PYTHON). 바깥으로 나가거나 유료 AI 를 부르는 일만 합성 결과로 바꾼다. 나머지는 진짜 파이썬 그대로.

  lg_worker.py             lg.com 응답 → 합성 사이트맵 · 제품 페이지 · 그림 (QA_LAB_SITE 의 site.json)
  pdp_pipeline.py          크롤 → 합성 mirror.json · qa_report.json · product.json · pc.html
  -m content_gen.slices    PDP 그리기 → Pillow 로 만든 JPEG 3장 (브라우저 없음)
  -m content_gen.pdp_summary   AI 요약 → 고정 문장
  fullshot · review_prep · crawl_images   아무것도 하지 않고 실패로 끝난다
부른 것은 모두 QA_LAB_LOG 에 한 줄씩 남는다.
"""
import base64
import hashlib
import io
import json
import os
import re
import sys
import time
import zipfile
from pathlib import Path

ARGS = sys.argv[1:]
WHAT = ARGS[1] if ARGS[:1] == ["-m"] else Path(ARGS[0]).name if ARGS else ""
SITE = json.loads(Path(os.environ["QA_LAB_SITE"]).read_text(encoding="utf-8"))
LG = "https://www.lg.com"


def note(kind, **kw):
    with open(os.environ["QA_LAB_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": kind, **kw}, ensure_ascii=False) + "\n")


def jpeg(w, h, seed, text=""):
    from PIL import Image, ImageDraw
    c = hashlib.sha1(seed.encode()).digest()
    im = Image.new("RGB", (w, h), (225 + c[0] % 25, 225 + c[1] % 25, 225 + c[2] % 25))
    d = ImageDraw.Draw(im)
    d.rectangle([w * .08, h * .3, w * .92, h * .85], fill=(60 + c[3] % 120, 60 + c[4] % 120, 60 + c[5] % 120))
    d.text((w * .08, h * .1), text.encode("ascii", "ignore").decode()[:80], fill=(20, 20, 20))
    b = io.BytesIO()
    im.save(b, "JPEG", quality=85)
    return b.getvalue()


def product(url):
    model = url.rstrip("/").rsplit("/", 1)[-1].lower()
    return next((p for p in SITE["products"] if p["path"].rstrip("/").endswith("/" + model)), None)


def page(p):
    u = LG + p["path"]
    return (f'<html><head><link rel="canonical" href="{u}"><script type="application/ld+json">{{"@type":"Product"}}</script>'
            f'<title>{p["title"]}</title></head><body><h1>{p["title"]}</h1></body></html>')


def lg_worker():
    for line in sys.stdin:
        r = json.loads(line)
        if r.get("op"):
            print(json.dumps({"id": r["id"]}), flush=True)
            continue
        url, path = r["url"], re.sub(r"^https?://[^/]+", "", r["url"]).split("?")[0]
        note("lg", url=url)
        out = {"id": r["id"], "status": 404, "url": url, "ctype": "text/html", "text": "<html><head></head></html>", "ms": 1}
        if r["kind"] == "image":
            out = {"id": r["id"], "status": 200, "url": url, "ctype": "image/jpeg", "b64": base64.b64encode(jpeg(800, 600, path, path.rsplit("/", 1)[-1])).decode(), "ms": 1}
        elif path.endswith("/sitemap.xml"):
            site = path.split("/")[1]
            out.update(status=200, ctype="text/xml", text='<?xml version="1.0"?><urlset>' + "".join(
                f'<url><loc>{LG}{p["path"]}</loc><lastmod>2026-12-01</lastmod></url>' for p in SITE["products"] if p["path"].split("/")[1] == site) + "</urlset>")
        else:
            p = product(url)
            if p and not p.get("gone"):
                out.update(status=200, text=page(p))
        print(json.dumps(out), flush=True)


def crawl():
    url, p = ARGS[1], product(ARGS[1])
    note("crawl", url=url)
    out = Path.cwd() / "out" / re.sub(r"[^\w]+", "-", re.sub(r"https?://", "", url)).rstrip("-")
    if not p or p.get("gone"):
        print("Error: errors/404")
        sys.exit(1)
    write_product(out, p)


def write_product(out, p):
    out.mkdir(parents=True, exist_ok=True)
    img = lambda n: f'{LG}/content/dam/qa/{p["model"].lower()}/{n}.jpg'
    sec = [{"order": i, "component_id": "ST0003", "layout_type": "hero_full_width", "columns": 1, "column_count": 1, "text_alignment": "center",
            "text": f'## {p["model"]} {t}\n{p["title"]} — {t}', "specs": [], "item_group": False, "group_heading": "", "source_keys": [f"ST0003:{i}"],
            "text_roles": [], "media": [{"type": "image", "pc_url": img(f"f{i}"), "mo_url": img(f"f{i}"), "alt": t, "width": 1600, "height": 900}]}
           for i, t in enumerate(p.get("features") or ["Feature one", "Feature two", "Feature three"], 1)]
    sec.append({"order": 9, "component_id": "PD0008", "layout_type": "spec_table", "columns": 1, "column_count": 1, "text": "", "group_heading": "", "item_group": False,
                "source_keys": ["PD0008:0"], "text_roles": [], "media": [], "specs": [{"label": "รุ่น", "value": p["model"]}, {"label": "ปี", "value": "2026"}]})
    save = lambda n, d: (out / n).write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    save("source.json", {"url": LG + p["path"], "crawled_at": time.time()})
    save("qa_report.json", {"coverage": {"source_ownership": 2, "missing_texts": [], "missing_images": [],
         "source_specs": [{"component_id": "PD0008", "source_key": "PD0008:0", "rows": sec[-1]["specs"]}]}, "checks": {}})
    save("product.json", {"_schema": 1, "url": LG + p["path"], "country": p["path"].split("/")[1], "model": p["model"], "status": "ACTIVE"})
    (out / "pc.html").write_text(page(p), encoding="utf-8")
    save("mirror.json", {"product_title": p["title"], "sections": sec, "_gallery": [{"type": "image", "pc_url": img("g1"), "url": img("g1"), "width": 1600, "height": 1200}]})


def slices():
    req, zp = json.loads(sys.stdin.buffer.read().decode("utf-8")), Path(ARGS[2])
    html, d = req["html"], Path(req["imagesDir"])
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", re.sub(r"<style.*?</style>", " ", html, flags=re.S))).strip()
    note("slices", chars=len(html))
    d.mkdir(parents=True, exist_ok=True)
    n, ims = 3, []
    for i in range(1, n + 1):
        b = jpeg(1000, 1400, hashlib.sha1((html + str(i)).encode()).hexdigest(), f"{i}/{n}")
        (d / f"slice-{i:02d}.jpg").write_bytes(b)
        ims.append({"file": f"slice-{i:02d}.jpg", "width": 1000, "height": 1400, "css_height": 1204, "bytes": len(b), "slice": i, "text": text[(i - 1) * 300:i * 300]})
    tables = [{"sourceKeys": ["PD0008:0"], "part": "", "rows": [list(map(lambda c: re.sub(r"<[^>]+>", "", c).strip(), re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", tr, flags=re.S)))
               for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", t, flags=re.S)], "regions": [{"slice": 3, "x": 0, "y": .5, "w": 1, "h": .3}]}
              for t in re.findall(r"<table.*?</table>", html, flags=re.S)]
    m = {"images_loaded": "3/3", "broken": [], "sections": {}, "spec_sections": {}, "has_table": bool(tables), "spec_tables": tables, "images": ims}
    (d / "manifest.json").write_text(json.dumps(m, ensure_ascii=False), encoding="utf-8")
    (d / "doc.json").write_text(json.dumps({"v": 1, "vw": 860, "html": html, "content_left": 0, "content_width": 860, "height": 3612, "cuts": [0, 1204, 2408, 3612]}, ensure_ascii=False), encoding="utf-8")
    with zipfile.ZipFile(zp, "w") as z:
        for im in ims:
            z.write(d / im["file"], im["file"])
    print(json.dumps({"manifest": ims, "images_loaded": "3/3", "name": "slice", "log": "qa-lab"}))


def summary():
    m = json.loads((Path(ARGS[2]) / "mirror.json").read_text(encoding="utf-8"))
    note("summary", url=ARGS[3])
    t = f'{m["product_title"]}\n\nจุดเด่นสินค้า\n• คุณสมบัติหลักของสินค้า\n• ใช้งานง่ายทุกวัน'
    d = {"text": t, "html": "".join(f"<p>{x}</p>" for x in t.split("\n") if x), "chars": len(t), "model": "qa-lab", "conflicts": []}
    (Path(ARGS[2]) / "summary.json").write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(d))


FAKE = {"lg_worker.py": lg_worker, "pdp_pipeline.py": crawl, "content_gen.slices": slices, "content_gen.pdp_summary": summary}
if __name__ == "__main__":
    if WHAT == "seed":   # qa-lab.cjs: 이미 크롤돼 있던 제품
        for p in SITE["products"]:
            if p.get("known"):
                write_product(Path(ARGS[1]) / re.sub(r"[^\w]+", "-", "www.lg.com" + p["path"]).rstrip("-"), p)
    elif WHAT in FAKE:
        FAKE[WHAT]()
    elif re.match(r"(fullshot|review_prep|crawl_images|preview_worker|geo_gen)", WHAT):
        note("skipped", what=WHAT)
        sys.exit(1)
    else:
        os.execvp("python3", ["python3", *ARGS])
