"""다시 크롤인데 lg.com 페이지가 그대로면 지난 결과를 그대로 쓴다 (2026-12-19).

크롤 시간의 대부분은 페이지를 받은 뒤다: 컴포넌트 읽기 · 배지 자르기 · 그림 확인. 페이지(HTML)와 크롤러 코드가
지난번과 같으면 결과도 같으므로, 그 일을 다시 하지 않는다 → 다시 크롤 = lg.com 페이지 한 번 받기.

열쇠 = 페이지 HTML(요청마다 바뀌는 Akamai boomerang 스크립트만 뺌) + 크롤러 코드(crawler-py/*.py) + MIRROR_GEN + URL.
결과(mirror.json)에 `_src` 로 남기고, 다음 크롤이 같은 열쇠를 만들면 그 결과를 쓴다.
다시 크롤(force)은 지난 결과를 `.prev/` 로 옮겨 두므로(crawler-routes.js stashPrev) 그쪽도 본다.
7일이 지난 결과는 쓰지 않는다(그림 확인 기록 media_seen 과 같은 기한). CLIA_CRAWL_REUSE=0 이면 끔.
"""
import hashlib
import json
import os
import shutil
import time
from pathlib import Path

MAX_AGE_S = 7 * 86400
_HERE = Path(__file__).resolve().parent
_CODE = None


def _on() -> bool:
    return os.environ.get("CLIA_CRAWL_REUSE", "1") != "0"


def _code() -> bytes:
    global _CODE
    if _CODE is None:
        h = hashlib.sha1()
        for p in sorted(_HERE.glob("*.py")):
            h.update(p.name.encode())
            h.update(p.read_bytes())
        _CODE = h.digest()
    return _CODE


def _strip_volatile(html: str) -> str:
    """요청마다 바뀌는 부분만 뺀다 — Akamai mPulse(boomerang) 인라인 스크립트(세션 값이 들어 있다)"""
    out, i = [], 0
    while True:
        j = html.find("go-mpulse.net/boomerang", i)
        if j < 0:
            break
        a = html.rfind("<script", i, j)
        b = html.find("</script>", j)
        if a < 0 or b < 0:
            break
        out.append(html[i:a])
        i = b + len("</script>")
    out.append(html[i:])
    return "".join(out)


def key(html: str, url: str, gen) -> str:
    h = hashlib.sha1(_code())
    h.update(f"|{gen}|{url}|".encode())
    h.update(_strip_volatile(html or "").encode("utf-8", "replace"))
    return h.hexdigest()


def reuse(out: Path, k: str) -> bool:
    """out(또는 out/.prev)의 mirror.json 이 같은 열쇠로 만든 것이면 out 에 되살리고 True"""
    if not _on() or not k:
        return False
    for d in (out, out / ".prev"):
        fp = d / "mirror.json"
        try:
            if time.time() - fp.stat().st_mtime > MAX_AGE_S:
                continue
            if json.loads(fp.read_text(encoding="utf-8")).get("_src") != k:
                continue
        except (OSError, ValueError):
            continue
        if d != out:
            for f in ("qa_report.json", "components.json", "mirror.json"):   # mirror 를 마지막에 — 끝났다는 표시
                if (d / f).exists():
                    shutil.copyfile(d / f, out / f)
        else:
            os.utime(fp)
        return True
    return False
