"""svc_note.py: tell the server how a real call to Gemini or Firecrawl ended (admin "System status", system-status.js).

Only the service name, success and a short code are sent, only to this server (CLIA_SVC_NOTE).
Nothing here calls Gemini or Firecrawl, and a failed note never affects the real call.
"""
from __future__ import annotations

import json
import os
import threading
import urllib.request


def _send(svc: str, ok: bool, why) -> None:
    try:
        h = {"Content-Type": "application/json"}
        if os.environ.get("CLIA_INTERNAL"):
            h["x-clia-internal"] = os.environ["CLIA_INTERNAL"]
        body = json.dumps({"svc": svc, "ok": bool(ok), "why": str(why or "")[:40]}).encode()
        urllib.request.urlopen(urllib.request.Request(os.environ["CLIA_SVC_NOTE"], data=body, headers=h, method="POST"), timeout=3).close()
    except Exception:
        pass


def note(svc: str, ok: bool, why="") -> None:
    if os.environ.get("CLIA_SVC_NOTE"):
        threading.Thread(target=_send, args=(svc, ok, why)).start()   # not a daemon: a script that ends right after the call still sends it


_watching = False


def watch_gemini() -> None:
    """Call before genai.Client(...): every request it sends is noted. google-genai uses httpx or httpx2, depending on its version."""
    global _watching
    if _watching:
        return
    _watching = True
    for name in ("httpx", "httpx2"):
        try:
            mod = __import__(name)
        except ImportError:
            continue
        orig = mod.Client.send

        def send(self, request, *a, _orig=orig, **kw):
            if request.url.host != "generativelanguage.googleapis.com":
                return _orig(self, request, *a, **kw)
            try:
                r = _orig(self, request, *a, **kw)
            except Exception as e:
                note("gemini", False, type(e).__name__)
                raise
            note("gemini", r.status_code < 400, r.status_code)
            return r

        mod.Client.send = send
