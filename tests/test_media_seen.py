"""그림 확인 기록 (media_seen, 2026-12-18) — 다시 크롤하면 lg.com 에 같은 그림을 묻지 않는다"""
import importlib
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))


def load(tmp_path, monkeypatch):
    monkeypatch.setenv("CLIA_MEDIA_SEEN_FILE", str(tmp_path / "seen.json"))
    monkeypatch.delenv("CLIA_MEDIA_SEEN", raising=False)
    import media_seen
    return importlib.reload(media_seen)


def test_next_crawl_reads_what_this_crawl_saw(tmp_path, monkeypatch):
    m = load(tmp_path, monkeypatch)
    assert m.get("https://www.lg.com/a.jpg") is None
    m.ok("https://www.lg.com/a.jpg")
    m.bad("https://www.lg.com/b.jpg", "HTTP 404")
    m.save()
    m2 = load(tmp_path, monkeypatch)   # 다음 크롤 프로세스
    assert m2.get("https://www.lg.com/a.jpg") == ""
    assert m2.get("https://www.lg.com/b.jpg") == "HTTP 404"


def test_two_crawls_saving_at_once_keep_both(tmp_path, monkeypatch):
    m = load(tmp_path, monkeypatch)
    m.ok("https://www.lg.com/a.jpg")
    other = {"https://www.lg.com/c.jpg": [time.time(), ""]}   # 다른 크롤이 먼저 써 둔 것
    (tmp_path / "seen.json").write_text(json.dumps(other))
    m.save()
    d = json.loads((tmp_path / "seen.json").read_text())
    assert set(d) == {"https://www.lg.com/a.jpg", "https://www.lg.com/c.jpg"}


def test_old_answers_expire(tmp_path, monkeypatch):
    now = time.time()
    (tmp_path / "seen.json").write_text(json.dumps({
        "https://www.lg.com/ok-old.jpg": [now - 8 * 86400, ""],
        "https://www.lg.com/bad-old.jpg": [now - 2 * 86400, "HTTP 404"],
        "https://www.lg.com/bad-new.jpg": [now - 3600, "HTTP 404"],
    }))
    m = load(tmp_path, monkeypatch)
    assert m.get("https://www.lg.com/ok-old.jpg") is None
    assert m.get("https://www.lg.com/bad-old.jpg") is None
    assert m.get("https://www.lg.com/bad-new.jpg") == "HTTP 404"


def test_off_switch(tmp_path, monkeypatch):
    m = load(tmp_path, monkeypatch)
    monkeypatch.setenv("CLIA_MEDIA_SEEN", "0")
    m.ok("https://www.lg.com/a.jpg")
    assert m.get("https://www.lg.com/a.jpg") is None
