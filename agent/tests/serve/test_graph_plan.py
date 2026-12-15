from unittest.mock import AsyncMock

from tests.serve.test_desk import Desk
from tests.serve.test_research_api import (  # noqa: F401
    API,
    RUNS,
    client,
    model,
    workspace,
)


def test_graph_preview_is_local_and_bound_to_authorized_input(
    client, model, monkeypatch  # noqa: F811
):
    from misaka.core.research import runs
    from misaka.serve import research, workspaces

    desk = Desk(client)
    desk.do("sample")
    assert client.post(API + "/setup/sister", json={"id": "10032"}).status_code == 200
    runner = AsyncMock()
    monkeypatch.setattr(research.Research, "launch", runner)
    body = {
        "workspaceId": desk.id,
        "requestId": "graph-integration",
        "question": "查明名册范围",
        "sourceIds": [desk.state["sampleId"]],
        "maxCalls": 8,
        "maxNodes": 3,
        "maxDepth": 2,
        "parallel": 2,
        "sisterParallel": 1,
    }
    res = client.post(RUNS + "/preview", json=body)
    assert res.status_code == 200, res.text
    inspect = res.json()
    assert "外来流民" in inspect["excerpt"]
    assert not model.requests and not runner.called
    args = body | {
        "previewDigest": inspect["digest"],
        "expectedModels": inspect["models"],
    }
    assert client.post(RUNS, json=args | {"maxNodes": 8}).status_code == 409
    old = workspaces.context_for
    monkeypatch.setattr(workspaces, "context_for", lambda *a: "different text")
    assert client.post(RUNS, json=args).status_code == 409
    monkeypatch.setattr(workspaces, "context_for", old)
    launch = client.post(RUNS, json=args)
    assert launch.status_code == 201, launch.text
    rid = launch.json()["id"]
    assert client.post(RUNS, json=args).json()["id"] == rid
    assert runner.await_count == 1
    run = runs.get(client.app.state.research.con, rid)
    limits = runs.limits(run)
    assert [
        limits[k] for k in ("max_depth", "max_nodes", "parallel", "sister_parallel")
    ] == [2, 3, 2, 1]
    assert not model.requests
