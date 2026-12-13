"""The card's report tool owns only its named text file. Submission still belongs to the Board."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import time
from contextlib import closing
from pathlib import Path

from pydantic import Field

from misaka.config import CFG
from misaka.core import graph
from misaka.core.extensions.types import ToolDefinition
from misaka.core.network import worker
from misaka.core.network.card_contract import local_deliverable, local_output
from misaka.core.platform import cards, tasks
from misaka.core.research import drafts, runs
from misaka.utils import atomic


class CardText(drafts.ReportText):
    adopt_file_sha256: str | None = Field(
        None, pattern="^[0-9a-f]{64}$",
        description="Confirm a reviewed edit of the sealed file. Supply the current base_version and digest only.",
    )


def _draft(con, row, context):
    # A research stop/retry can open a new generation of the *same unfinished* contract.
    # A return for changes after submission or an unrelated reopen starts a fresh document.
    generation = int(row["generation"])
    while generation > 1:
        resume = tasks.latest_payload(con, row["id"], "research_resumed", generation=generation)
        if not resume or json.loads(resume).get("from_generation") != generation - 1:
            break
        if tasks.latest_payload(con, row["id"], "submitted", generation=generation - 1):
            break
        generation -= 1
    # Reconciliation copies the file's growing log into the Board body on each claim.
    body = (row["body"] or "").strip()
    contract, marker, _log = body.rpartition(f"\n{cards.LOG_HEADING}\n")
    prefix = f"card:{row['id']}:{generation}:"
    key = prefix + drafts.digest(contract.rstrip() if marker else body)
    if marker:
        # Earlier section records included the log in the contract hash. Only a
        # complete earlier log boundary proves it belongs to this exact contract.
        history = graph.entries(con, context["run_id"], scope=context["node_id"],
                                key_prefix="sections:" + prefix, op="research_section")
        saved = {entry.key.removeprefix("sections:").rsplit(":", 1)[0] for entry in history}
        if saved and saved != {key}:
            candidates = {key, prefix + drafts.digest(body)}
            start = len(contract) + len(marker)
            end = body.find("\n- ", start)
            hashed, pos = hashlib.sha256(), 0
            while end >= 0:
                hashed.update(body[pos:end].encode())
                candidates.add(prefix + hashed.hexdigest())
                pos = end
                end = body.find("\n- ", end + 1)
            matched = saved & candidates
            if len(matched) > 1:
                raise ValueError("Multiple saved drafts match this card. Review the versions before continuing.")
            if matched:
                key, = matched
    return drafts.Draft(con, context["run_id"], context["node_id"], key)


def _owned(con, task_id, generation, lock):
    row = tasks.get(con, task_id)
    if (not row or not lock or row["claim_lock"] != lock or row["generation"] != generation
            or row["status"] != "running" or (row["claim_expires"] or 0) < int(time.time())):
        raise ValueError("The current card attempt no longer owns the draft.")
    context = runs.task_context(con, task_id)
    if not context or context["kind"] != "research" or worker.load_card_file_scope(con, row) is not None:
        raise ValueError("Only an ordinary research card can save sections here.")
    run = runs.get(con, context["run_id"])
    if run["status"] != "active" or run["stop_requested"]:
        raise ValueError("The research run has stopped.")
    return row, context


def _target(row, context):
    directory = Path(context["workspace"], runs.node_dir(context["node_id"]), "cards", row["id"])
    if directory != Path(row["output_dir"]) or directory.resolve() != directory:
        raise ValueError("The card output directory has changed.")
    name = local_deliverable(worker.contract_deliverable(row))
    return local_output(context["workspace"], directory, name, ())


def check_submission(con, row, context):
    if context["kind"] != "research":
        return None
    draft = _draft(con, row, context)
    entries = draft.entries()
    if not entries:
        return
    if not entries[-1].payload["final"]:
        raise worker.IncompleteSubmission(f"Finish saved version {len(entries)} with {drafts.TOOL} before completing.")
    target = _target(row, context)
    current = target.read_bytes()
    if current != draft.text(entries).encode():
        if row["status"] != "running":
            raise worker.IncompleteSubmission("The completed file changed. Reopen this card for review.")
        raise worker.IncompleteSubmission(
            "The card file changed since its last saved version. Read and check the file. "
            f"If this edit is intended, call {drafts.TOOL} with base_version={len(entries)} and "
            f"adopt_file_sha256={hashlib.sha256(current).hexdigest()}, then complete the card again.")
    return {target.relative_to(Path(row["workspace"]).resolve()).as_posix(): hashlib.sha256(current).hexdigest()}


def checkpoint_cut(con, row, context, session, message):
    """An unconfirmed draft can be inspected or replaced. A cut tool call is never a section."""
    from misaka.core.research.window import (
        LENGTH_CONTINUATION_LIMIT,
        _prompt_filled_window,
        truncated_text,
    )

    if context["kind"] != "research" or drafts.TOOL not in getattr(session, "getActiveToolNames", tuple)():
        return None
    text = truncated_text(message)
    if not text or _prompt_filled_window(session, message):
        return None
    with tasks.write_txn(con):
        row, context = _owned(con, row["id"], row["generation"], row["claim_lock"])
        if _target(row, context).exists():
            return None
        draft = _draft(con, row, context)
        saved = draft.save_cut(text, proposer={"attempt": row["current_run_id"]})
        if not saved:
            return None
        cuts = sum(entry.payload["cut"] and entry.proposer.get("attempt") == row["current_run_id"]
                   for entry in draft.entries())
        if cuts >= LENGTH_CONTINUATION_LIMIT:
            return None
        return ("A text-only reply was cut off. Check this provisional draft. " + drafts.GUIDE
                + " After the file is complete, call misaka_card_complete." + draft.hint())


def tool(task_id):
    generation, lock = worker.claim_env(task_id)
    board = os.environ.get("MISAKA_SISTER_OWNER_DB") or os.environ.get("MISAKA_USAGE_DB") or CFG["db"]

    if not lock:
        return None
    with closing(tasks.connect(os.path.expanduser(board))) as con:
        context = runs.task_context(con, task_id)
        if not context or context["kind"] != "research":
            return None
        row = tasks.get(con, task_id)
        if row is None or not worker.contract_deliverable(row):
            return None
        prior = _draft(con, row, context).entries()
        resume = f" Saved version {len(prior)} is available. Inspect it with {{}} before continuing." if prior else ""

    def save(call_id, request):
        with closing(tasks.connect(os.path.expanduser(board))) as con, tasks.write_txn(con):
            row, context = _owned(con, task_id, generation, lock)
            target = _target(row, context)
            draft = _draft(con, row, context)
            proposer = {"attempt": row["current_run_id"], "tool_call_id": call_id}
            if request.adopt_file_sha256 is not None:
                if (request.base_version is None or request.markdown is not None or request.final is not None
                        or request.read_version is not None or request.replace):
                    raise ValueError("Confirm a file edit with only base_version and adopt_file_sha256.")
                data = target.read_bytes()
                if hashlib.sha256(data).hexdigest() != request.adopt_file_sha256:
                    raise ValueError("The file changed again. Check the edited file before adopting it.")
                return draft.adopt_edit(data.decode("utf-8"), base=request.base_version, proposer=proposer)
            result, text = draft.apply(request, proposer=proposer)
            if text is not None:
                if target.exists():
                    if target.read_bytes() != text.encode():
                        raise ValueError("The card deliverable already exists with different content. Check it first.")
                else:
                    relative = target.relative_to(row["workspace"]).as_posix()
                    if not tasks.add_event(con, task_id, "artifact_written", {"path": relative},
                                           generation=generation, claim_lock=lock):
                        raise ValueError("The card lease expired before writing its deliverable.")
                    atomic.write_text(target, text)
                result["content"][0]["text"] += f" Wrote {target.name}. Call misaka_card_complete when ready."
            return result

    async def execute(call_id, raw, _signal, _on_update, _ctx):
        return await asyncio.to_thread(save, call_id, CardText.model_validate(raw))

    description = "Save sections of this card's named deliverable. Only the final piece writes the file."
    return ToolDefinition(name=drafts.TOOL, label="Save card sections", description=description,
                          parameters=CardText, execute=execute, promptSnippet=description,
                          promptGuidelines=[drafts.GUIDE, "Use misaka_card_complete once after the file is complete."
                                            + resume])
