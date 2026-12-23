"""2단계 크롤 (2026-12-19): 그림 일(자르기 · 404 확인)은 빌더가 열린 뒤 crawl_images.py 로"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import crawl_images  # noqa: E402
import crawl_reuse  # noqa: E402


def test_finish_runs_the_image_work_and_clears_the_flag(tmp_path, monkeypatch):
    import pdp_pipeline_sl as P
    calls = []
    monkeypatch.setattr(P, "_crop_images", lambda m: calls.append("crop") or m["sections"][0]["media"][0].update(crop={"y": 1}))
    monkeypatch.setattr(P, "_drop_dead_media", lambda m: calls.append("dead") or m.update(_dead_media_dropped=[{"url": "x"}]))
    (tmp_path / "mirror.json").write_text(json.dumps({"sections": [{"media": [{"pc_url": "https://www.lg.com/a.jpg"}]}], "_images_pending": True}))
    r = crawl_images.finish(tmp_path)
    assert r["ok"] and calls == ["crop", "dead"]
    m = json.loads((tmp_path / "mirror.json").read_text())
    assert "_images_pending" not in m and m["sections"][0]["media"][0]["crop"] == {"y": 1} and m["_dead_media_dropped"]
    assert (tmp_path / "qa_report.json").exists()
    calls.clear()
    assert crawl_images.finish(tmp_path).get("skipped") and not calls   # 이미 끝난 것은 다시 하지 않는다


def test_a_result_whose_image_work_never_finished_is_not_reused(tmp_path, monkeypatch):
    monkeypatch.delenv("CLIA_CRAWL_REUSE", raising=False)
    (tmp_path / "mirror.json").write_text(json.dumps({"sections": [], "_src": "k1", "_images_pending": True}))
    assert not crawl_reuse.reuse(tmp_path, "k1")
    (tmp_path / "mirror.json").write_text(json.dumps({"sections": [], "_src": "k1"}))
    assert crawl_reuse.reuse(tmp_path, "k1")


def test_fast_paths_skip_the_image_work_only_when_deferring():
    src = (Path(__file__).resolve().parents[1] / "crawler-py" / "pdp_pipeline_sl.py").read_text(encoding="utf-8")
    assert "    if not DEFER_IMAGES:\n        _crop_images(mirror)\n" in src
    assert "    if not DEFER_IMAGES:\n        _drop_dead_media(mirror, items)\n" in src
    assert src.count('**({"_images_pending": True} if DEFER_IMAGES else {})') == 2
    routes = (Path(__file__).resolve().parents[1] / "crawler-routes.js").read_text(encoding="utf-8")
    assert "if (!jj.low && !jj.prio && process.env.CRAWL_DEFER_IMAGES !== '0') env.CRAWL_DEFER_IMAGES = '1'" in routes
    assert "j.images === 'pending'));" in routes   # 페이지 생성은 그림 일이 끝난 미러로 (crawlingNow)


def test_the_first_phase_leaves_the_check_report_to_the_image_work(tmp_path, monkeypatch):
    """1단계는 점검(HTML 한 번 더 통째 파싱)을 하지 않고 지난 점검도 지운다 — 2단계가 최종 mirror 로 같은 함수를 돌린다"""
    import pdp_pipeline_sl as P
    monkeypatch.setattr(P, "content_checks", lambda m, h="": {"checks": {"sections": len(m.get("sections", []))}})
    (tmp_path / "qa_report.json").write_text('{"old": true}')
    monkeypatch.setattr(P, "DEFER_IMAGES", True)
    P._write_qa(tmp_path, {"sections": []}, "<html></html>")
    assert not (tmp_path / "qa_report.json").exists()
    monkeypatch.setattr(P, "DEFER_IMAGES", False)
    P._write_qa(tmp_path, {"sections": [1]}, "<html></html>")
    assert json.loads((tmp_path / "qa_report.json").read_text()) == {"checks": {"sections": 1}}
    src = (Path(__file__).resolve().parents[1] / "crawler-py" / "pdp_pipeline_sl.py").read_text(encoding="utf-8")
    assert src.count("_write_qa(out, mirror, html)") == 2
