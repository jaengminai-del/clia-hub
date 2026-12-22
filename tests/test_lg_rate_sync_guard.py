"""Sync Playwright pages must not hold lg.com slots across continue_() (2026-12-22).
continue_() lets other route handlers run on the same thread. When each held a slot, six of them took every slot and the seventh
take() blocked the thread, so nothing was given back until the server reclaimed the slots after 90 seconds."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import lg_rate  # noqa: E402


class Ctx:
    def route(self, _pattern, handler):
        self.handler = handler


class Request:
    url = "https://www.lg.com/sg/x.js"
    headers = {"user-agent": "x"}


def test_nested_route_handlers_never_hold_more_than_one_slot(monkeypatch):
    held, most, sent, waiting = set(), [0], [], list(range(30))
    ids = iter(range(1000))

    def post(url, body, timeout):
        if url.endswith("/done"):
            held.discard(body["id"])
            return {"ok": True}
        assert len(held) < 6, "deadlock: every slot is held by this thread"
        sid = str(next(ids))
        held.add(sid)
        most[0] = max(most[0], len(held))
        return {"id": sid}

    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    monkeypatch.setattr(lg_rate, "_post", post)
    ctx = Ctx()
    lg_rate.guard_context_sync(ctx)

    class Route:
        def continue_(self, headers=None):
            if waiting:                 # what sync Playwright does while it waits for the browser's answer
                waiting.pop()
                ctx.handler(Route(), Request())
            sent.append(headers)

    ctx.handler(Route(), Request())
    assert len(sent) == 31
    assert most[0] == 1
    assert not held
