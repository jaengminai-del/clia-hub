"""lg.com 그림이 살아 있는지 — 크롤끼리 나눠 쓰는 기록 (2026-12-18).

크롤 하나가 lg.com 에 보내는 요청 70개쯤 중 60개쯤이 그림 확인이다(_clean_media 의 curl 0-1023 · 배지/오버레이 자르기 · PC/모바일 짝).
같은 제품을 다시 크롤하면(벌크 다시 크롤 · force) 같은 그림을 다시 확인했고, 한 크롤 안에서도 단계마다 같은 그림을 또 받았다
(2026-12-18 실측 TH SCQ13A: 69 요청 · 주소 58개).
여기에 「받아 봤더니 있었다 / 없었다」를 적어 두면 다음 확인은 lg.com 에 가지 않는다. 화이트리스트 상한(초당 10) 안에서 크롤을 빠르게 하는 길은
요청 수를 줄이는 것뿐이다.

  get(url)          → None(모름) · "" (있음) · "HTTP 404" 같은 이유(없음)
  ok(url) · bad(url, why)
  save()            → 파일에 합쳐 쓴다 (다른 크롤 프로세스가 쓴 것과 합친다). 프로세스가 끝날 때도 저절로

있음은 7일, 없음은 1일 믿는다. CLIA_MEDIA_SEEN=0 이면 끔.
"""
from __future__ import annotations

import atexit
import json
import os
import threading
import time
from pathlib import Path

OK_TTL = 7 * 86400
BAD_TTL = 86400
MAX_ITEMS = 200_000
_PATH = Path(os.environ.get("CLIA_MEDIA_SEEN_FILE") or Path(__file__).resolve().parents[1] / "media-cache" / "media-seen.json")
_lock = threading.Lock()
_mem: dict[str, list] = {}     # url → [at, why]  (why "" = 있음)
_new: dict[str, list] = {}     # 이 프로세스가 새로 안 것 (save 때 파일에 합친다)
_loaded = False


def _on() -> bool:
    return os.environ.get("CLIA_MEDIA_SEEN", "1") != "0"


def _fresh(v, t) -> bool:
    return isinstance(v, list) and len(v) == 2 and t - float(v[0]) < (OK_TTL if not v[1] else BAD_TTL)


def _read() -> dict:
    try:
        d = json.loads(_PATH.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _load():
    global _loaded
    if _loaded:
        return
    _loaded = True
    t = time.time()
    _mem.update({k: v for k, v in _read().items() if _fresh(v, t)})


def get(url: str):
    if not url or not _on():
        return None
    with _lock:
        _load()
        v = _mem.get(url)
        if v is None or not _fresh(v, time.time()):
            return None
        return v[1]


def _put(url: str, why: str):
    if not url or not _on():
        return
    with _lock:
        _load()
        v = [time.time(), why]
        _mem[url] = v
        _new[url] = v


def ok(url: str):
    _put(url, "")


def bad(url: str, why: str):
    _put(url, why or "dead")


def save():
    if not _on():
        return
    with _lock:
        if not _new:
            return
        new = dict(_new)
        _new.clear()
    try:
        import fcntl
        _PATH.parent.mkdir(parents=True, exist_ok=True)
        with open(str(_PATH) + ".lock", "w") as lk:
            fcntl.flock(lk, fcntl.LOCK_EX)   # 동시에 끝난 크롤끼리 서로 덮어쓰지 않게
            t = time.time()
            d = {k: v for k, v in _read().items() if _fresh(v, t)}
            d.update(new)
            if len(d) > MAX_ITEMS:   # 오래된 것부터 버린다
                d = dict(sorted(d.items(), key=lambda kv: kv[1][0])[-MAX_ITEMS:])
            tmp = _PATH.with_suffix(f".{os.getpid()}.tmp")
            tmp.write_text(json.dumps(d, separators=(",", ":")), encoding="utf-8")
            os.replace(tmp, _PATH)
    except Exception:   # 기록은 덤 — 크롤을 막지 않는다
        pass


atexit.register(save)
