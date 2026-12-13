"""The sole stub is a loopback provider. Native locks, processes, guards, and controls are real."""
import asyncio
import json

import pytest

from misaka.config import home
from tests.http_capture import Reply, captureServer
from tests.test_subagent_native_startup import isolated as isolated  # noqa: PLC0414


@pytest.fixture
def service(isolated, monkeypatch):
    from misaka.serve.sessions import Sessions

    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        monkeypatch.delenv(name, raising=False)
    return Sessions(isolated, lambda *_: None, lambda *_: isolated / "workspace",
                    lambda *_: "[1:12] 带页码的材料")


def configure(url):
    home.path("models").write_text(json.dumps({"providers": {"fixture": {
        "baseUrl": url, "api": "anthropic-messages", "apiKey": "fixture-only",
        "models": [{"id": "fixture-model", "name": "Fixture", "reasoning": False,
                    "input": ["text"], "contextWindow": 200000, "maxTokens": 1024,
                    "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}]}}}), encoding="utf-8")
    home.path("settings").write_text(json.dumps({
        "defaultProvider": "fixture", "defaultModel": "fixture-model", "retry": {"enabled": False},
    }), encoding="utf-8")


def respond(request):
    messages = request.body["messages"]
    ask = "ASK_ONCE" in str(messages) and "tool_result" not in str(messages)
    params = {"questions": [{"header": "比较", "question": "先看哪里？", "multiSelect": False,
                             "options": [{"label": "A", "description": "附录"},
                                         {"label": "B", "description": "正文"}]}]}
    events = [
        {"type": "message_start", "message": {
            "id": "fixture", "type": "message", "role": "assistant", "content": [],
            "model": "fixture-model", "stop_reason": None, "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 0}}},
        {"type": "content_block_start", "index": 0, "content_block": (
            {"type": "tool_use", "id": "fixture-ask", "name": "AskUserQuestion", "input": {}}
            if ask else {"type": "text", "text": ""})},
        {"type": "content_block_delta", "index": 0, "delta": (
            {"type": "input_json_delta", "partial_json": json.dumps(params)}
            if ask else {"type": "text_delta", "text": "回答 [1:12]"})},
        {"type": "content_block_stop", "index": 0},
        {"type": "message_delta", "delta": {"stop_reason": "tool_use" if ask else "end_turn",
                                            "stop_sequence": None}, "usage": {"output_tokens": 1}},
        {"type": "message_stop"},
    ]
    return Reply(body="".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n"
                              for event in events).encode())


def packet(view, action, key, **payload):
    return {"ownerInstanceId": view["ownerInstanceId"], "revision": view["revision"],
            "requestId": key, "action": action, **payload}


async def wait_for(service, key):
    async with asyncio.timeout(25):
        while (result := service.receipt(key))["status"] == "accepted":
            await asyncio.sleep(.02)
        assert result["status"] == "completed", result


async def test_native_model_and_reopen(service):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        view = service.create("ws", "原文")
        sid = view["id"]
        body = packet(view, "input", "first", text="/research chapter", sourceIds=["s1"])
        await asyncio.gather(service.submit(sid, body), service.submit(sid, body))
        await wait_for(service, "first")
        assert len(server.requests) == 1
        initial = service.snapshot(sid)
        assert [m["text"] for m in initial["messages"]] == ["/research chapter", "回答 [1:12]"]
        assert [m["sourceIds"] for m in initial["messages"]] == [["s1"], ["s1"]]
        assert "带页码的材料" in str(server.requests[0].body["messages"])
        assert [tool["name"] for tool in server.requests[0].body["tools"]] == ["AskUserQuestion"]
        await service.submit(sid, packet(initial, "input", "second", text="下一段"))
        await wait_for(service, "second")
        assert len(server.requests) == 2
        assert "/research chapter" in str(server.requests[-1].body["messages"])
        assert service.snapshot(sid)["preview"] == ""


async def test_native_question_round_trip(service):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        view = service.create("ws", "问题")
        sid = view["id"]
        original = packet(view, "input", "ask", text="ASK_ONCE")
        await service.submit(sid, original)
        async with asyncio.timeout(20):
            while not (items := service.inbox.pending("ws")):
                assert service.receipt("ask")["status"] == "accepted", service.snapshot(sid)
                await asyncio.sleep(.03)
        item, = items
        assert item["kind"] == "question"
        # The first window lost the acknowledgement and retries while the owner is still working.
        assert (await service.submit(sid, original))["status"] == "accepted"
        assert len(server.requests) == 1
        assert service.snapshot(sid)["state"] == "working"
        for operation, expected in (("pause", "paused"), ("resume", "working")):
            await service.submit(sid, packet(service.snapshot(sid), operation, operation))
            await wait_for(service, operation)
            assert service.snapshot(sid)["state"] == expected
        service.inbox.answer(item["id"], {"revision": item["revision"], "ownerInstanceId": item["ownerInstanceId"],
                                         "answers": {"先看哪里？": "B"}})
        await wait_for(service, "ask")
        assert len(server.requests) == 2 and "Answer: B" in str(server.requests[1].body["messages"])


async def test_abort_waiting_question_settles_once(service):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        view = service.create("ws", "停止")
        sid = view["id"]
        await service.submit(sid, packet(view, "input", "turn", text="ASK_ONCE"))
        async with asyncio.timeout(20):
            while not service.inbox.pending("ws"):
                assert service.receipt("turn")["status"] == "accepted"
                await asyncio.sleep(.02)
            response = await service.submit(sid, packet(service.snapshot(sid), "abort", "abort-request"))
            assert response["status"] == "accepted"
            await wait_for(service, "abort-request")
            while sid in service.turns:
                await asyncio.sleep(.02)
        assert service.inbox.pending("ws") == []
        assert len(server.requests) == 1
        assert not service.snapshot(sid)["stopping"]


async def test_decline_project_config_preserves_global_and_does_not_remember(service):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        local = service.root / "workspace" / home.DIR_NAME
        local.mkdir()
        settings = local / "settings.json"
        settings.write_text('{"defaultProvider":"not-a-provider"}', encoding="utf-8")
        view = service.create("ws", "授权")
        await service.submit(view["id"], packet(view, "input", "turn", text="独立问题"))
        async with asyncio.timeout(20):
            while not (items := service.inbox.pending("ws")):
                assert service.receipt("turn")["status"] == "accepted"
                await asyncio.sleep(.02)
            item, = items
            assert not server.requests and item["kind"] == "projectTrust"
            assert str(service.root) not in str(item)
            service.inbox.answer(item["id"], {"revision": item["revision"], "cancel": True,
                                             "ownerInstanceId": item["ownerInstanceId"]})
            await wait_for(service, "turn")
            assert len(server.requests) == 1
            assert not home.path("trust").exists()
            assert settings.read_text(encoding="utf-8") == '{"defaultProvider":"not-a-provider"}'


async def test_confirmed_service_exit_releases_paused_worker(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from misaka.core.platform import processes
    from misaka.serve.worker import watch_service

    calls = []

    def observation(pid, identity):
        calls.append((pid, identity))
        return SimpleNamespace(exit_kind="gone" if len(calls) == 2 else None)

    monkeypatch.setattr(processes, "observe_liveness", observation)
    catalog = SimpleNamespace(session=SimpleNamespace(abort=AsyncMock()),
                              control=SimpleNamespace(paused=True, abort_requested=asyncio.Event()))
    await asyncio.wait_for(watch_service(catalog, 123, "original", interval=.01), timeout=2)
    assert calls == [(123, "original"), (123, "original")]
    assert not catalog.control.paused and catalog.control.abort_requested.is_set()
    catalog.session.abort.assert_awaited_once()


SELECTION = {"expectedProvider": "fixture", "expectedModel": "fixture-model"}


def test_windows_venv_owner_requires_our_live_launcher_and_matching_interpreter(monkeypatch, tmp_path):
    from types import SimpleNamespace

    import psutil

    from misaka.serve import sessions

    launcher = tmp_path / "launcher.exe"
    interpreter = tmp_path / "python.exe"
    for path in (launcher, interpreter):
        path.touch()
    proc = SimpleNamespace(pid=12, returncode=None)
    parent = SimpleNamespace(pid=12, exe=lambda: str(launcher))
    owner = SimpleNamespace(parent=lambda: parent, exe=lambda: str(interpreter))
    monkeypatch.setattr(sessions, "sys", SimpleNamespace(platform="win32", executable=str(launcher)))
    monkeypatch.setattr(psutil, "Process", lambda pid=None: owner if pid == 15 else
                        SimpleNamespace(exe=lambda: str(interpreter)))
    monkeypatch.setattr(sessions.processes, "identity", lambda pid: f"host:{pid}:123")
    record = {"pid": 15, "identity": "host:15:123"}
    assert sessions._is_worker_process(proc, record)
    assert not sessions._is_worker_process(proc, {"pid": 15})
    assert not sessions._is_worker_process(proc, {**record, "identity": "host:15:99"})
    parent.pid = 42
    assert not sessions._is_worker_process(proc, record)
    parent.pid = 12
    parent.exe = lambda: str(interpreter)
    assert not sessions._is_worker_process(proc, record)
    parent.exe = lambda: str(launcher)
    owner.exe = lambda: str(launcher)
    assert not sessions._is_worker_process(proc, record)
    assert sessions._is_worker_process(proc, {"pid": 12, "identity": "host:12:123"})
    assert not sessions._is_worker_process(proc, {"pid": 12, "identity": "host:12:99"})
    proc.returncode = 1
    assert not sessions._is_worker_process(proc, {"pid": 12, "identity": "host:12:123"})


def change_selection():
    """Switch to a second valid model, still on the guarded loopback endpoint."""
    models = json.loads(home.path("models").read_text(encoding="utf-8"))
    choices = models["providers"]["fixture"]["models"]
    choices.append({**choices[0], "id": "another-model"})
    home.path("models").write_text(json.dumps(models), encoding="utf-8")
    home.path("settings").write_text(json.dumps({
        "defaultProvider": "fixture", "defaultModel": "another-model", "retry": {"enabled": False},
    }), encoding="utf-8")


def assert_refused(receipt):
    assert receipt["status"] == "rejected", receipt
    assert "刷新" in receipt["error"] and "重新确认" in receipt["error"]


@pytest.mark.parametrize("changed", [{"expectedProvider": "other"}, {"expectedModel": "other"}])
async def test_stale_model_refused_at_admission(service, changed):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        view = service.create("ws", "授权")
        body = packet(view, "input", "stale", text="不应发出", **{**SELECTION, **changed})
        receipt = await service.submit(view["id"], body)
        assert_refused(receipt)
        assert not service.turns and not server.requests
        assert await service.submit(view["id"], body) == receipt
        assert not service.snapshot(view["id"])["messages"]


@pytest.mark.parametrize("selection", [SELECTION, {}])
async def test_model_switch_after_admission_cannot_redirect_a_turn(service, selection):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        view = service.create("ws", "原文")
        body = packet(view, "input", "pending", text="不应发出", sourceIds=["s1"], **selection)
        assert (await service.submit(view["id"], body))["status"] == "accepted"
        change_selection()
        await asyncio.wait_for(service.turns[view["id"]].task, timeout=20)
        assert_refused(service.receipt("pending"))
        assert not server.requests and not service.snapshot(view["id"])["messages"]


async def test_model_switch_while_project_permission_open_is_refused(service):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        local = service.root / "workspace" / home.DIR_NAME
        local.mkdir()
        (local / "settings.json").write_text("{}", encoding="utf-8")
        view = service.create("ws", "项目授权")
        await service.submit(view["id"], packet(view, "input", "turn", text="不应发出", **SELECTION))
        async with asyncio.timeout(20):
            while not (items := service.inbox.pending("ws")):
                assert service.receipt("turn")["status"] == "accepted"
                await asyncio.sleep(.02)
            item, = items
            assert item["kind"] == "projectTrust"
            change_selection()
            service.inbox.answer(item["id"], {"revision": item["revision"], "cancel": True,
                                             "ownerInstanceId": item["ownerInstanceId"]})
            await service.turns[view["id"]].task
        assert_refused(service.receipt("turn"))
        assert not server.requests and not service.snapshot(view["id"])["messages"]


async def test_changed_model_stops_followup_after_question(service):
    with captureServer(respond) as server:
        configure(server.baseUrl)
        view = service.create("ws", "模型追问")
        await service.submit(view["id"], packet(view, "input", "turn", text="ASK_ONCE", **SELECTION))
        async with asyncio.timeout(20):
            while not (items := service.inbox.pending("ws")):
                assert service.receipt("turn")["status"] == "accepted"
                await asyncio.sleep(.02)
            item, = items
            assert item["kind"] == "question" and len(server.requests) == 1
            change_selection()
            service.inbox.answer(item["id"], {"revision": item["revision"], "answers": {"先看哪里？": "B"},
                                             "ownerInstanceId": item["ownerInstanceId"]})
            await service.turns[view["id"]].task
        assert_refused(service.receipt("turn"))
        assert len(server.requests) == 1
