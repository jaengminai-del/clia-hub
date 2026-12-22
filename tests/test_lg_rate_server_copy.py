"""캡처가 서버가 방금 받아 둔 그림을 다시 쓴다 — lg.com 자리도 요청도 쓰지 않는다 (lg_rate._server_copy, 2026-12-22)"""
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_lg_rate_asset_cache import Ctx, Req, Route, setup, takes  # noqa: E402
import lg_rate  # noqa: E402

IMG = "https://www.lg.com/content/dam/a b.jpg"


def run(monkeypatch, answer, kind="image"):
    sent, asked = setup(monkeypatch), []

    async def serve(reader, writer):
        asked.append((await reader.readuntil(b"\r\n\r\n")).split(b"\r\n")[0].decode())
        writer.write(answer)
        await writer.drain()
        writer.close()

    async def main():
        srv = await asyncio.start_server(serve, "127.0.0.1", 0)
        monkeypatch.setenv("CLIA_IMAGE_FRESH", f"http://127.0.0.1:{srv.sockets[0].getsockname()[1]}/fresh?url=")
        cache, ctx, r = lg_rate.AssetCache(1 << 20), Ctx(), Route()
        await lg_rate.guard_context(ctx, False, cache)
        await ctx.handler(r, Req(IMG, kind))
        srv.close()
        return r, cache
    return (*asyncio.run(main()), sent, asked)


OK = b"HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: 4\r\n\r\nJPEG"


def test_a_fresh_copy_is_used_without_lg(monkeypatch):
    r, cache, sent, asked = run(monkeypatch, OK)
    assert r.done == ("fulfill", 200, {"content-type": "image/jpeg"}, b"JPEG")
    assert takes(sent) == [] and Route.fetches == 0 and cache.copies == 1
    assert "url=https%3A%2F%2Fwww.lg.com%2Fcontent%2Fdam%2Fa%20b.jpg" in asked[0]


def test_no_copy_or_a_cut_answer_goes_to_lg(monkeypatch):
    for bad in (b"HTTP/1.1 204 No Content\r\n\r\n", OK[:-1], b"", b"HTTP/1.1 401 No\r\nContent-Type: image/jpeg\r\nContent-Length: 4\r\n\r\nJPEG"):
        r, cache, sent, _ = run(monkeypatch, bad)
        assert Route.fetches == 1 and len(takes(sent)) == 1 and cache.copies == 0


def test_only_pictures_are_asked_for(monkeypatch):
    _, _, _, asked = run(monkeypatch, OK, "script")
    assert asked == [] and Route.fetches == 1
