"""lg_rate: 서버 줄에 닿지 못하면 이 프로세스는 초당 1개로 (2026-12-19) — 여러 프로세스가 각자 8개씩 보내 초당 10 을 넘지 않게"""
import os
import sys
import time
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import lg_rate  # noqa: E402


def test_unreachable_server_falls_back_to_one_per_second(monkeypatch, capsys):
    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    monkeypatch.delenv("LG_RATE_FALLBACK", raising=False)
    monkeypatch.setattr(lg_rate, "_post", mock.Mock(side_effect=ConnectionRefusedError()))
    monkeypatch.setattr(lg_rate.time, "sleep", lambda s: None)   # _post 다시 하기 사이 쉬기만 건너뛴다
    seen = []
    monkeypatch.setattr(lg_rate, "_local_wait", lambda rate=None: seen.append(rate))
    lg_rate._fallback_said[0] = False
    assert lg_rate.take() is None
    assert seen == [1]
    assert "초당 1개" in capsys.readouterr().err
    monkeypatch.setenv("LG_RATE_FALLBACK", "20")                  # LG_RATE 보다 크게는 못 한다
    assert lg_rate._fallback_rate() == lg_rate._rate()


def test_without_a_server_the_process_keeps_its_normal_rate(monkeypatch):
    monkeypatch.delenv("CLIA_LG_SLOT", raising=False)
    seen = []
    monkeypatch.setattr(lg_rate, "_local_wait", lambda rate=None: seen.append(rate))
    lg_rate.take()
    assert seen == [None]                                         # 로컬 단독 실행은 예전처럼 LG_RATE


def test_fallback_rate_spaces_starts_a_second_apart(monkeypatch):
    monkeypatch.setattr(lg_rate, "_starts", [])
    monkeypatch.setattr(lg_rate, "_rest_until", 0.0)
    t0 = time.monotonic()
    for _ in range(3):
        lg_rate._local_wait(1)
    assert time.monotonic() - t0 >= 2 * lg_rate.WIN - 0.05
