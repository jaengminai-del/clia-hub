"""다시 크롤인데 읽은 내용이 그대로면 지난 결과를 쓴다 (crawl_reuse, 2026-12-19)"""
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import crawl_reuse  # noqa: E402

URL = "https://www.lg.com/th/air-conditioner-inverter/wifi-air-air-conditioner/scq13a/"
IMG = "/content/dam/channel/wcms/th/images/a.jpg"
MIRROR = {"sections": [{"title": "Dual Inverter", "media": [{"pc_url": "https://www.lg.com" + IMG}]}]}


def page(keyword, img=IMG):
    """요청마다 바뀌는 것(세션 값 · 인기 검색어 · 시각)은 바뀌어도 그림 주소 묶음은 그대로"""
    return f'<html><script>boomerang "{keyword}"</script><body data-t="{keyword}"><img src="{img}"></body></html>'


def test_key_follows_what_the_crawler_read_not_the_volatile_page_parts():
    k = crawl_reuse.key(MIRROR, page("monitor"), URL, 2)
    assert crawl_reuse.key(MIRROR, page("qned90"), URL, 2) == k
    assert crawl_reuse.key({"sections": [{"title": "New"}]}, page("monitor"), URL, 2) != k
    assert crawl_reuse.key(MIRROR, page("monitor", IMG.replace("a.jpg", "b.jpg")), URL, 2) != k   # 다듬기가 읽는 그림이 바뀜
    assert crawl_reuse.key(MIRROR, page("monitor"), URL, 3) != k
    assert crawl_reuse.key(MIRROR, page("monitor"), URL + "x", 2) != k


def test_forced_recrawl_restores_the_last_result_from_prev(tmp_path, monkeypatch):
    monkeypatch.delenv("CLIA_CRAWL_REUSE", raising=False)
    k = crawl_reuse.key(MIRROR, page("a"), URL, 2)
    prev = tmp_path / ".prev"
    prev.mkdir()
    (prev / "mirror.json").write_text(json.dumps({"sections": [1], "_src": k}))
    (prev / "qa_report.json").write_text("{}")
    assert crawl_reuse.reuse(tmp_path, crawl_reuse.key(MIRROR, page("zz"), URL, 2))
    assert json.loads((tmp_path / "mirror.json").read_text())["sections"] == [1]
    assert (tmp_path / "qa_report.json").exists()


def test_changed_content_old_result_or_off_switch_crawls_again(tmp_path, monkeypatch):
    k = crawl_reuse.key(MIRROR, page("a"), URL, 2)
    fp = tmp_path / "mirror.json"
    fp.write_text(json.dumps({"_src": k}))
    assert not crawl_reuse.reuse(tmp_path, crawl_reuse.key({"sections": []}, page("a"), URL, 2))
    (tmp_path / "other").mkdir()
    (tmp_path / "other" / "mirror.json").write_text(json.dumps({"sections": []}))   # 예전 결과(_src 없음)
    assert not crawl_reuse.reuse(tmp_path / "other", k)
    monkeypatch.setenv("CLIA_CRAWL_REUSE", "0")
    assert not crawl_reuse.reuse(tmp_path, k)
    monkeypatch.delenv("CLIA_CRAWL_REUSE")
    assert crawl_reuse.reuse(tmp_path, k)
    old = time.time() - crawl_reuse.MAX_AGE_S - 60
    os.utime(fp, (old, old))
    assert not crawl_reuse.reuse(tmp_path, k)


def test_crawler_code_is_part_of_the_key(monkeypatch):
    k = crawl_reuse.key(MIRROR, page("a"), URL, 2)
    monkeypatch.setattr(crawl_reuse, "_CODE", b"another deploy")
    assert crawl_reuse.key(MIRROR, page("a"), URL, 2) != k
