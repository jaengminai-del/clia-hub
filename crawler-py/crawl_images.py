"""2단계 크롤 — 그림 일 (2026-12-19 사용자 결정 「크롤 10배 빠르게」).

빠른 컴포넌트 경로가 CRAWL_DEFER_IMAGES=1 로 mirror.json 을 먼저 쓰고(_images_pending) 끝나면, 서버(crawler-routes.js)가
이 스크립트로 이어서 한다: 배지 · 텍스트 자리 자르기(image_crop) → LG 가 내주지 않는 그림(404 · 자리표시) 빼기 → 점검(qa_report).
둘 다 lg.com 그림을 받아 초당 상한(lg_rate) 안에서 돈다 — 첫 크롤 시간의 대부분이라 빌더를 기다리게 하지 않는다.

  python crawl_images.py <out 폴더>   → 마지막 줄 JSON {"ok": true, "changed": n}
"""
import json
import os
import sys
from pathlib import Path


def finish(out: Path) -> dict:
    fp = out / "mirror.json"
    mirror = json.loads(fp.read_text(encoding="utf-8"))
    if not mirror.get("_images_pending"):
        return {"ok": True, "skipped": "not pending"}
    import pdp_pipeline_sl as P
    before = json.dumps(mirror, sort_keys=True, ensure_ascii=False)
    P._crop_images(mirror)
    P._drop_dead_media(mirror)
    mirror.pop("_images_pending", None)
    html = (out / "pc.html").read_text(encoding="utf-8") if (out / "pc.html").exists() else ""
    (out / "qa_report.json").write_text(json.dumps(P.content_checks(mirror, html), ensure_ascii=False, indent=2), encoding="utf-8")
    tmp = out / "mirror.json.part"
    tmp.write_text(json.dumps(mirror, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, fp)   # 한 번에 바꾼다 — 읽는 쪽이 반쯤 쓴 파일을 보지 않게
    return {"ok": True, "changed": int(before != json.dumps(dict(mirror, _images_pending=True), sort_keys=True, ensure_ascii=False))}


if __name__ == "__main__":
    os.environ.pop("CRAWL_DEFER_IMAGES", None)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    try:
        r = finish(Path(sys.argv[1]))
    except Exception as e:
        r = {"ok": False, "error": str(e)[:300]}
    print(json.dumps(r))
    sys.exit(0 if r.get("ok") else 1)
