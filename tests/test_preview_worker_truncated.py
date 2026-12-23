"""Competitor uploads: a picture cut a few bytes short is kept, a half picture is refused (2026-12-22)."""
import io
import json
import random
import subprocess
import sys
from pathlib import Path

from PIL import Image

PY = Path(__file__).resolve().parents[1] / "crawler-py"


def run(jobs):
    out = subprocess.run([sys.executable, "preview_worker.py"], cwd=PY, input="".join(json.dumps(j) + "\n" for j in jobs),
                         capture_output=True, text=True, timeout=60)
    return [json.loads(x) for x in out.stdout.splitlines()]


def test_loose_accepts_a_small_cut_only(tmp_path):
    im = Image.frombytes("RGB", (400, 400), random.Random(1).randbytes(400 * 400 * 3))
    b = io.BytesIO()
    im.save(b, "JPEG", quality=85)
    b = b.getvalue()
    (tmp_path / "small.jpg").write_bytes(b[:-9])
    (tmp_path / "half.jpg").write_bytes(b[:len(b) // 2])
    small, half, dst = str(tmp_path / "small.jpg"), str(tmp_path / "half.jpg"), str(tmp_path / "out.jpg")
    r = run([
        {"id": 1, "src": small, "dst": dst, "w": 200, "loose": True},
        {"id": 2, "src": half, "dst": dst + "2", "w": 200, "loose": True},
        {"id": 3, "src": small, "dst": dst + "3", "w": 200},
    ])
    assert r[0]["ok"] and Image.open(dst).size == (200, 200)
    assert not r[1]["ok"] and "truncated" in r[1]["error"]
    assert not r[2]["ok"], "slices and thumbnails stay strict — a half-written copy must not be cached"
