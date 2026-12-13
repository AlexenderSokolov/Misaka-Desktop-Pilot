"""Atomic desk revisions, durable request receipts and scoped local material lookup."""
from __future__ import annotations

import hashlib
import json
import os
import secrets
from contextlib import closing, contextmanager
from pathlib import Path

import psutil
from starlette.exceptions import HTTPException

from misaka.core.research.desk import SAMPLE
from misaka.core.research.desk_tools import releasable
from misaka.serve import sources, workspaces


def token():
    return secrets.token_hex(16)


def find(items, key, message="找不到这项工作。"):
    item = next((entry for entry in items if entry["id"] == key), None)
    if not item:
        raise HTTPException(404, message)
    return item


def require_version(state, expected):
    if state["revision"] != expected:
        raise HTTPException(409, "项目记录已更新，请刷新后核对再操作。")


def unpack(row):
    if row is None:
        return {"revision": 0, "sampleId": None, "notes": [], "runs": []}
    return json.loads(row[0])


def empty_schema(db):
    db.execute("CREATE TABLE IF NOT EXISTS desks(workspace TEXT PRIMARY KEY, document TEXT NOT NULL)")
    db.execute("""CREATE TABLE IF NOT EXISTS desk_receipts (
               workspace TEXT, client TEXT, request TEXT, digest TEXT,
               PRIMARY KEY(workspace,client,request))""")


def snapshot(db, wid):
    return unpack(db.execute("SELECT document FROM desks WHERE workspace=?", (wid,)).fetchone())


def save(db, wid, state):
    state["revision"] += 1
    db.execute("INSERT OR REPLACE INTO desks VALUES(?,?)", (wid, json.dumps(state, ensure_ascii=False)))


def check_receipt(db, wid, client, request_id, digest):
    prior = db.execute("SELECT digest FROM desk_receipts WHERE workspace=? AND client=? AND request=?",
                       (wid, client, request_id)).fetchone()
    if prior is None:
        return False
    if prior[0] != digest:
        raise HTTPException(409, "同一请求编号不能提交不同内容。")
    return True


def worker_identity():
    return [os.getpid(), psutil.Process().create_time()]


def alive(owner):
    try:
        return bool(owner) and psutil.Process(owner[0]).create_time() == owner[1]
    except psutil.NoSuchProcess:
        return False
    except psutil.AccessDenied:
        return True


@contextmanager
def transaction(root: Path, wid: str, *, board=False):
    workspaces.workspace_path(root, wid)
    if board:
        from misaka.core.platform import tasks
        from misaka.serve import research_store

        # The approval, dispatch lease, card, request receipt and budget MUST
        # commit in the same sqlite transaction, also across service restarts.
        with closing(research_store.connect(root / "workspaces.db")) as db, tasks.write_txn(db):
            empty_schema(db)
            yield db, snapshot(db, wid)
        return
    with workspaces.catalog(root) as db:
        empty_schema(db)
        db.execute("BEGIN IMMEDIATE")
        yield db, snapshot(db, wid)


def requeue_inquiries(run):
    for item in run.get("inquiries", []):
        if item["status"] == "sent":
            item["status"] = "queued"
            item.pop("requestId", None)


def settle_unknown(run):
    requeue_inquiries(run)
    if run["receipts"] and run["receipts"][-1]["status"] == "reserved":
        run["receipts"][-1]["status"] = "unknown"


def read(root, wid):
    with transaction(root, wid) as (_, state):
        if not any(r["status"] == "running" and not alive(r.get("_owner")) for r in state["runs"]):
            return state
    # Upgrade to a board transaction only when recovery is actually needed.
    with transaction(root, wid, board=True) as (db, state):
        changed = False
        for record in state["runs"]:
            if record["status"] == "running" and not alive(record.get("_owner")):
                from misaka.serve import desk_board
                settle_unknown(record)
                desk_board.stop(db, record)
                record.update(status="interrupted", phase="意外中断，等待确认", _owner=None, _attempt=None)
                changed = True
        if changed:
            save(db, wid, state)
        return state


def public(state):
    runs = []
    for run in state["runs"]:
        safe = {k: v for k, v in run.items() if not k.startswith("_")}
        safe["canClose"] = run["status"] in ("stopped", "interrupted") and releasable(run)
        runs.append(safe)
    return {**state, "runs": runs}


def material(root, wid, sid):
    workspace, (source,) = workspaces.selected(root, wid, [sid])
    source.path(workspace)
    return workspace, source


def require_shareable(state, source_ids):
    if set(source_ids).intersection(state.get("localOnly", ())):
        raise HTTPException(403, "包含只许本机阅读的材料。请移除这份材料，或改在本机阅读。")


def page_numbers(item):
    """Both plans and frozen handoffs can narrow a consecutive legacy grant."""
    if item.get("ranges"):
        return tuple(n for part in item["ranges"] for n in range(part["first"], part["last"] + 1))
    return range(item["first"], item["last"] + 1)


def permitted(root, wid, run):
    workspace, source = material(root, wid, run["sourceId"])
    if source.digest != run["sourceVersion"]:
        raise HTTPException(409, "材料已换版，请重新确定范围。")
    # Do not resolve even the text of a page outside the approved interval.
    pages = {n: source.text(workspace, n) for n in page_numbers(run)}
    return source, pages


def sample(db, state, root, wid):
    if state["sampleId"]:
        return
    workspace = workspaces.workspace_path(root, wid)
    name = "安平县赈务摘录（虚构示例）.txt"
    data = bytearray("\f".join(SAMPLE), "utf8")
    sid = token()
    path = workspace / "downloads" / sid / name
    digest = sources._reserve(workspace, path, data)
    try:
        sources._store(path, data)
        item = sources.Source(id=sid, name=name, size=len(data), kind="txt", pages=len(SAMPLE),
                              needsOcr=False, digest=digest, unindexed=list(SAMPLE))
        db.execute("INSERT INTO sources VALUES(?,?,?)", (sid, wid, item.model_dump_json()))
        state["sampleId"] = sid
    except Exception:
        sources._discard(path)
        raise


def upsert_note(state, data, source, page):
    if not data.quote.strip() or data.quote not in page:
        raise HTTPException(409, "选句和原页不一致，请重新选取。")
    if not (data.question.strip() or data.text.strip()):
        raise HTTPException(400, "请写下问题或批注。")
    if data.noteId:
        note = find(state["notes"], data.noteId)
        if note["sourceId"] != source.id or note["page"] != data.page or note["sourceVersion"] != source.digest:
            raise HTTPException(409, "不能更换原笔记的来源。")
    else:
        note = {"id": token(), "sourceId": source.id, "sourceVersion": source.digest,
                "page": data.page, "parentId": None, "runId": None, "version": 0}
        state["notes"].insert(0, note)
    if note.get("quote") != data.quote:
        for key in ("start", "end", "layer", "paragraphId"):
            note.pop(key, None)
    note.update(quote=data.quote, question=data.question, text=data.text, version=note["version"] + 1)


def freeze(state, plan, source):
    allowed = set(page_numbers(plan.model_dump()))
    choices = []
    seen = set()
    for item in plan.chosen:
        note = find(state["notes"], item.noteId, "找不到该条笔记。")
        if note["runId"]:
            parent = find(state["runs"], note["runId"])
            if (parent["status"] not in ("done", "limited") or parent["sourceId"] != source.id
                    or parent["sourceVersion"] != source.digest
                    or not allowed.issuperset(page_numbers(parent))
                    or not 1 <= note["runVersion"] <= len(parent["versions"])):
                raise HTTPException(403, "重读记录的原研究已撤权或不在本次完整授权范围内。")
        if (note["sourceId"] != source.id or note["sourceVersion"] != source.digest
                or note["page"] not in allowed):
            raise HTTPException(403, "笔记出处不在授权范围内。")
        if item.noteVersion is not None and item.noteVersion != note["version"]:
            raise HTTPException(409, "笔记已更新，请对照后重新选取。")
        if not item.value.strip() or item.value not in note[item.part]:
            raise HTTPException(409, "选中内容已变化，请重新核对。")
        if (item.noteId, item.part) in seen:
            raise HTTPException(400, "请勿重复交接。")
        seen.add((item.noteId, item.part))
        choices.append({**item.model_dump(), "noteVersion": note["version"], "page": note["page"],
                        "origin": note["runId"], "originVersion": note.get("runVersion")})
    return choices


def validate_origins(state, run):
    if not run["practice"]:
        require_shareable(state, [run["sourceId"]])
    for item in run["chosen"]:
        if not item.get("origin"):
            continue
        parent = find(state["runs"], item["origin"])
        if (parent["status"] not in ("done", "limited")
                or parent["sourceVersion"] != run["sourceVersion"]
                or not set(page_numbers(run)).issuperset(page_numbers(parent))
                or not 1 <= item["originVersion"] <= len(parent["versions"])):
            raise HTTPException(403, "重读记录的原授权已变化。")


def request_digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
