# -*- coding: utf-8 -*-
"""캡처의 '어떤 화면에서도 안 보이는 것' 기록 (fullshot.py _JS_NEVER · never_of, 2026-12-23) — 실제 Chromium 으로."""
import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import fullshot as F  # noqa: E402

HTML = """<style>.gone{display:none}.pc{display:none}@media(max-width:600px){.pc{display:block}.mo{display:none}}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}</style>
<div class="c-wrapper"><p>Plain text</p><p class="gone">Never shown</p><p class="sr">Reader only</p>
<p class="pc">Mobile only</p><p class="mo">Desktop only</p>
<div class="cmp-tabs__tabpanel gone"><p>Inside a tab</p></div>
<button aria-controls="more1">x</button><div id="more1" class="gone"><p>Behind a button</p></div>
<div class="gone"><p>Shown elsewhere</p></div><p>Shown elsewhere</p>
<div class="gone"><img src="/never.jpg"></div><img src="/ok.jpg"></div>"""


async def _run():
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        exe = "/opt/pw-browsers/chromium"
        b = await p.chromium.launch(**({"executable_path": exe} if os.path.exists(exe) else {}))
        try:
            page = await b.new_page(viewport={"width": 1920, "height": 1080})
            await page.set_content(HTML)
            return await F.never_of(page)
        finally:
            await b.close()


def test_only_permanently_hidden_content_is_recorded():
    r = asyncio.run(_run())
    assert sorted(r["texts"]) == ["Never shown", "Reader only"]
    assert r["imgs"] == ["/never.jpg"]
