"""A single writer per approved attempt. Persist a reservation before a provider call."""
from __future__ import annotations

import asyncio

from starlette.exceptions import HTTPException

from misaka.core.research import desk as engine
from misaka.core.research import desk_tools
from misaka.serve import desk_board, desk_model
from misaka.serve import desk_store as store


def budget(limit):
    from misaka.core.research.scope import effective_call_cap

    try:
        return effective_call_cap(limit)
    except ValueError:
        raise HTTPException(409, "请先核对项目调用上限。") from None


async def validate_plan(run):
    if not run["practice"]:
        if budget(run["limit"]) < run["limit"]:
            raise HTTPException(409, "本次计划超过项目上限，请缩小调用额度。")
        await desk_model.confirm(run["model"], run["members"], run["memberModels"])


def current(state, rid, attempt):
    run = store.find(state["runs"], rid)
    if run["status"] != "running" or run["_attempt"] != attempt:
        raise asyncio.CancelledError
    store.validate_origins(state, run)
    return run


def check(root, wid, rid, attempt):
    with store.transaction(root, wid) as (db, state):
        run = current(state, rid, attempt)
        if run.get("nativeRunId"):
            desk_board.verify(db, run)
        if not run["practice"] and run["used"] > budget(run["limit"]):
            raise HTTPException(409, "项目调用上限已变化。")
        store.permitted(root, wid, run)


def start_step(root, wid, rid, attempt):
    with store.transaction(root, wid, board=True) as (db, state):
        run = current(state, rid, attempt)
        source, pages = store.permitted(root, wid, run)
        stage = run["stages"][len(run["_sealed"])]
        prompt, used = desk_tools.handoff(run, stage, pages, run["_sealed"])
        if not used and stage["kind"] != "select":
            raise HTTPException(409, "授权页缺少可读文字，已暂停。")
        if not run["practice"]:
            left = budget(run["limit"]) - run["used"]
            if left < len(run["stages"]) - len(run["_sealed"]):
                raise HTTPException(409, "剩余额度不足以完成已批准步骤。不会自动追加请求。")
            run["used"] += 1
        model = run["memberModels"].get(stage["by"], run["model"])
        receipt = {"id": store.token(), "by": stage["by"], "kind": stage["kind"],
                   "firstPages": [] if stage["kind"] == "cold" else used[:4],
                   "model": model, "pages": used, "sourceVersion": source.digest, "status": "reserved"}
        receipt.update(requestId=receipt["id"], role=stage["kind"], inputChars=len(prompt),
                       stageIndex=len(run["_sealed"]))
        if stage["kind"] == "select" or desk_tools.LOOKUP in prompt:
            receipt["directoryPages"] = list(pages)
        if run.get("nativeRunId"):
            desk_board.reserve(db, root, wid, run, receipt, stage)
        if stage["kind"] not in ("select", "cold"):
            for item in run.get("inquiries", []):
                if item["by"] == stage["by"] and item["status"] == "queued":
                    item.update(status="sent", requestId=receipt["id"])
        run["receipts"].append(receipt)
        run["phase"] = stage["label"]
        store.save(db, wid, state)
        return stage, {n: pages[n] for n in used}, prompt, model


def finish_step(root, wid, rid, attempt, stage, answer):
    with store.transaction(root, wid, board=True) as (db, state):
        run = current(state, rid, attempt)
        source, pages = store.permitted(root, wid, run)
        run["receipts"][-1]["status"] = "completed"
        if isinstance(answer, tuple):
            answer, tokens, truncated, *route = answer
            if route and route[0]:
                run["receipts"][-1]["responseModel"] = route[0]
            run["receipts"][-1]["tokens"] = tokens
            if truncated:
                run["receipts"][-1]["truncated"] = True
                run["partial"] = True
        receipt = run["receipts"][-1]
        if run.get("nativeRunId"):
            desk_board.settle(db, run, receipt)
        if stage["kind"] == "select" or (stage["kind"] == "evidence" and answer.strip().startswith(desk_tools.LOOKUP)):
            initial = stage["kind"] == "select"
            if not initial:
                store.requeue_inquiries(run)
            selected = desk_tools.parse_selection(answer.strip().removeprefix(desk_tools.LOOKUP).strip(), pages)
            if not selected or (not initial and (stage.get("readPages") or "directoryPages" not in receipt)):
                receipt["invalid"] = True
                run.update(status="interrupted", phase="选页未通过", error="选页无效或超出批准范围，未追加取材。")
                desk_board.stop(db, run)
                run.update(_owner=None, _attempt=None)
                store.save(db, wid, state)
                return True
            if not initial:
                run["stages"].insert(len(run["_sealed"]) + 1, {**stage, "readPages": selected, "label": "定向补证"})
            run["_sealed"].append({"kind": "select", "by": stage["by"], "pages": selected})
            receipt["selectedPages"] = selected
            store.save(db, wid, state)
            return False
        finished = stage["kind"] == "final"
        if finished:
            run["memberQuestions"] = desk_tools.unresolved(run)
            body, decisions = engine.split_decisions(run, answer)
            result = engine.finalize(run, pages, source.name, body,
                                     complete=not run.get("partial"), decisions=decisions)
            if not result["versions"]:
                receipt["invalid"] = True
                store.requeue_inquiries(run)
                run.update(status="interrupted", phase="未收到可编辑的稿件", error="请核对额度，重试交稿或另存已完成的工作。")
                desk_board.stop(db, run)
                run.update(_owner=None, _attempt=None)
                store.save(db, wid, state)
                return True
            for version in result["versions"]:
                version.update(pending=result["pending"], sources=result["sources"])
            run.update(**result)
            if run.get("nativeRunId"):
                desk_board.finish(db, run)
            run.update(_owner=None, _attempt=None)
            run["findings"] = [item for item in run["_sealed"] if item["kind"] != "select"]
            run["_sealed"] = []
        else:
            text, challenge = desk_tools.challenge(answer, receipt["pages"], stage["by"])
            record = {"kind": stage["kind"], "by": stage["by"], "text": text}
            if challenge:
                record["challenge"] = challenge
            run["_sealed"].append(record)
        for item in run.get("inquiries", []):
            if item["status"] == "sent" and item.get("requestId") == receipt["id"]:
                item.update(status="answered", answer=(body if finished else text).strip()[:4000])
        store.save(db, wid, state)
        return finished


def interrupt(root, wid, rid, attempt, error, failure=None):
    with store.transaction(root, wid, board=True) as (db, state):
        run = store.find(state["runs"], rid)
        if run.get("_attempt") != attempt:
            return
        if isinstance(failure, desk_model.Unsent) and run.get("nativeRunId"):
            desk_board.release_unsent(db, run)
            error = "本机请求准备失败，已释放本次预留。请检查模型设置和网络组件。"
        elif isinstance(failure, desk_model.Incomplete):
            last = run["receipts"][-1]
            last.update(status="completed", tokens=failure.tokens, invalid=True)
            if run.get("nativeRunId"):
                desk_board.settle(db, run, last)
            error = str(failure)
        store.settle_unknown(run)
        desk_board.stop(db, run)
        run.update(status="interrupted", phase="已中断，保存至上次完成的步骤",
                   error=error, _attempt=None, _owner=None)
        store.save(db, wid, state)


async def execute(root, wid, rid, attempt):
    try:
        while True:
            state = await asyncio.to_thread(store.read, root, wid)
            run = current(state, rid, attempt)
            await validate_plan(run)
            stage, pages, prompt, model = await asyncio.to_thread(start_step, root, wid, rid, attempt)
            if run["practice"]:
                answer = engine.practice_result(stage, pages)
            else:
                answer = await desk_model.ask(model, prompt, lambda: check(root, wid, rid, attempt))
            if await asyncio.to_thread(finish_step, root, wid, rid, attempt, stage, answer):
                return
    except asyncio.CancelledError:
        interrupt(root, wid, rid, attempt, "已停止，未自动重试。")
        raise
    except Exception as error:  # noqa: BLE001 - persist interruption for all provider adapters
        reason = error.detail if isinstance(error, HTTPException) else "模型未能完整交稿，请检查模型与本次用量。"
        await asyncio.to_thread(interrupt, root, wid, rid, attempt, reason, error)
