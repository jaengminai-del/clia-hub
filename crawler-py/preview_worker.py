"""preview_worker.py — 상세 이미지(슬라이스) 작은 미리보기 만들기 (2026-11-26, 벌크 Check)

slice-preview.js 가 한 번 띄워 두고 계속 쓴다 (요청마다 파이썬을 새로 띄우지 않게).
stdin 한 줄 = {"id", "src", "dst", "w"[, "q"]} → src 를 폭 w(기본 400)로 줄여 dst(JPEG)에 저장 → stdout 한 줄 {"id", "ok"[, "error"]}
허브 Feature 썸네일(img-thumb.js, 2026-11-30): "h" 가 있으면 w×h 상자 안에 맞추고, "fmt": "webp" 면 WebP(투명 그대로)로 저장
"q" (2026-12-02): 품질 (기본 WebP 78 · JPEG 80) — 하나씩 보기용 1000 WebP 는 80
"loose": true (2026-12-22): 끝이 조금 잘린 그림도 받는다 (open_loose)
"op": "tiles" (2026-12-09, 벌크 Compare with LG.com): 긴 캡처 src 를 위에서부터 높이 step 씩 잘라 dst-0.webp, dst-1.webp … 로 저장 → {"id", "ok", "n", "w", "h"}
"op": "sharp" (2026-12-03, PDP Clinic · archive.js): src 를 원래 크기로 디코드해 {"id", "ok", "w", "h", "sharp", "n"} (img_sharpness.py) — 파일은 만들지 않는다
"""
import json
import os
import sys

from PIL import Image, ImageFile


def open_loose(src):
    """끝이 조금 잘린 그림 (판매처 원본이 원래 그런 경우 — 브라우저는 그대로 보여 준다)도 읽는다. "loose": true 인 일만 (경쟁사 콘텐츠 올리기).
    아래쪽 10% 넘게 한 색으로만 채워졌으면 많이 잘린 것으로 보고 원래 오류를 낸다 — 반쪽 그림을 조용히 저장하지 않게."""
    im = Image.open(src)
    try:
        im.load()
        return im
    except OSError as e:
        if "truncated" not in str(e):
            raise
        im.close()
        ImageFile.LOAD_TRUNCATED_IMAGES = True
        try:
            im = Image.open(src)
            im.load()
        finally:
            ImageFile.LOAD_TRUNCATED_IMAGES = False
        tail = im.convert("RGB").crop((0, im.height - max(1, im.height // 10), im.width, im.height))
        if all(hi - lo <= 2 for lo, hi in tail.getextrema()):
            im.close()
            raise e
        return im


for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    job = {}
    try:
        job = json.loads(line)
        if job.get("op") == "sharp":
            from img_sharpness import measure
            print(json.dumps({"id": job.get("id"), "ok": True, **measure(job["src"])}), flush=True)
            continue
        if job.get("op") == "tiles":
            step = max(200, min(4000, int(job.get("step") or 1000)))
            q = max(40, min(95, int(job.get("q") or 80)))
            with Image.open(job["src"]) as im:
                im = im.convert("RGB")
                n = (im.height + step - 1) // step
                for i in range(n):
                    tmp = f'{job["dst"]}-{i}.webp.part'
                    im.crop((0, i * step, im.width, min(im.height, (i + 1) * step))).save(tmp, "WEBP", quality=q, method=4)
                    os.replace(tmp, f'{job["dst"]}-{i}.webp')
                print(json.dumps({"id": job.get("id"), "ok": True, "n": n, "w": im.width, "h": im.height}), flush=True)
            continue
        w = max(80, min(2400, int(job.get("w") or 400)))   # 2400 (2026-12-10, 경쟁사 콘텐츠 큰 이미지 · 샵인샵 모듈 960) — 다른 곳은 1000 이하만 보낸다
        h = max(80, min(1000, int(job["h"]))) if job.get("h") else None
        webp = job.get("fmt") == "webp"
        q = max(40, min(95, int(job.get("q") or (78 if webp else 80))))
        with (open_loose(job["src"]) if job.get("loose") else Image.open(job["src"])) as im:
            im.seek(0)   # 움직이는 GIF · WebP 는 첫 장
            alpha = im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info)
            if webp and alpha:
                im = im.convert("RGBA")
            elif alpha:   # JPEG 은 투명이 없다 — 흰 바탕에
                bg = Image.new("RGB", im.size, (255, 255, 255))
                rgba = im.convert("RGBA")
                bg.paste(rgba, mask=rgba.getchannel("A"))
                im = bg
            else:
                im = im.convert("RGB")
            scale = min(1.0, w / im.width, (h / im.height) if h else 1.0)
            if scale < 1:
                im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
            tmp = job["dst"] + ".part"
            if webp:
                im.save(tmp, "WEBP", quality=q, method=4)
            else:
                im.save(tmp, "JPEG", quality=q, optimize=True, progressive=True)
            os.replace(tmp, job["dst"])
        print(json.dumps({"id": job.get("id"), "ok": True}), flush=True)
    except Exception as e:  # noqa: BLE001 — 한 장 실패해도 일꾼은 계속
        print(json.dumps({"id": job.get("id"), "ok": False, "error": str(e)[:300]}), flush=True)
