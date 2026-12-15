"""Drive bounded native reading via the real paired service and an isolated model adapter."""

import asyncio
import json
import time
from uuid import uuid4

import pytest

from misaka.serve import desk_model, reading
from tests.serve.test_desk import Desk, browser


@pytest.fixture
def study(tmp_path, monkeypatch):
    prompts = []

    async def confirm(*a, **kw):
        return {
            "test/reader": {
                "contextWindow": 32000,
                "maxOutput": 3200,
                "levels": ["auto"],
                "researchDefault": "auto",
                "fingerprint": "a" * 64,
                "endpoint": "http://127.0.0.1:4001",
                "isLocal": True,
            }
        }

    async def ask(model, prompt, check, config):
        check()
        assert model == "test/reader"
        prompts.append(prompt)
        return (
            json.dumps(
                {
                    "summary": "结论" + str(len(prompts)),
                    "understanding": "旧判断留档" + str(len(prompts)),
                    "quotes": [
                        {"material": 1, "page": 5, "quote": "外来流民"},
                        {"material": 1, "page": 5, "quote": "根本不存在的引语"},
                    ],
                    "questions": ["名册边界如何确定？"],
                },
                ensure_ascii=False,
            ),
            123,
            False,
            None,
            {},
        )

    monkeypatch.setattr(desk_model, "confirm", confirm)
    monkeypatch.setattr(desk_model, "ask", ask)
    with browser(tmp_path / "工作台") as c:
        d = Desk(c)
        d.do("sample")
        sid = d.state["sampleId"]
        d.do(
            "note",
            sourceId=sid,
            page=5,
            quote="外来流民",
            text="私注Q7X",
            question="未经选择的问题",
        )
        d.graph = d.path.removesuffix("desk") + "reading-graph"
        d.sid = sid
        d.open_request = {
            "action": "open",
            "requestId": uuid4().hex,
            "question": "哪些人不在名册？",
            "materials": [{"sourceId": sid, "ranges": [{"first": 5, "last": 5}]}],
        }
        d.prompts = prompts
        yield d


def post(d, body, code=200):
    response = d.client.post(d.graph, json=body)
    assert response.status_code == code, response.text
    return response.json()


def get(d, graph):
    res = d.client.get(d.graph, params={"readingId": graph["id"]})
    assert res.status_code == 200, res.text
    return res.json()


def prepare(d, graph, method="overview", node="N0", **opts):
    req = {
        "action": "preview",
        "requestId": uuid4().hex,
        "readingId": graph["id"],
        "revision": graph["revision"],
        "model": "test/reader",
        "operation": {"method": method, "nodeId": node, **opts},
    }
    preview = post(d, req)
    assert preview["calls"] == (len(opts["lenses"]) if opts.get("lenses") else 1)
    assert "Q7X" not in str(preview)
    return {**req, "action": "execute", "approval": preview["approval"]}


def wait(d, graph):
    for _ in range(130):
        result = get(d, graph)
        if not result["busy"]:
            return result
        time.sleep(0.04)
    pytest.fail("reading did not finish")


def act(d, graph, *args, **opts):
    req = prepare(d, graph, *args, **opts)
    post(d, req)
    post(d, req)
    result = wait(d, graph)
    assert result["operations"][0]["status"] == "completed", result["operations"][0]
    return result


def test_graph_branches_compare_reread_and_exact_quotes(study):
    d = study
    graph = post(d, d.open_request)
    assert graph["id"] == post(d, d.open_request)["id"]
    assert not d.prompts
    first = act(d, graph)
    assert len(first["nodes"]) == 1 and first["nodes"][0]["summary"] == "结论1"
    section = first["nodes"][0]["sections"][0]
    assert section["quotes"][0]["quote"] == "外来流民"
    assert section["quotes"][0]["page"] == 5
    assert len(section["quotes"]) == 1 and section["pending"] == 1
    branch = act(d, first, "reconstruct", lenses=["经济角度", "社会角度"])
    assert len(d.prompts) == 3 and len(branch["nodes"]) == 3
    assert all("旧判断留档1" not in p for p in d.prompts[1:3])
    assert "经济角度" not in d.prompts[2] and "社会角度" not in d.prompts[1]
    compared = act(d, branch, "compare", "N1", using=["N2"])
    assert compared["nodes"][-1]["parents"] == ["N1", "N2"]
    assert "旧判断留档2" in d.prompts[3] and "旧判断留档3" in d.prompts[3]
    reread = act(d, compared, "reread", "N0", using=["N3"])
    assert reread["nodes"][-1]["parents"] == ["N0", "N3"]
    assert "旧判断留档1" in d.prompts[-1] and "旧判断留档4" in d.prompts[-1]
    assert reread["nodes"][0]["summary"] == "结论1"
    assert len(d.prompts) == 5 and all(
        "外来流民" in p
        and "Q7X" not in p
        and "未经选择的问题" not in p
        and "十有其九" not in p
        for p in d.prompts
    )
    assert (
        sum(call["tokens"] for op in reread["operations"] for call in op["receipts"])
        == 615
    )
    assert (
        d.client.get(d.graph, params={"sourceId": d.sid}).json()["readings"][0]["id"]
        == graph["id"]
    )
    assert "Q7X" not in str(reread)
    post(d, {**d.open_request, "question": "混淆旧操作"}, 409)


def test_stale_approval_revocation_and_interruption(study, monkeypatch):
    d = study
    graph = post(d, d.open_request)
    req = prepare(d, graph)
    post(d, {**req, "operation": {"nodeId": "N0", "method": "transform"}}, 409)

    async def block(model, prompt, check, config):
        check()
        d.prompts.append(prompt)
        await asyncio.sleep(30)

    monkeypatch.setattr(desk_model, "ask", block)
    post(d, req)
    for _ in range(100):
        if d.prompts:
            break
        time.sleep(0.02)
    assert len(d.prompts) == 1
    post(d, {**req, "requestId": uuid4().hex}, 409)
    post(
        d,
        {
            "action": "stop",
            "requestId": uuid4().hex,
            "readingId": graph["id"],
            "target": req["requestId"],
        },
    )
    after = wait(d, graph)
    assert after["operations"][0]["receipts"][0]["status"] == "unknown"
    assert not after["nodes"][0]["sections"]
    post(d, req)
    assert len(d.prompts) == 1
    fresh = prepare(d, after, "generate")
    d.do("privacy", sourceId=d.sid, localOnly=True)
    post(d, fresh, 403)
    assert get(d, graph)["blocked"]
    assert len(d.prompts) == 1


def test_japanese_token_search():
    assert {"かた", "たり", "カナ"}.issubset(reading._terms("かたり カナ"))


def test_all_actions_use_their_native_methods_and_keep_prior_authorization(study):
    d = study
    graph = post(d, d.open_request)
    for method in (
        "overview",
        "reconstruct",
        "presuppose",
        "transform",
        "translate",
        "generate",
    ):
        graph = act(d, graph, method)
        assert "# Reading action: " + method in d.prompts[-1]
    assert len(graph["nodes"][0]["sections"]) == 6
    assert all(
        section["mode"] == "continue" for section in graph["nodes"][0]["sections"]
    )
    req = prepare(d, graph, "overview")
    d.do("privacy", sourceId=d.sid, localOnly=True)
    d.do("privacy", sourceId=d.sid, localOnly=False)
    post(d, req, 409)
    assert len(d.prompts) == 6


def test_partial_fork_cannot_overspend_or_resend_unknown(study, monkeypatch):
    d = study
    graph = post(d, {**d.open_request, "limit": 2})
    default = desk_model.ask

    async def answer(model, prompt, check, config):
        if "社会角度" in prompt:
            raise RuntimeError("no receipt")
        return await default(model, prompt, check, config)

    monkeypatch.setattr(desk_model, "ask", answer)
    req = prepare(d, graph, "transform", lenses=["经济角度", "社会角度"])
    post(d, req)
    after = wait(d, graph)
    assert after["used"] == 2
    assert after["operations"][0]["status"] == "partial"
    assert [r["status"] for r in after["operations"][0]["receipts"]] == [
        "confirmed",
        "unknown",
    ]
    assert [node["id"] for node in after["nodes"]] == ["N0", "N1"]
    post(
        d,
        {
            "action": "preview",
            "requestId": uuid4().hex,
            "readingId": after["id"],
            "revision": after["revision"],
            "model": "test/reader",
            "operation": {"method": "overview", "nodeId": "N1"},
        },
        409,
    )
    assert len(d.prompts) == 1


def test_private_annotation_does_not_cancel_an_approved_reading(study):
    d = study
    graph = post(d, d.open_request)
    req = prepare(d, graph)
    d.do(
        "note", sourceId=d.sid, page=5, quote="外来流民", text="新私注Q9R", question=""
    )
    post(d, req)
    result = wait(d, graph)
    assert result["operations"][0]["status"] == "completed"
    assert "新私注Q9R" not in d.prompts[-1]
