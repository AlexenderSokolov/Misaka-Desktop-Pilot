"""Run with --check in CI. The resulting fixture is portable between repositories."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from misaka.serve.contracts import (
    API_MAJOR,
    Change,
    Hello,
    Interaction,
    Receipt,
    Snapshot,
    WireModel,
)


class GuiContract(WireModel):
    hello: Hello
    snapshot: Snapshot
    receipt: Receipt
    interaction: Interaction
    change: Change


def documents() -> dict[str, dict]:
    """One frozen exchange per public type, free of local IDs, paths and keys."""
    sample = GuiContract(
        hello=Hello(
            apiMajors=[API_MAJOR],
            agentVersion="0.19.31",
            serverInstanceId="service_1",
            capabilities=[
                "events",
                "workspaces",
                "reading",
                "sessions",
                "setup",
                "research",
            ],
        ),
        snapshot=Snapshot(
            id="session_1",
            workspaceId="workspace_1",
            ownerInstanceId="owner_1",
            revision=2,
            title="县志中的水灾",
            state="working",
            allowedActions=["abort"],
            messages=[
                {
                    "role": "user",
                    "text": "两份县志的记载有何不同？",
                    "sourceIds": ["source_1"],
                }
            ],
        ),
        receipt=Receipt(requestId="request_1", status="accepted"),
        interaction=Interaction(
            id="interaction_1",
            sessionId="session_1",
            workspaceId="workspace_1",
            ownerInstanceId="owner_1",
            revision=2,
            kind="question",
            expiresAt="2026-12-12T12:00:00Z",
            questions=[
                {
                    "header": "研究范围",
                    "question": "想先核对哪一项？",
                    "options": [{"label": "日期", "description": "比对记载的日月。"}],
                    "multiSelect": False,
                }
            ],
        ),
        change=Change(
            serverInstanceId="service_1",
            workspaceId="workspace_1",
            sequence=7,
            kind="interaction",
            objectId="session_1",
        ),
    )
    return {
        "schema.json": {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            **GuiContract.model_json_schema(),
        },
        "examples.json": sample.model_dump(mode="json"),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    output = ROOT / "contracts" / "gui" / f"v{API_MAJOR}"
    for name, data in documents().items():
        filename = output / name
        content = json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
        if args.check:
            if not filename.exists() or filename.read_text(encoding="utf-8") != content:
                raise SystemExit(f"Stale GUI contract. Run {Path(__file__).name}")
        else:
            output.mkdir(parents=True, exist_ok=True)
            filename.write_text(content, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
