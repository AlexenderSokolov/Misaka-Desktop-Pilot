"""Bounded, versioned research navigation. Only line fingerprints are cached."""

from __future__ import annotations

import hashlib
import json
import threading
from collections import Counter, OrderedDict

from misaka.core.platform.prompt_guard import untrusted

_OVERVIEW = 8192
_DETAIL = 32768
_indexes = OrderedDict()
_lock = threading.Lock()


def _digest(text):
    return hashlib.blake2s(text.encode("utf-8"), digest_size=12).hexdigest()


def _changes(version, previous, text):
    rows = text.splitlines(keepends=True)
    hashes = [_digest(row) for row in rows]
    with _lock:
        prior = _indexes.get(previous)
        if len(rows) <= 40000:
            _indexes[version] = tuple(hashes)
            _indexes.move_to_end(version)
            while len(_indexes) > 12:
                _indexes.popitem(last=False)
    if not previous:
        return text, "Snapshot"
    if prior is None:
        return text, "Prior index unavailable. Fresh snapshot"
    remaining = Counter(prior)
    changes = []
    for row, fingerprint in zip(rows, hashes, strict=True):
        if remaining[fingerprint]:
            remaining[fingerprint] -= 1
        else:
            changes.append(row)
    return (
        "".join(changes),
        f"Changed or added lines {len(changes)}, removed or replaced {sum(remaining.values())}",
    )


def page(scope, text, params):
    version = _digest(
        json.dumps(
            [scope, params.node, params.card, params.query, params.detail, text],
            ensure_ascii=False,
        )
    )
    size = _DETAIL if params.detail or params.cursor else _OVERVIEW
    total = len(text.splitlines())
    if version == params.version and not params.cursor:
        return {
            "content": [{"type": "text", "text": f"Workspace unchanged at {version}."}],
            "details": {"version": version, "unchanged": True, "total_lines": total},
        }
    body, status = _changes(version, params.version, text)
    signature = _digest(version + status + (params.version or ""))
    start = 0
    if params.cursor:
        token, _, offset = params.cursor.partition(":")
        if (
            token != signature
            or not offset.isdecimal()
            or not 0 < int(offset) < len(body)
        ):
            raise ValueError(
                "Workspace or filter changed. Clear cursor and version and request a fresh snapshot."
            )
        start = int(offset)
    chunk = (
        body[start : start + size]
        .encode("utf-8")[: size - 480]
        .decode("utf-8", "ignore")
    )
    if start + len(chunk) < len(body) and "\n" in chunk:
        chunk = chunk[: chunk.rfind("\n") + 1]
    end = start + len(chunk)
    cursor = f"{signature}:{end}" if end < len(body) else None
    head = f"{status}. Workspace version {version}. Use version only to poll for changes.\n"
    tail = (
        f"\nPage limit reached. Continue with cursor={cursor}, retaining the filters and original version "
        "argument. Use doc_find or find / grep for a specific item."
        if cursor
        else ""
    )
    details = {
        "truncated": bool(cursor),
        "total_lines": total,
        "version": version,
        "next_cursor": cursor,
        "remaining_chars": len(body) - end,
    }
    return {
        "content": [
            {
                "type": "text",
                "text": head + untrusted("research-workspace", chunk) + tail,
            }
        ],
        "details": details,
    }


def filtered(tree, con, run, params):
    """Keep ancestry for selected nodes. Never resolve a path supplied by the caller."""
    from misaka.core.research import runs

    if not (params.node or params.card or params.query or params.detail):
        return tree
    allowed = set()
    if params.node or params.card:
        tasks = [
            row
            for row in runs.tasks(con, run["id"])
            if (not params.node or row["branch_id"] == params.node)
            and (not params.card or row["id"] == params.card)
        ]
        for task in tasks:
            allowed.update(("task:" + task["id"], "session:card:" + task["id"]))
        if params.node and not params.card:
            allowed.update(("branch:" + params.node, "session:node:" + params.node))
        if params.card and tasks:
            allowed.update(
                "artifact:" + a["id"]
                for a in runs.artifacts(con, run["id"], task_id=params.card)
            )
    query = (params.query or "").casefold()

    def pick(row, parent=False):
        key = row.get("node_id", "")
        selected = parent or key in allowed or not (params.node or params.card)
        matches = not query or any(
            query in str(row.get(k, "")).casefold()
            for k in ("title", "node_id", "path", "source")
        )
        children = [
            found for child in row.get("nodes", ()) if (found := pick(child, selected))
        ]
        if not children and not (selected and matches):
            return None
        return {**row, "nodes": children}

    return pick(tree) or {"title": "No matching workspace entries"}


def expanded(tree):
    """Detailed traversal includes entries which the ordinary overview folds by directory."""

    def walk(row, indent):
        yield indent + " ".join(
            str(row[k])
            for k in ("node_id", "title", "summary", "path", "source")
            if row.get(k)
        )
        for child in row.get("nodes", ()):
            yield from walk(child, indent + "  ")

    return "\n".join(walk(tree, ""))


def visible_session(path):
    """Only consult the active projection. An unreadable or compacted session needs the full material."""
    if not path:
        return ()
    from misaka.core.session_manager import SessionManager

    try:
        return SessionManager.open(path).buildSessionProjection().messages
    except (ValueError, TypeError, OSError, KeyError):
        return ()


def materials(label, rows, messages):
    """Reuse an exact record still visible inside a previous trusted handoff envelope."""
    from misaka.utils.values import read_field

    visible = []
    for message in messages:
        if (
            read_field(message, "role") != "custom"
            or read_field(message, "customType") != "research-phase"
        ):
            continue
        content = read_field(message, "content")
        if isinstance(content, str):
            visible.append(content)
        elif isinstance(content, list):
            visible.extend(
                read_field(part, "text")
                for part in content
                if isinstance(read_field(part, "text"), str)
            )
    data = []
    for row in rows:
        encoded = json.dumps(row, ensure_ascii=False, separators=(",", ":"))
        # Fence every row, even one substituted for a previously visible copy. Matching a digest
        # alone cannot show that the original data remains in the active context.
        block = untrusted(label, encoded)
        if len(block) > 480 and any(block in message for message in visible):
            data.append(
                untrusted(
                    label,
                    json.dumps(
                        {
                            "task_id": row.get("task_id"),
                            "id": row.get("id"),
                            "unchanged": _digest(encoded),
                            "lookup": "Previous visible record. Use misaka_research_view(view='findings',card=task_id).",
                        }
                    ),
                )
            )
        else:
            data.append(block)
    return "\n".join(data) if data else untrusted(label, "[]")
