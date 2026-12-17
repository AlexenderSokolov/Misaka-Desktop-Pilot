"""Atomic desk revisions, durable request receipts and scoped local material lookup."""
from __future__ import annotations

import hashlib
import json
import os
import secrets
from contextlib import closing, contextmanager
from itertools import pairwise
from pathlib import Path

import psutil
from starlette.exceptions import HTTPException

from misaka.core.research import desk_scope
from misaka.core.research.desk import SAMPLE
from misaka.core.research.desk_evidence import layer_digest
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
                record["_lostOwner"] = bool(record.get("_owner") and record.get("_lease"))
                settle_unknown(record)
                desk_board.stop(db, record)
                record.update(status="interrupted", phase="意外中断，等待确认", _owner=None, _attempt=None)
                changed = True
        if changed:
            save(db, wid, state)
        return state


def can_reopen(run, entry):
    """Only a dead writer *between* steps can leave a safe continuation."""
    if (not entry or run["status"] != "interrupted" or not run.get("_lostOwner")
            or not run.get("nativeRunId") or run.get("_approvedEntry") != entry
            or run.get("practice") or run.get("_owner") or run.get("_attempt") or run.get("_lease")
            or not run.get("planVersion") or run.get("_approvedVersion") != run["planVersion"]
            or not run.get("limit")):
        return False
    completed = len(run["_sealed"])
    return (0 < len(run["stages"]) - completed <= run["limit"] - run["used"]
            and run["used"] == completed
            and sum(r["status"] == "completed" for r in run["receipts"]) == completed
            and all(r["status"] in ("completed", "unsent") and not r.get("invalid")
                    for r in run["receipts"]))


def public(state, entry=None):
    runs = []
    for run in state["runs"]:
        safe = {k: v for k, v in run.items() if not k.startswith("_")}
        if "materials" in run:
            safe["materials"] = [{k: v for k, v in g.items() if k != "layers"} for g in run["materials"]]
        safe["canClose"] = run["status"] in ("stopped", "interrupted") and releasable(run)
        safe["canResumeOnOpen"] = can_reopen(run, entry)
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


def freeze_materials(root, wid, state, plan):
    first = {"sourceId": plan.sourceId, "ranges": [s.model_dump() for s in plan.ranges]
             if plan.ranges else [{"first": plan.first, "last": plan.last}]}
    grants = [m.model_dump() for m in plan.materials] if plan.materials else [first]
    if (grants[0]["sourceId"] != plan.sourceId or grants[0]["ranges"][0]["first"] != plan.first
            or grants[0]["ranges"][-1]["last"] != plan.last or plan.ranges and grants[0] != first):
        raise HTTPException(400, "材料 1 与计划首项不一致，请检查授权页段。")
    ids = [g["sourceId"] for g in grants]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "请把同一份材料的页段合并。")
    if not plan.practice:
        require_shareable(state, ids)
    workspace, selected = workspaces.selected(root, wid, ids)
    total = 0
    for number, (grant, source) in enumerate(zip(grants, selected, strict=True), 1):
        spans = grant["ranges"]
        if (source.id != grant["sourceId"] or any(not 1 <= s["first"] <= s["last"] <= source.pages for s in spans)
                or any(a["last"] >= b["first"] for a, b in pairwise(spans))):
            raise HTTPException(400, f"请检查材料 {number} 的页段，按先后顺序选择不重叠的文件页。")
        total += sum(s["last"] - s["first"] + 1 for s in spans)
        if total > 500:
            raise HTTPException(400, "本次研究获准页数合计不能超过 500 页。")
        source.path(workspace)
        allowed = page_numbers(grant)
        grant.update(number=number, first=spans[0]["first"], last=spans[-1]["last"], name=source.name,
                     sourceVersion=source.digest,
                     printedPages={str(n): source.labels[n] for n in allowed if n in source.labels},
                     layers={str(n): layer_digest(source.text(workspace, n)) for n in allowed})
        grant["layerVersion"] = request_digest(grant["layers"])
    return grants


def permitted(root, wid, run):
    grants = desk_scope.materials(run)
    workspace, selected = workspaces.selected(root, wid, [g["sourceId"] for g in grants])
    pages = {}
    for number, (grant, source) in enumerate(zip(grants, selected, strict=True), 1):
        source.path(workspace)
        if (grant.get("number", 1) != number or source.id != grant["sourceId"]
                or source.digest != grant["sourceVersion"]):
            raise HTTPException(409, "材料已换版，请重新确定范围。")
        for n in page_numbers(grant):
            text = source.text(workspace, n)
            if "layers" in grant and layer_digest(text) != grant["layers"].get(str(n)):
                raise HTTPException(409, "材料文字层已变，请重新选择并批准材料。")
            pages[desk_scope.key(run, number, n)] = text
    return selected[0], pages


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
    note.update(quote=data.quote, question=data.question, text=data.text, version=note["version"] + 1,
                layer=layer_digest(page))


def _coverage(grants):
    return {(g["sourceId"], g["sourceVersion"], n): g.get("layers", {}).get(str(n))
            for g in grants for n in page_numbers(g)}


def _includes(coverage, parent, version):
    if parent["status"] not in ("done", "limited") or not 1 <= version <= len(parent["versions"]):
        return False
    # A paragraph carried back to reading can depend on any of the prior
    # authorized pages, including a document other than the anchor's.
    return all(k in coverage and (not digest or coverage[k] == digest)
               for k, digest in _coverage(desk_scope.materials(parent)).items())


def freeze(state, plan, grants):
    allowed = _coverage(grants)
    numbers = {g["sourceId"]: g["number"] for g in grants}
    choices = []
    seen = set()
    for item in plan.chosen:
        note = find(state["notes"], item.noteId, "找不到该条笔记。")
        if note["runId"]:
            parent = find(state["runs"], note["runId"])
            if not _includes(allowed, parent, note["runVersion"]):
                raise HTTPException(403, "重读记录的原研究已撤权或不在本次完整授权范围内。")
        location = note["sourceId"], note["sourceVersion"], note["page"]
        if location not in allowed:
            raise HTTPException(403, "笔记出处不在授权范围内。")
        if note.get("layer") and note["layer"] != allowed[location]:
            raise HTTPException(409, "笔记与当前材料文字层不一致，请重新核对原句。")
        if item.noteVersion is not None and item.noteVersion != note["version"]:
            raise HTTPException(409, "笔记已更新，请对照后重新选取。")
        if not item.value.strip() or item.value not in note[item.part]:
            raise HTTPException(409, "选中内容已变化，请重新核对。")
        if (item.noteId, item.part) in seen:
            raise HTTPException(400, "请勿重复交接。")
        seen.add((item.noteId, item.part))
        choice = {**item.model_dump(), "noteVersion": note["version"], "page": note["page"],
                  "sourceId": note["sourceId"], "sourceNumber": numbers[note["sourceId"]],
                  "origin": note["runId"], "originVersion": note.get("runVersion")}
        if note["runId"]:
            choice["originNumbers"] = [numbers[m["sourceId"]] for m in desk_scope.materials(parent)]
        choices.append(choice)
    return choices


def validate_origins(state, run):
    grants = desk_scope.materials(run)
    if not run["practice"]:
        require_shareable(state, [g["sourceId"] for g in grants])
    allowed = _coverage(grants)
    for item in run["chosen"]:
        if not item.get("origin"):
            continue
        parent = find(state["runs"], item["origin"])
        if not _includes(allowed, parent, item["originVersion"]):
            raise HTTPException(403, "重读记录的原授权已变化。")


def request_digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
