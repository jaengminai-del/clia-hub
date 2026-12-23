# -*- coding: utf-8 -*-
"""
slices.py — 1차 컨텐츠 HTML → 세로 슬라이스 이미지 ZIP (Shopee/Lazada 상세 이미지)

server.js /api/render-slices(Node·Puppeteer)를 Python·Playwright로 옮긴 것. 요청·결과 형식은 같다.
  - 이미지는 개별 타임아웃으로 기다리고(느린 DAM 이미지는 포기하고 진행) 폰트 로드까지 대기
  - 가운데 정렬 컨테이너 밖 여백은 잘라내고 콘텐츠 실측 폭만 촬영
  - 자르는 위치: 이상적 등분점에서 가장 가까운 섹션 경계 → 표 행/문단 경계 → 한 장 높이 안의 안전한 위치 →
    등분점 (글자·이미지 중간 절단 방지 — 보이는 이미지 안쪽은 후보에서 제외)
  - 배율: output_width / 콘텐츠 폭 (없으면 ×2)
  - ZIP: 슬라이스 이미지 + 슬라이스별 텍스트(.txt) + 전체 텍스트 + manifest.json

사용 (Node 라우터):
  echo '{"html": "...", "slices": 6, ...}' | python -m content_gen.slices <out.zip>
  → stdout: {"manifest": [...], "images_loaded": "n/m", "log": "..."}
"""
import io
import json
import math
import re
import sys
import time
import os
import zipfile
from pathlib import Path
from urllib.parse import quote

from . import load_medium

# 장수 상한: 아주 긴 페이지(QNED TV 등 7만px)는 40장으로는 한 장 높이 제한(폭 × 1.95)을 못 지켜 마지막 장이
# 수만 px 이 됐음 (Shopee 업로드 거부) → 80장 (2026-11-09)
MAX_SLICES = 80   # 규격 slices.max_slices 로 켠 매체(Shopee·Lazada)의 상한. 규격에 없으면 원본 값 40
DEFAULT_MAX_SLICES = 40

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

# ── 페이지 안에서 실행하는 스크립트 (server.js 구현과 동일) ──────────────────

_JS_WAIT_ASSETS = """async (perImgMs) => {
  const imgs = Array.from(document.images);
  const settle = img => new Promise(resolve => {
    if (img.complete) return resolve(img.naturalWidth > 0);
    const done = ok => resolve(ok);
    img.addEventListener('load', () => done(true), { once: true });
    img.addEventListener('error', () => done(false), { once: true });
    setTimeout(() => done(img.naturalWidth > 0), perImgMs);
  });
  const results = await Promise.all(imgs.map(settle));
  if (document.fonts && document.fonts.ready) {
    await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 8000))]);
  }
  return { total: imgs.length, loaded: results.filter(Boolean).length };
}"""

# 작은 그림은 원래 크기 이상 늘리지 않는다 (2026-12-14, 재영 선임 피드백 — 건조기 RV10VHP4B 의 360px 설명서 아이콘이 폭 100% 로
# 화면 폭만큼 커졌다). 기준 SMALL_IMAGE_PX: 운영 미러 컨텐츠 이미지 578장 실측 원본 폭 — 20% 가 360px 이하(아이콘 · 배지 ·
# 픽토그램 · 모바일 카드), 30% 부터는 720px 이상(사진), 500~699px 은 1.9% 뿐 → 그 틈의 480px. 이보다 좁은 그림은 CSS 폭을
# 원본 폭까지만 (가운데). 잘라 보이는 틀(max-width: none · position: absolute)은 건드리지 않는다. 화면 배율과 무관하게
# 원본 px = CSS px 로 정해 두 번 그리는 경로(배율 1 · 출력 배율)의 레이아웃이 같다.
SMALL_IMAGE_PX = 480
_JS_SMALL_IMAGES = """(limit) => {
  const root = document.getElementById('slice-root');
  if (!root) return 0;
  let n = 0;
  for (const im of root.querySelectorAll('img')) {
    const nw = im.naturalWidth;
    if (!(im.complete && nw > 0 && nw < limit)) continue;
    const cs = getComputedStyle(im);
    if (cs.maxWidth === 'none' || cs.position === 'absolute') continue;
    if (im.getBoundingClientRect().width <= nw + 0.5) continue;
    im.style.maxWidth = nw + 'px';
    if (cs.display === 'block') { im.style.marginLeft = 'auto'; im.style.marginRight = 'auto'; }
    im.dataset.cliaSmall = String(nw);
    n++;
  }
  return n;
}"""

# 못 불러온 이미지의 자리 (slice-root 위에서부터 CSS px) — 벌크 Check 가 PDP 안에서 어디가 비었는지 표시 (2026-11-27)
# 접힌 이미지도 삽입점과 원래 주소를 남긴다.
_JS_BROKEN = """() => {
  const root = document.getElementById('slice-root');
  return Array.from(root.querySelectorAll('img')).filter(im => !(im.complete && im.naturalWidth > 0)).map(im => {
    const r = im.getBoundingClientRect();
    // gone: 크기 지정이 없어 0 으로 접힘 → 사람 눈에는 그 자리에 이미지가 '없음'(아래 내용이 당겨 올라옴). 아니면 빈 칸
    return { top: r.top + scrollY, h: r.height, left: r.left + scrollX, w: r.width,
             src: im.getAttribute('src') || '' };
  }).slice(0, 20);
}"""

_JS_SECTIONS = """() => {
  const root = document.getElementById('slice-root');
  const blocks = [...root.querySelectorAll('.lg-container > [data-pdp-section]')];
  const idsFor = (el) => el.dataset.pdpSection.split(/\\s+/).filter(Boolean);
  const aliases = new Map();
  for (const el of blocks) {
    for (const cid of new Set(idsFor(el).map(key => key.split(':')[0]))) {
      aliases.set(cid, (aliases.get(cid) || 0) + 1);
    }
  }
  return blocks.flatMap(el => {
    const ids = new Set();
    for (const key of idsFor(el)) {
      const cid = key.split(':')[0];
      if (key !== cid) ids.add(key);
      if (aliases.get(cid) === 1) ids.add(cid);
    }
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      return { top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left + scrollX, right: r.right + scrollX };
    };
    const table = el.querySelector('.lg-spec-table');
    return [...ids].flatMap(id => [
      { id: el.dataset.pdpPart ? `part:${el.dataset.pdpPart}:${id}` : id, ...rect(el) },
      ...(table ? [{ id: el.dataset.pdpPart ? `part:${el.dataset.pdpPart}:${id}` : id, table: true, ...rect(table) }] : [])
    ]);
  });
}"""


_JS_SPEC_TABLES = """() => [...document.querySelectorAll('#slice-root table.lg-spec-table')].flatMap((table, id) => {
  const rect = table.getBoundingClientRect();
  const style = getComputedStyle(table);
  if (!rect.width || !rect.height || style.visibility !== 'visible' || !table.rows.length) return [];
  return [{
    id, top: rect.top + scrollY, bottom: rect.bottom + scrollY,
    left: rect.left + scrollX, right: rect.right + scrollX,
    part: Number(table.closest('[data-pdp-part]')?.dataset.pdpPart) || 0,
    rows: [...table.rows].filter(row => row.cells.length === 2 && row.getClientRects().length &&
      getComputedStyle(row).visibility === 'visible').map(row => [...row.cells].map(cell => cell.innerText)),
    sourceKeys: (table.closest('[data-pdp-section]')?.dataset.pdpSection || '').split(' ').filter(Boolean),
  }];
})"""



def _section_regions(boxes, cuts, manifest, layout):
    regions = {}
    left, width = layout["contentLeft"], layout["contentWidth"]
    for b in boxes:
        x0, x1 = max(left, b["left"]), min(left + width, b["right"])
        if x1 <= x0:
            continue
        for index, m in enumerate(manifest, 1):
            start, height = cuts[m["slice"] - 1], m["css_height"]
            y0, y1 = max(start, b["top"]), min(start + height, b["bottom"])
            if y1 > y0:
                regions.setdefault(b["id"], []).append({
                    "slice": index, "x": (x0 - left) / width, "w": (x1 - x0) / width,
                    "y": (y0 - start) / height, "h": (y1 - y0) / height,
                })
    return regions


_JS_LAYOUT = """() => {
  const root = document.getElementById('slice-root');
  const H = Math.ceil(root.scrollHeight);
  const rootTop = root.getBoundingClientRect().top + window.scrollY;
  const bottomOf = el => {
    const r = el.getBoundingClientRect();
    return Math.round(r.bottom + window.scrollY - rootTop);
  };
  const collect = sel => {
    const out = [];
    root.querySelectorAll(sel).forEach(el => {
      const b = bottomOf(el);
      if (b > 0 && b < H) out.push(b);
    });
    return Array.from(new Set(out)).sort((a, b) => a - b);
  };
  let left = Infinity, right = -Infinity;
  Array.from(root.children).forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    left = Math.min(left, r.left + window.scrollX);
    right = Math.max(right, r.right + window.scrollX);
  });
  const rootRect = root.getBoundingClientRect();
  if (!isFinite(left) || right <= left) {
    left = rootRect.left + window.scrollX;
    right = rootRect.right + window.scrollX;
  }
  return {
    width: Math.ceil(rootRect.width),
    height: H,
    contentLeft: Math.max(0, Math.floor(left)),
    contentWidth: Math.max(1, Math.ceil(right - left)),
    edges: collect(':scope > *, :scope > * > section, :scope > section'),
    fineEdges: collect('tr, li, p, h1, h2, h3, h4, img, .lg-grid-item'),
    // 보이는 이미지가 차지하는 세로 구간 (넘침을 가리는 상위 요소 기준으로 잘라 냄) — 이 안쪽에서는 자르지 않는다
    imgSpans: (() => {
      const shown = el => { for (let e = el; e && e !== document.body; e = e.parentElement) {
        const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity === 0) return false; }
        return true; };
      const out = [];
      root.querySelectorAll('img, video, [style*="background-image"]').forEach(el => {
        if (!shown(el)) return;
        const r = el.getBoundingClientRect(); let top = r.top, bot = r.bottom;
        for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
          const c = getComputedStyle(e);
          if (c.overflowY !== 'visible' || c.overflow !== 'visible') { const q = e.getBoundingClientRect(); top = Math.max(top, q.top); bot = Math.min(bot, q.bottom); }
        }
        // 위는 내림 · 아래는 올림 (2026-11-28): 반올림하면 이미지 맨 윗줄 1px 이 앞 장 끝에 남았다
        const a = Math.floor(top + window.scrollY - rootTop), b = Math.ceil(bot + window.scrollY - rootTop);
        if (b - a > 20) out.push([a, b]);
      });
      return out;
    })(),
    // 보이는 글자 줄이 차지하는 세로 구간 (2026-11-28) — 이 안쪽에서도 자르지 않는다. 옆 칸에 이미지가 있는 카드처럼
    // 다른 요소 끝(edges)이 글자 줄 한가운데 오는 경우가 있어서. 넘침을 가리는 상위 요소 밖 · 옆으로 숨은 줄은 뺀다
    textSpans: (() => {
      const clipOf = new Map();
      const clip = (el) => {
        if (clipOf.has(el)) return clipOf.get(el);
        let c = { top: -Infinity, bottom: Infinity, left: -Infinity, right: Infinity, hidden: false };
        for (let e = el; e && e !== document.body; e = e.parentElement) {
          const st = getComputedStyle(e);
          if (st.display === 'none' || st.visibility === 'hidden' || +st.opacity === 0) { c.hidden = true; break; }
          if (e !== el && (st.overflowY !== 'visible' || st.overflow !== 'visible')) {
            const q = e.getBoundingClientRect();
            c = { ...c, top: Math.max(c.top, q.top), bottom: Math.min(c.bottom, q.bottom), left: Math.max(c.left, q.left), right: Math.min(c.right, q.right) };
          }
        }
        clipOf.set(el, c); return c;
      };
      const out = [];
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const rg = document.createRange();
      for (let n; (n = w.nextNode());) {
        if (!n.nodeValue.trim() || !n.parentElement) continue;
        const c = clip(n.parentElement); if (c.hidden) continue;
        rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) {
          const top = Math.max(r.top, c.top), bot = Math.min(r.bottom, c.bottom);
          if (r.width < 1 || bot - top < 2 || Math.min(r.right, c.right) - Math.max(r.left, c.left) < 1) continue;
          out.push([Math.floor(top + window.scrollY - rootTop), Math.ceil(bot + window.scrollY - rootTop)]);
        }
      }
      out.sort((a, b) => a[0] - b[0]);
      const merged = [];   // 겹치는 줄은 하나로
      for (const s of out) { const m = merged[merged.length - 1]; if (m && s[0] < m[1]) m[1] = Math.max(m[1], s[1]); else merged.push(s.slice()); }
      return merged;
    })(),
  };
}"""

_JS_TEXTS = """() => {
  const root = document.getElementById('slice-root');
  const rootTop = root.getBoundingClientRect().top + window.scrollY;
  const out = [];
  root.querySelectorAll('h1, h2, h3, h4, p, li, tr').forEach(el => {
    if (el.closest('li, tr') && el.closest('li, tr') !== el) return;
    const r = el.getBoundingClientRect();
    if (r.height < 1) return;
    const txt = el.tagName === 'TR'
      ? Array.from(el.cells).map(c => c.innerText.trim()).filter(Boolean).join(': ')
      : el.innerText.replace(/\\s+/g, ' ').trim();
    if (!txt) return;
    out.push({ top: Math.round(r.top + window.scrollY - rootTop), kind: /^H\\d$/.test(el.tagName) ? 'Title' : 'Body', txt });
  });
  return out;
}"""


def _jsround(x: float) -> int:
    """JavaScript Math.round (0.5는 올림) — Python round()는 짝수 반올림이라 결과가 달라질 수 있다."""
    return math.floor(x + 0.5)


def _int(v, default):
    try:
        return int(v)
    except (TypeError, ValueError):
        return default


def options(req: dict) -> dict:
    """요청 값 정리. medium 이 있으면 매체 spec.json 의 slices 를 기본값으로 쓴다."""
    defaults = {"count": 6, "output_width": None, "format": "jpeg", "quality": 88, "viewport_px": 1600,
                "max_slice_height": None, "max_height_ratio": None, "min_slice_height": None,
                "max_bytes": None, "min_quality": 60, "max_slices": DEFAULT_MAX_SLICES, "avoid_image_cuts": False}
    medium = req.get("medium")
    if isinstance(medium, str) and re.fullmatch(r"[a-z_]{2,32}", medium):
        try:
            defaults.update({k: v for k, v in load_medium(medium)["spec"].get("slices", {}).items()
                             if not k.startswith("_")})
        except ValueError:
            pass
    pick = lambda *keys: next((req[k] for k in keys if req.get(k) not in (None, "")), None)
    # 장수: 요청 값 > 규격 count > (count 가 null 이면) 자동 — 한 장 높이가 max_slice_height 를 넘지 않게 (render 에서 계산)
    n_req = _int(pick("slices"), defaults["count"])
    max_n = max(1, min(_int(defaults.get("max_slices"), DEFAULT_MAX_SLICES) or DEFAULT_MAX_SLICES, MAX_SLICES))
    n = max(1, min(n_req, max_n)) if n_req else 0
    vw = max(600, min(_int(pick("viewportWidth", "width"), defaults["viewport_px"]) or defaults["viewport_px"], 3000))
    ow = _int(pick("outputWidth"), defaults["output_width"] or 0) or 0
    fmt = "png" if (pick("format") or defaults["format"]) == "png" else "jpeg"
    q = max(40, min(_int(pick("quality"), defaults["quality"]) or defaults["quality"], 100))
    name = re.sub(r"[^a-zA-Z0-9_-]", "-", str(req.get("name") or "pdp"))[:60] or "pdp"
    return {"n": n, "vw": vw, "ow": ow, "fmt": fmt, "q": q, "name": name,
            "max_n": max_n, "avoid_img": bool(defaults.get("avoid_image_cuts")),
            "max_h": _int(defaults.get("max_slice_height"), 0) or 0,
            "max_ratio": float(defaults.get("max_height_ratio") or 0),     # 한 장 높이 ≤ 폭 × 이 값 (Shopee 비율 0.5 → spec 1.95)
            "min_h": _int(defaults.get("min_slice_height"), 0) or 0,
            "max_bytes": _int(defaults.get("max_bytes"), 0) or 0,
            "min_q": _int(defaults.get("min_quality"), 60) or 60}


def _shrink_jpeg(data: bytes, q: int, min_q: int, max_bytes: int) -> bytes:
    """JPEG 용량이 max_bytes 를 넘으면 화질을 5씩 낮춰 다시 저장 (min_q 까지). 그래도 크면 가장 작은 결과."""
    from PIL import Image
    im = Image.open(io.BytesIO(data)).convert("RGB")
    best = data
    for qq in range(q - 5, min_q - 1, -5):
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=qq, optimize=True, progressive=True)
        best = buf.getvalue()
        if len(best) <= max_bytes:
            break
    return best


def _cuts(layout: dict, n: int, max_span: float = 0, avoid_img: bool = False) -> list:
    """자를 위치: 이상적인 등분점에서 가장 가까운 섹션 경계로 스냅.
    경계가 너무 멀면(등분 높이의 45% 초과) 표 행/문단 경계. 보이는 이미지 안쪽은 후보에서 뺀다(2026-11-09).
    보이는 글자 줄 안쪽도 뺀다(2026-11-28) — 옆에 이미지가 있는 카드에서 이미지 끝이 옆 칸 글자 줄을 자르던 것. 줄 사이는 후보로 더한다.
    프리뷰 슬라이스 라인(shopee-lazada-pdp/index.html sliceCutsFor)이 같은 계산을 한다 — 바꾸면 같이 바꿀 것.
    그래도 없으면 한 장 최대 높이 안에서 등분점에 가장 가까운 안전한 위치(보통 그 이미지 바로 위) —
    한 장보다 긴 이미지처럼 안전한 위치가 아예 없을 때만 등분점/최대 높이에서 자른다."""
    H = layout["height"]
    ideal = H / n
    cuts = [0]
    # avoid_img(규격 slices.avoid_image_cuts): 보이는 이미지 안쪽에서는 자르지 않는다. 끄면 원본 규칙 그대로
    spans = [(a, b) for a, b in (layout.get("imgSpans") or []) if b - a > 4] if avoid_img else []
    lines = [(a, b) for a, b in (layout.get("textSpans") or [])] if avoid_img else []

    def inside(y):          # 보이는 이미지의 안쪽 (위·아래 끝 2px 은 경계로 본다) · 글자 줄의 안쪽 (줄 끝에 딱 닿는 건 괜찮음)
        return any(a + 2 < y < b - 2 for a, b in spans) or any(a < y < b for a, b in lines)

    safe = sorted({e for e in list(layout["edges"]) + list(layout["fineEdges"]) + [a for a, _ in spans] + [b for _, b in lines]
                   if 0 < e < H and not inside(e)})

    def nearest(lst, target, min_y, tol):
        best = None
        for e in lst:
            if e <= min_y + 8 or (max_span and e - min_y > max_span):   # 한 장 최대 높이 넘는 경계는 제외
                continue
            if inside(e):
                continue
            d = abs(e - target)
            if d <= tol and (best is None or d < abs(best - target)):
                best = e
        return best

    for k in range(1, n):
        target = _jsround(ideal * k)
        prev = cuts[-1]
        cut = nearest(layout["edges"], target, prev, ideal * 0.45)
        if cut is None:
            cut = nearest(layout["fineEdges"], target, prev, ideal * 0.45)
        if cut is None:
            lim = prev + max_span if max_span else H
            cand = [e for e in safe if prev + 8 < e <= lim] if avoid_img else []
            if cand:
                cut = min(cand, key=lambda e: abs(e - target))
            else:
                cut = min(target, prev + max_span) if max_span else target
        cuts.append(max(cut, prev + 8))
    cuts.append(H)
    return cuts


def _document(html: str, vw: int, fonts_css: str) -> str:
    link = f'<link rel="stylesheet" href="{fonts_css}">' if fonts_css else ""
    return f"""<!doctype html><html><head><meta charset="utf-8">
{link}
<style>
  html, body {{ margin: 0; padding: 0; background: #FFFFFF; }}
  #slice-root {{ width: {vw}px; background: #FFFFFF; }}
  #slice-root img {{ max-width: 100%; }}
</style></head><body><div id="slice-root">{html}</div></body></html>"""


# lg.com 이미지는 서버의 사본(image-cache.js, CLIA_IMAGE_CACHE)으로 받는다 (2026-11-28). 크로미움이 lg.com 을 직접 부르면
# 제품을 한꺼번에 많이 그릴 때 lg.com 이 막아 이미지가 빈칸으로 잘렸다 (운영 140개 Check — '이미지 46/46장 로드 실패').
# 사본도 끝내 못 받은 이미지는 실패로 둔다 → 벌크 Check 가 '빠진 이미지'로 그 자리를 보여 준다
_LG = re.compile(r"^https://(?:[a-z0-9-]+\.)*lg\.com(?:/|$)", re.I)


def _lg_guard(ctx):
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
        import lg_rate
        lg_rate.guard_context_sync(ctx)
    except Exception:
        pass


def _route_images(ctx):
    cache = os.environ.get("CLIA_IMAGE_CACHE")
    if not cache:
        return
    _internal = {"x-clia-internal": os.environ["CLIA_INTERNAL"]} if os.environ.get("CLIA_INTERNAL") else {}

    def via_cache(route):
        req = route.request
        if req.resource_type != "image":
            return route.fallback()   # lg.com 의 그림 밖 요청(글꼴 · CSS · 동영상)은 lg_rate 의 줄로 (2026-12-14)
        try:
            # 이 서버의 API 라 내부 머리를 붙인다 (없으면 AUTH_MODE=on 에서 401 → 빈칸, 2026-12-07)
            res = route.fetch(url=cache + quote(req.url, safe=""), headers={**req.headers, **_internal}, timeout=60000)
            if res.ok:
                return route.fulfill(response=res)
        except Exception:
            pass
        route.abort()

    ctx.route(_LG, via_cache)


# 첫 장 먼저 (2026-12-01, 벌크 Check 그리드): 위쪽 이미지만 기다렸다 PDP 맨 위를 한 번 찍어 둔다 → 그리드 칸이 전체 그리기를
#   기다리지 않고 PDP 를 보여 준다 (정식 슬라이스가 나오면 바꿈). 위쪽 = 슬라이스 첫 장 높이쯤 (콘텐츠 폭 × 2, Shopee 비율)
_JS_WAIT_TOP = """async ([perImgMs, topPx]) => {
  const root = document.getElementById('slice-root');
  const y0 = root.getBoundingClientRect().top + scrollY;
  const imgs = Array.from(root.querySelectorAll('img')).filter(im => im.getBoundingClientRect().top + scrollY - y0 < topPx);
  await Promise.all(imgs.map(img => img.complete ? 0 : new Promise(r => {
    img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); setTimeout(r, perImgMs); })));
  return imgs.length;
}"""


def _early_shot(page, early_file: str, per_img_ms: int):
    try:
        lay = page.evaluate(_JS_LAYOUT)
        top = min(lay["height"], lay["contentWidth"] * 2)
        page.evaluate(_JS_WAIT_TOP, [per_img_ms, top])
        lay = page.evaluate(_JS_LAYOUT)
        top = max(1, min(lay["height"], lay["contentWidth"] * 2))
        shot = page.screenshot(type="jpeg", quality=80, full_page=True,
                               clip={"x": lay["contentLeft"], "y": 0, "width": lay["contentWidth"], "height": top})
        tmp = early_file + ".part"
        Path(tmp).write_bytes(shot)
        os.replace(tmp, early_file)
        print("CLIA_EARLY", file=sys.stderr, flush=True)
    except Exception as e:  # noqa: BLE001 — 먼저 보여 주기일 뿐, 실패해도 그리기는 그대로
        print(f"early shot skipped: {e}", file=sys.stderr, flush=True)


def _open_page(browser, vw: int, scale: float, doc: str, early_file: str = ""):
    ctx = browser.new_context(viewport={"width": vw, "height": 1400}, device_scale_factor=scale,
                              user_agent=UA, extra_http_headers={"Referer": "https://www.lg.com/"})
    ctx.add_init_script("Object.defineProperty(navigator, 'webdriver', {get: () => undefined})")   # 크롤과 같게 (2026-12-01)
    _lg_guard(ctx)       # lg.com 으로 가는 것은 모두 서버 하나의 속도 상한 안에서 (2026-12-14) — 먼저 걸어 가장 낮은 순위
    _route_images(ctx)
    page = ctx.new_page()
    page.set_content(doc, wait_until="domcontentloaded", timeout=60000)
    if early_file:
        _early_shot(page, early_file, 30000 if os.environ.get("CLIA_IMAGE_CACHE") else 15000)
    # 이미지 하나를 기다리는 시간: 서버 사본(CLIA_IMAGE_CACHE)으로 받을 때는 90초 (2026-11-28) — 제품을 한꺼번에 그리면 사본 받기가
    # 줄을 서서 25초로는 모자랐다 (운영 140개 Check: 4개가 '빠진 이미지', 그 이미지들은 나중에 다 열렸음)
    stat = page.evaluate(_JS_WAIT_ASSETS, 90000 if os.environ.get("CLIA_IMAGE_CACHE") else 25000)
    stat["small"] = page.evaluate(_JS_SMALL_IMAGES, SMALL_IMAGE_PX)   # 작은 그림은 원래 크기까지만 (2026-12-14)
    time.sleep(0.4)
    return ctx, page, stat


def _broken_at(boxes, cuts, manifest, layout):
    """One problem per unloaded image, clipped to the exported slice rectangles."""
    out = []
    left, width = layout["contentLeft"], layout["contentWidth"]
    for b in boxes:
        gone = b["h"] < 2
        x0 = max(left, b["left"])
        # A collapsed image still has an insertion point.
        x1 = min(left + width, b["left"] + max(2, b["w"]))
        regions = []
        if x1 > x0:
            for index, m in enumerate(manifest, 1):
                start, height = cuts[m["slice"] - 1], m["css_height"]
                y0 = max(start, b["top"])
                y1 = min(start + height, b["top"] + max(1, b["h"]))
                if y1 > y0:
                    regions.append({
                        "slice": index, "x": (x0 - left) / width, "w": (x1 - x0) / width,
                        "y": (y0 - start) / height, "h": (y1 - y0) / height,
                        "kind": "gone" if gone else "blank",
                    })
        # Distinguish an image that could not be positioned from one in a later slice.
        out.append({"src": b["src"], "regions": regions})
    return out


_ARGS = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
         "--font-render-hinting=none", "--disable-blink-features=AutomationControlled"]


def _launch(p):
    """기본 headless-shell은 LG.com DAM(Akamai)에서 이미지가 차단된다 → 정식 Chromium(신형 headless) 우선,
    (LG_BROWSER_CHROME=1 이면 설치된 Chrome), 마지막으로 기본값. navigator.webdriver 는 _open_page 에서 숨긴다."""
    args = _ARGS
    import browsers
    for kw in browsers.order({"channel": "chromium"}, {"channel": "chrome"}, {}):   # 예전 순서 그대로, Chrome 은 LG_BROWSER_CHROME=1 일 때만
        try:
            return p.chromium.launch(headless=True, args=args, **kw)
        except Exception:
            continue
    raise RuntimeError("Chromium을 실행할 수 없습니다 (playwright install chromium 필요)")


def _review_html(html, gallery_keys):
    """Filter builder chrome on a copy used only for review screenshots."""
    from bs4 import BeautifulSoup
    from urllib.parse import unquote
    from coverage_check import _img_key

    soup = BeautifulSoup(html, "html.parser")
    containers = soup.select(".lg-container")
    if not containers:
        raise ValueError("Unknown PDP layout")
    for block in soup.select(".lg-listing, .lg-gallery, .lg-gallery-main, .lg-gallery-thumbs, [data-pdp-gallery]"):
        block.decompose()
    for container in containers:
        for block in container.find_all(recursive=False):
            images = block.find_all("img")
            if not images or block.has_attr("data-pdp-section"):
                continue
            gallery_images = [img for img in images if _img_key(unquote(img.get("src", ""))) in gallery_keys]
            if len(gallery_images) == len(images) and not block.select_one(".lg-spec-table"):
                block.decompose()
            else:
                for img in gallery_images:
                    (img.find_parent("picture") or img).decompose()
    if not any(container.find(recursive=False) for container in containers):
        raise ValueError("No PDP detail to review")
    styles = "".join(str(style) for style in soup.select("style") if not style.find_parent(class_="lg-container"))
    return styles + "".join(str(container) for container in containers if not container.find_parent(class_="lg-container"))


def _doc_json(vw, html, layout, H, cuts) -> dict:
    """doc.json 내용 — 그릴 때와 채우기(docOnly)가 같은 모양을 쓴다"""
    return {"v": 1, "vw": vw, "html": html,
            "content_left": layout["contentLeft"], "content_width": layout["contentWidth"], "height": H, "cuts": cuts}


def render(req: dict, zip_path: Path) -> dict:
    """요청(html·slices·outputWidth·format·quality·name·viewportWidth·medium·fontsCss) → ZIP 파일. 메타 반환."""
    html = req.get("html")
    if not isinstance(html, str) or not html:
        raise ValueError("html required")
    if req.get("review") is True:
        html = _review_html(html, set(req.get("reviewGallery") or []))
    o = options(req)
    n, vw, ow, fmt, q, name = o["n"], o["vw"], o["ow"], o["fmt"], o["q"], o["name"]
    doc = _document(html, vw, req.get("fontsCss") or "")
    images_dir = Path(req["imagesDir"]) if req.get("imagesDir") else None   # 이미지형 HTML 용 (선택)
    if images_dir:
        images_dir.mkdir(parents=True, exist_ok=True)

    # 브라우저: Patchright(CDP 누출 패치) → Playwright, channel chrome 우선 (browsers.py, 2026-12-01 — 크롤과 같게)
    import browsers
    with browsers.sync_browser(_ARGS, order=browsers.order({"channel": "chromium"}, {"channel": "chrome"}, {})) as (browser, _lib):
        try:
            # 1) 배율 1로 레이아웃 측정 (CSS px 기준이라 배율과 무관)
            ctx, page, stat = _open_page(browser, vw, 1, doc, str(req.get("earlyFile") or ""))
            layout = page.evaluate(_JS_LAYOUT)
            H = layout["height"]
            if not H:
                raise ValueError("렌더 높이가 0 — HTML이 비어있는지 확인하세요")
            # 2) 선명도: 콘텐츠 폭이 좁으면 배율을 올려 촬영 (outputWidth 지정 시 그 폭, 없으면 ×2)
            scale = max(0.5, min(ow / layout["contentWidth"], 4)) if ow else 2
            # 한 장 최대 출력 높이: max_h 와 (폭 × max_ratio) 중 작은 값 — Shopee 는 세로가 가로의 2배를 넘으면 업로드 거부
            max_out_h = o["max_h"]
            if o["max_ratio"]:
                ratio_h = int(layout["contentWidth"] * scale * o["max_ratio"])
                max_out_h = min(max_out_h, ratio_h) if max_out_h else ratio_h
            span = max_out_h / scale if max_out_h else 0           # 한 장 최대 높이 (CSS px)
            auto = not n
            if auto:
                # 자동 장수: 출력 이미지 한 장의 높이가 max_out_h(px)를 넘지 않게 (규격 없으면 6장)
                n = max(1, min(math.ceil(H * scale / max_out_h), o["max_n"])) if max_out_h else 6
            # 비율 규칙이 있으면 장수를 직접 정해도 지킨다 (입력한 장수는 최소값, 넘치면 늘림)
            enforce = auto or bool(o["max_ratio"])
            cuts = _cuts(layout, n, span if enforce else 0, o["avoid_img"])
            while enforce and span and n < o["max_n"] and any(b - a > span + 1 for a, b in zip(cuts, cuts[1:])):
                n += 1                                              # 경계 맞춤으로 넘친 장이 있으면 한 장 더
                cuts = _cuts(layout, n, span, o["avoid_img"])
            # 마지막 장이 너무 얇으면(Shopee 최소 높이 32px) 앞 장에 합친다 — 합쳐도 최대 높이를 넘지 않을 때만
            if o["min_h"] and n > 1 and (cuts[-1] - cuts[-2]) * scale < o["min_h"] \
                    and (not span or cuts[-1] - cuts[-3] <= span + 1):
                del cuts[-2]
                n -= 1
            if req.get("docOnly") is True:      # 찍은 문서만 (doc.json 채우기, 2026-12-10) — 이미지는 만들지 않는다. 자르기는 위와 똑같이
                kept = [i for i in range(n) if max(1, min(cuts[i + 1], H) - cuts[i]) > 1]
                ctx.close()
                return {"doc": _doc_json(vw, html, layout, H, [cuts[0]] + [min(cuts[i + 1], H) for i in kept]),
                        "images_loaded": f'{stat["loaded"]}/{stat["total"]}'}
            blocks = page.evaluate(_JS_TEXTS)
            if scale != 1:
                ctx.close()
                ctx, page, stat = _open_page(browser, vw, scale, doc)

            slice_texts = [[] for _ in range(n)]
            for b in blocks:
                i = next((k for k in range(n) if cuts[k] <= b["top"] < cuts[k + 1]), n - 1)
                slice_texts[i].append(f'{b["kind"]}: {b["txt"]}')

            # 찍을 페이지(배율 적용 후)에서 — 위치는 CSS px 라 배율과 무관
            broken_px = page.evaluate(_JS_BROKEN) if stat["loaded"] < stat["total"] else []
            section_boxes = page.evaluate(_JS_SECTIONS)
            table_boxes = page.evaluate(_JS_SPEC_TABLES) if req.get("review") is True else []
            has_table = page.locator("#slice-root table:visible").count() > 0
            manifest = []
            buf = io.BytesIO()
            ext = "jpg" if fmt == "jpeg" else "png"
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
                for i in range(n):
                    y = cuts[i]
                    h = max(1, min(cuts[i + 1], H) - y)
                    if h <= 1:
                        continue
                    shot = page.screenshot(
                        type=fmt, full_page=True,
                        **({"quality": q} if fmt == "jpeg" else {}),
                        clip={"x": layout["contentLeft"], "y": y, "width": layout["contentWidth"], "height": h})
                    if fmt == "jpeg" and o["max_bytes"] and len(shot) > o["max_bytes"]:
                        shot = _shrink_jpeg(shot, q, o["min_q"], o["max_bytes"])   # 용량 제한 (Lazada 1MB 권장)
                    fname = f"{name}-{i + 1:02d}.{ext}"
                    tname = re.sub(r"\.(jpg|png)$", ".txt", fname)
                    zf.writestr(fname, shot)
                    zf.writestr(tname, ("\n".join(slice_texts[i]) or "(no text)") + "\n")
                    if images_dir:                      # 이미지형 HTML 용: 슬라이스를 폴더에도 저장 (ZIP 은 그대로)
                        (images_dir / fname).write_bytes(shot)
                    manifest.append({
                        "file": fname,
                        "width": _jsround(layout["contentWidth"] * scale),
                        "height": _jsround(h * scale),
                        "css_height": h,
                        "bytes": len(shot),
                        "text_file": tname,
                        "slice": i + 1,
                    })
                # 전체 텍스트 한 파일 (슬라이스 순서대로)
                zf.writestr(f"{name}-texts.txt", "\n\n".join(
                    f'=== {m["slice"]:02d} · {m["file"]} ===\n' + ("\n".join(slice_texts[m["slice"] - 1]) or "(no text)")
                    for m in manifest) + "\n")
                images_loaded = f'{stat["loaded"]}/{stat["total"]}'
                broken = _broken_at(broken_px, cuts, manifest, layout)
                sections = _section_regions([b for b in section_boxes if not b.get("table")], cuts, manifest, layout)
                spec_sections = _section_regions([b for b in section_boxes if b.get("table")], cuts, manifest, layout)
                table_regions = _section_regions(table_boxes, cuts, manifest, layout)
                spec_tables = [{"sourceKeys": b["sourceKeys"], "part": b["part"], "rows": b["rows"], "regions": table_regions.get(b["id"], [])}
                               for b in table_boxes]
                zf.writestr(f"{name}-manifest.json", json.dumps({
                    "viewport_width": vw,
                    "content_width_css": layout["contentWidth"],
                    "content_left_css": layout["contentLeft"],
                    "scale": scale,
                    "output_width": _jsround(layout["contentWidth"] * scale),
                    "total_height_css": H,
                    "slices": len(manifest),
                    "format": fmt, "quality": q if fmt == "jpeg" else None,
                    "images_loaded": images_loaded,
                    "broken": broken,
                    "sections": sections,
                    "spec_sections": spec_sections,
                    "has_table": has_table,
                    "spec_tables": spec_tables,
                    "images": manifest,
                }, indent=2, ensure_ascii=False))
            ctx.close()
        finally:
            browser.close()

    if images_dir:      # 찍은 문서 그대로 (2026-12-10, 벌크 Review 하나씩 보기가 같은 HTML 로 띄운다 — 슬라이스와 같은 묶음 · 같은 해시)
        #   html = _document 에 넣은 그대로 (review 필터 뒤) · vw · 콘텐츠 자리 · 자른 자리(CSS px). 글꼴은 화면이 같은 /css/fonts.css 로
        (images_dir / "doc.json").write_text(json.dumps(
            _doc_json(vw, html, layout, H, [cuts[0]] + [min(cuts[m["slice"]], H) for m in manifest]), ensure_ascii=False), encoding="utf-8")
    if images_dir:      # 슬라이스 목록 + 슬라이스별 글자 (이미지 alt 용)
        (images_dir / "manifest.json").write_text(json.dumps({
            "images_loaded": images_loaded,
            "broken": broken,
            "sections": sections,
            "spec_sections": spec_sections,
            "has_table": has_table,
            "spec_tables": spec_tables,
            "images": [dict(m, text=" ".join(t.split(": ", 1)[-1] for t in slice_texts[m["slice"] - 1]))
                       for m in manifest],
        }, ensure_ascii=False, indent=1), encoding="utf-8")
    data = buf.getvalue()
    zip_path.write_bytes(data)
    log = (f'{name}: 콘텐츠 {layout["contentWidth"]}x{H}css (여백 좌 {layout["contentLeft"]}px 제외) x{scale} → '
           f'{_jsround(layout["contentWidth"] * scale)}px 폭 {len(manifest)}장, zip {len(data) / 1024 / 1024:.2f}MB')
    missing = stat["total"] - stat["loaded"]
    if stat["total"] and missing:
        log += f' · 이미지 {missing}/{stat["total"]}장 로드 실패(빈칸)'
    return {"manifest": manifest, "images_loaded": images_loaded, "name": name, "log": log}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        meta = render(json.loads(sys.stdin.buffer.read().decode("utf-8")), Path(sys.argv[1]))
        sys.stdout.write(json.dumps(meta, ensure_ascii=False))
    except Exception as e:
        sys.stdout.write(json.dumps({"error": str(e)[:500]}, ensure_ascii=False))
        sys.exit(1)
