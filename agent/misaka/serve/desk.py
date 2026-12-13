"""Authenticated local reading, research and revision operations."""
from __future__ import annotations

import asyncio
import base64

from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.routing import Route

from misaka.serve import desk_actions as actions
from misaka.serve import desk_runner as runner
from misaka.serve import desk_store as store
from misaka.serve.desk_commands import (
    Control,
    Export,
    Inquiry,
    Note,
    Plan,
    Privacy,
    Revision,
    Sample,
    parse,
)

BASE = "/api/v1/workspaces/{id}/desk"


def _write(root, wid, client, data, digest):
    with store.transaction(root, wid, board=isinstance(data, (Control, Privacy))) as (db, state):
        if store.check_receipt(db, wid, client, data.requestId, digest):
            return state, None
        if isinstance(data, Control) and data.action == "stop":
            active = store.find(state["runs"], data.runId)
            if not active.get("_startedAt", state["revision"]) <= data.revision <= state["revision"]:
                raise HTTPException(409, "研究已由新的执行接手，请核对后再停止。")
        elif not isinstance(data, Control) or data.action != "revoke":
            store.require_version(state, data.revision)
        job = None
        if isinstance(data, Sample):
            store.sample(db, state, root, wid)
        elif isinstance(data, Privacy):
            actions.privacy(root, wid, state, data)
        elif isinstance(data, Note):
            actions.save_note(root, wid, state, data)
        elif isinstance(data, Plan):
            actions.plan_run(root, wid, state, data)
        elif isinstance(data, Inquiry):
            actions.inquire(state, data)
        elif isinstance(data, Revision):
            actions.revision(root, wid, state, store.find(state["runs"], data.runId), data)
        elif isinstance(data, Control):
            run = store.find(state["runs"], data.runId)
            if data.planVersion is not None and data.planVersion != run.get("planVersion"):
                raise HTTPException(409, "计划版次已变化，请重新核对。")
            if data.action == "revoke":
                actions.revoke_chain(root, wid, state, run["id"])
            else:
                actions.control(root, wid, run, data.action)
                if data.action in ("approve", "resume"):
                    store.validate_origins(state, run)
                    run["_startedAt"] = state["revision"] + 1
                    if run.get("driver") == "scoped":
                        from misaka.serve import desk_board
                        desk_board.activate(db, root, wid, run)
            job = (data.runId, run["_attempt"])
        if isinstance(data, (Control, Privacy)):
            from misaka.serve import desk_board
            for candidate in state["runs"]:
                if not candidate.get("nativeRunId"):
                    continue
                if candidate.get("_lease") and candidate["status"] != "running":
                    desk_board.stop(db, candidate)
                if candidate["status"] == "revoked" and not candidate.get("_withdrawn"):
                    desk_board.withdraw(db, root, candidate)
                if candidate["status"] == "limited" and candidate.get("partial"):
                    desk_board.partial(db, candidate)
        db.execute("INSERT INTO desk_receipts VALUES(?,?,?,?)", (wid, client, data.requestId, digest))
        store.save(db, wid, state)
        return state, job


def jobs(app):
    if not hasattr(app.state, "desk_jobs"):
        app.state.desk_jobs = {}
    return app.state.desk_jobs


async def dispatch(request):
    app = request.app
    root = app.state.root
    wid, client = request.path_params["id"], request.state.client_id
    if request.method == "GET":
        return JSONResponse(store.public(await asyncio.to_thread(store.read, root, wid)))
    body = await request.json()
    data = parse.validate_python(body)
    digest = store.request_digest(body)
    # Authorizing a plan may need local model discovery. Never hold a write
    # transaction over that await, and compare the revision again before commit.
    if isinstance(data, Plan) or data.action in ("approve", "resume"):
        with store.transaction(root, wid) as (db, state):
            if store.check_receipt(db, wid, client, data.requestId, digest):
                return JSONResponse(store.public(state))
            store.require_version(state, data.revision)
        if isinstance(data, Plan):
            run = actions.plan_run(root, wid, state, data)
        else:
            run = store.find(state["runs"], data.runId)
        await runner.validate_plan(run)
    state, job = await asyncio.to_thread(_write, root, wid, client, data, digest)
    if data.action == "revoke" or (isinstance(data, Privacy) and data.localOnly):
        for run in state["runs"]:
            task = jobs(app).get((wid, run["id"]))
            if task and run["status"] == "revoked":
                task.cancel()
    if job:
        rid, attempt = job
        key = (wid, rid)
        active = jobs(app)
        if attempt:
            task = asyncio.create_task(runner.execute(root, wid, rid, attempt))
            active[key] = task

            def finished(done):
                if active.get(key) is done:
                    active.pop(key, None)

            task.add_done_callback(finished)
        elif key in active:
            active[key].cancel()
    if isinstance(data, Sample):
        app.state.emit(wid, "materials", state["sampleId"])
    return JSONResponse(store.public(state))


def _export(root, wid, data):
    from misaka.core.research.desk_evidence import manuscript
    from misaka.serve.desk_manuscript import checked_sources
    from misaka.serve.wordcopy import render_docx, verify_docx

    state = store.read(root, wid)
    store.require_version(state, data.revision)
    run = store.find(state["runs"], data.runId)
    if run["status"] not in ("done", "limited"):
        raise HTTPException(409, "无法导出未交付或已撤权的稿件。")
    source, pages = store.permitted(root, wid, run)
    version = actions.version_of(run, data.version)
    if not manuscript(version["body"]):
        raise HTTPException(409, "所选版本没有可导出的正文。")
    pending = list(version["pending"])
    if not version.get("paragraphs"):
        pending.append("旧稿未保存分段核对记录，请重新核对引文。")
    snapshot = {"title": run["question"], "body": version["body"], "pending": pending,
                "sources": checked_sources(run, version, source, pages), "issues": version.get("issues", []),
                "review": version.get("review", ""), "adopted": run["adopted"] == data.version, "version": data.version}
    try:
        content = render_docx(**snapshot)
        verify_docx(content, **snapshot)
    except (OSError, ValueError) as error:
        raise HTTPException(409, "Word 副本未通过写入与回读核对，所选版本未改变。") from error
    store.require_version(store.read(root, wid), data.revision)
    return {"filename": f"Misaka-{data.runId[:8]}-v{data.version}-{store.token()[:6]}.docx",
            "content": base64.b64encode(content).decode("ascii")}


async def export(request):
    data = Export.model_validate(await request.json())
    return JSONResponse(await asyncio.to_thread(_export, request.app.state.root, request.path_params["id"], data))


def active_count(app):
    return len(jobs(app))


async def stop_all(app):
    pending = list(jobs(app).values())
    for task in pending:
        task.cancel()
    if pending:
        await asyncio.gather(*pending, return_exceptions=True)


async def close(app):
    await stop_all(app)


routes = [
    Route(BASE, dispatch, methods=["GET", "POST"]),
    Route(BASE + "/export", export, methods=["POST"]),
]
