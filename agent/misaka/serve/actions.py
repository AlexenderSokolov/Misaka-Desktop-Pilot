"""Structured, local-only operations on an existing native session or material."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.routing import Route

from misaka.core.session_manager import SessionManager
from misaka.core.session_write_lock import SessionWriteConflictError, SessionWriteLock

from . import sessions, worker, workspaces
from .action_catalog import SESSION_CHANGES, catalog
from .contracts import Identifier


class Action(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    requestId: Identifier
    workspaceId: Identifier
    action: Identifier
    sessionId: Identifier | None = None
    ownerInstanceId: Identifier | None = None
    revision: int = Field(default=0, ge=0)
    entryId: Identifier | None = None
    summary: str = Field(default="", max_length=12000)
    quote: str = Field(default="", max_length=4096)
    sourceIds: list[Identifier] = Field(default_factory=list, max_length=12)
    confirmation: str = Field(default="", max_length=128)

    def digest(self):
        data = self.model_dump_json(exclude={"confirmation"}).encode()
        return hashlib.sha256(data).hexdigest()


def _verify(root, cmd):
    if not cmd.sourceIds or not cmd.quote.strip():
        raise HTTPException(400, "请选择材料并填写原句。")
    folder, sources = workspaces.selected(root, cmd.workspaceId, cmd.sourceIds)
    pages, hits, complete = 0, [], True
    for source in sources:
        source.path(folder)
        for page in range(1, source.pages + 1):
            if pages >= 2000 or len(hits) >= 100:
                complete = False
                break
            text = source.text(folder, page)
            pages += 1
            offset = text.find(cmd.quote)
            if offset >= 0:
                hits.append(
                    {
                        "sourceId": source.id,
                        "name": source.name,
                        "page": page,
                        "start": offset,
                        "end": offset + len(cmd.quote),
                        "quote": cmd.quote,
                    }
                )
    return {"hits": hits, "scanned": pages, "complete": complete, "calls": 0}


def _entries(manager):
    # Only completed turns can become branch heads. Never return an internal prompt.
    rows = []
    ancestors = {}
    for entry in manager.getEntries():
        parent = ancestors.get(entry.get("parentId"))
        local = (
            entry.get("type") == "custom" and entry.get("customType") == worker.LOCAL
        )
        reply = (
            entry.get("type") == "message"
            and entry["message"].get("role") == "assistant"
        )
        if local or (
            reply
            and entry["message"].get("stopReason")
            not in ("toolUse", "error", "aborted")
        ):
            value = entry["data"]["text"] if local else worker._text(entry["message"])
            if value:
                rows.append(
                    {
                        "id": entry["id"],
                        "parent": parent,
                        "label": value[:120],
                        "local": local,
                    }
                )
                parent = entry["id"]
        ancestors[entry["id"]] = parent
    return rows


def _receipt(manager, cmd):
    with manager.ledger.db() as db:
        row = db.execute(
            "SELECT digest,result FROM session_operations WHERE id=?", (cmd.requestId,)
        ).fetchone()
    if row is None:
        return None
    if row[0] != cmd.digest():
        raise HTTPException(409, "请求编号已用于其他操作。")
    return (
        json.loads(row[1])
        if row[1]
        else {"requestId": cmd.requestId, "status": "unknown"}
    )


def _change(manager, cmd, path, row, native):
    sid = cmd.sessionId
    if cmd.action == "session.compact":
        if not cmd.summary.strip():
            raise HTTPException(400, "请先确认保留的摘要。")
    elif cmd.action == "session.fork":
        if not any(x["id"] == cmd.entryId for x in _entries(native)):
            raise HTTPException(409, "分支位置无效。")
    elif not native.getLeafId():
        raise HTTPException(409, "当前会话尚无内容。")
    with manager.ledger.db() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM requests WHERE id=?", (cmd.requestId,)).fetchone():
            raise HTTPException(409, "请使用新的请求编号。")
        if not db.execute(
            "INSERT OR IGNORE INTO session_operations VALUES(?,?,NULL)",
            (cmd.requestId, cmd.digest()),
        ).rowcount:
            raise HTTPException(409, "操作正在处理，请核对回执。")
    if cmd.action == "session.compact":
        native.appendCompaction(cmd.summary, None, 0, details={"origin": "author"})
        manager.ledger.advance(sid, stamp=worker.stamp(path))
    else:
        # The branch owns its own transcript. The parent file stays unchanged.
        fork = SessionManager.open(str(path))
        leaf = cmd.entryId if cmd.action == "session.fork" else fork.getLeafId()
        target = Path(fork.createBranchedSession(leaf))
        title = row["title"][:145] + (" · 分支" if cmd.entryId else " · 副本")
        fork.appendSessionInfo(title)
        fork.rewrite_file()
        sid = fork.getSessionId()
        manager.ledger.add(
            sid, cmd.workspaceId, title, target.name, worker.stamp(target)
        )
    result = {"requestId": cmd.requestId, "sessionId": sid, "status": "completed"}
    with manager.ledger.db() as db:
        db.execute(
            "UPDATE session_operations SET result=? WHERE id=?",
            (json.dumps(result), cmd.requestId),
        )
    return result


def _session_action(manager, cmd, execute):
    if execute:
        existing = _receipt(manager, cmd)
        if existing:
            return existing
    if cmd.action not in SESSION_CHANGES | {"session.tree"} or not cmd.sessionId:
        raise HTTPException(400, "未知会话操作。")
    if cmd.ownerInstanceId != manager._owner(cmd.sessionId):
        raise HTTPException(409, worker.BUSY)
    row, path, cwd = manager._lookup(cmd.sessionId)
    if row["workspaceId"] != cmd.workspaceId:
        raise HTTPException(403, "该会话不属于当前项目。")
    try:
        with (
            manager._reserve(cmd.sessionId, path),
            SessionWriteLock.acquire(str(path)) as lock,
        ):
            row = manager.ledger.row(cmd.sessionId)
            if row["revision"] != cmd.revision:
                raise HTTPException(409, "会话已变更，请刷新。")
            worker.check_file(path, cmd.sessionId, cwd, row["stamp"])
            native = SessionManager.openWritable(str(path), writer_lock=lock)
            if cmd.action == "session.tree":
                return {"entries": _entries(native), "calls": 0}
            token = hmac.digest(manager.instance, cmd.digest().encode(), "sha256").hex()
            if not execute:
                return {
                    "confirmation": token,
                    "calls": 0,
                    "action": cmd.action,
                    "title": row["title"],
                }
            if not cmd.confirmation.isascii() or not hmac.compare_digest(
                token, cmd.confirmation
            ):
                raise HTTPException(409, "请先预览并确认当前操作。")
            return _change(manager, cmd, path, row, native)
    except SessionWriteConflictError:
        raise HTTPException(409, worker.BUSY) from None


async def available(request):
    state = request.app.state
    wid = request.query_params.get("workspaceId")
    sid = request.query_params.get("sessionId")
    if wid:
        workspaces.workspace_path(state.root, wid)
    valid = bool(
        sid and sessions._manager(request.app).ledger.row(sid)["workspaceId"] == wid
    )
    return JSONResponse(
        {
            "actions": catalog(state.capabilities, valid, bool(wid)),
            "capabilities": state.capabilities,
        }
    )


async def perform(request):
    cmd = Action.model_validate(await request.json())
    state = request.app.state
    execute = request.url.path.endswith("/execute")
    if cmd.action == "doc.verify":
        result = await asyncio.to_thread(_verify, state.root, cmd)
    else:
        result = await asyncio.to_thread(
            _session_action, sessions._manager(request.app), cmd, execute
        )
        if result.get("status") == "completed":
            state.emit(cmd.workspaceId, "session", result["sessionId"])
    return JSONResponse(result)


routes = [
    Route("/api/v1/capabilities", available),
    Route("/api/v1/actions", available),
    Route("/api/v1/actions/preview", perform, methods=["POST"]),
    Route("/api/v1/actions/execute", perform, methods=["POST"]),
]
