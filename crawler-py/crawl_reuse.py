"""다시 크롤인데 제품 내용이 그대로면 지난 결과를 그대로 쓴다 (2026-12-19).

페이지를 받고 읽은 뒤의 일 — 배지 · 오버레이 자르기, 그림 확인, 화질 올리기, 내용 점검 — 이 크롤 시간의 대부분이다.
읽은 결과가 지난번과 같으면 그 일의 결과도 같으므로 다시 하지 않는다.

열쇠 = 크롤러 코드(crawler-py/*.py) + MIRROR_GEN + URL + 다듬기 전 미러(페이지에서 읽은 섹션 · 글 · 그림 · 갤러리)
       + 페이지의 lg.com 그림 주소 묶음(/content/dam/… — 다듬기가 페이지에서 더 큰 그림 · UI 그림을 찾는다).
⚠️ 페이지 HTML 통째로는 열쇠가 못 된다: 요청마다 · 몇 분마다 바뀌는 부분이 있다(Akamai mPulse 세션 값 · 시각 ·
   돌아가는 인기 검색어 · Next.js 데이터 조각 — 2026-12-19 TH SCQ13A 실측). 읽은 결과는 그대로였다.
결과(mirror.json)에 `_src` 로 남기고, 다음 크롤이 같은 열쇠를 만들면 그 결과를 쓴다.
다시 크롤(force)은 지난 결과를 `.prev/` 로 옮겨 두므로(crawler-routes.js stashPrev) 그쪽도 본다.
7일이 지난 결과는 쓰지 않는다(그림 확인 기록 media_seen 과 같은 기한). CLIA_CRAWL_REUSE=0 이면 끔.
"""
import hashlib
import json
import os
import re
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


_DAM = re.compile(r'/content/dam/[^"\'\s)\\<>,]+')


def key(mirror: dict, html: str, url: str, gen) -> str:
    """다듬기(_polish_mirror) 전에 부른다 — 다듬기가 mirror 를 바꾼다"""
    h = hashlib.sha1(_code())
    h.update(f"|{gen}|{url}|".encode())
    h.update(json.dumps(mirror, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8", "replace"))
    h.update("\n".join(sorted(set(_DAM.findall(html or "")))).encode("utf-8", "replace"))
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
            prev = json.loads(fp.read_text(encoding="utf-8"))
            if prev.get("_src") != k or prev.get("_images_pending"):   # 그림 일(2단계)을 못 마친 결과는 쓰지 않는다 (2026-12-19)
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
