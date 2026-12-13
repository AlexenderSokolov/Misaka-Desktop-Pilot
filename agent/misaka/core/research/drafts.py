"""Versioned pieces of one research text, kept out of the artifact catalog until complete.

A piece is an immutable proposal in the run's existing journal. It has its own key so a retry
cannot replace a saved row. Only its owner can append, under the same Board transaction as
the version check. The ordinary report action or card submission remains the delivery receipt.
"""
from __future__ import annotations

import hashlib
import sqlite3
from dataclasses import dataclass

from pydantic import BaseModel, ConfigDict, Field

from misaka.core import graph
from misaka.core.platform.prompt_guard import untrusted

TOOL = "misaka_research_report"
GUIDE = (
    "For long documents and measurement tables use misaka_research_report in small sections or batches "
    "of complete rows. Call it with {} for the saved version and tail, or read_version=N for that piece. "
    "Send markdown, base_version (0 initially, then the returned version) and final=false. Include the "
    "exact line breaks between pieces. Check the saved text before resuming. Only the last call sets "
    "final=true. Use replace=true with the current version to start over if the draft contains unwanted text."
)


class ReportText(BaseModel):
    # Keep indentation, leading spaces and blank lines at section boundaries.
    model_config = ConfigDict(extra="forbid")
    markdown: str | None = Field(None, description="Complete Markdown, or the exact next section including line breaks.")
    base_version: int | None = Field(None, ge=0, strict=True, description="Last saved version. Start at 0.")
    final: bool | None = Field(None, strict=True, description="For versioned writes, true only on the last piece.")
    replace: bool = Field(False, strict=True, description="Replace the current draft from this version.")
    read_version: int | None = Field(None, ge=1, strict=True, description="Read a saved piece by number.")


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class Draft:
    con: sqlite3.Connection
    run_id: str
    node_id: str
    key: str

    @property
    def prefix(self):
        return f"sections:{self.key}:"

    def entries(self):
        return graph.entries(self.con, self.run_id, scope=self.node_id, key_prefix=self.prefix, op="research_section")

    def text(self, entries):
        pieces = []
        for index, entry in enumerate(entries):
            part = entry.payload
            if (entry.key != self.prefix + str(index + 1) or part["base_version"] != index
                    or part["sha256"] != digest(part["markdown"])):
                raise ValueError(f"Saved research version {index + 1} is inconsistent.")
            sealed = index > 0 and entries[index - 1].payload["final"]
            if sealed and not (part["replace"] and part["final"] and not part["cut"]
                               and part.get("revises") == digest("".join(pieces))):
                raise ValueError(f"Saved research version {index + 1} is inconsistent.")
            if part["replace"]:
                pieces.clear()
            pieces.append(part["markdown"])
        return "".join(pieces)

    def hint(self):
        entries = self.entries()
        if not entries:
            return ""
        return "\n" + self.receipt(entries, show_tail=True)["content"][0]["text"]

    def receipt(self, entries, *, show_tail=False, read_version=None):
        version = len(entries)
        final = bool(entries and entries[-1].payload["final"])
        text = f"Saved version {version} ({'complete' if final else 'draft'})."
        if read_version is not None:
            if read_version > version:
                raise ValueError(f"Only version {version} has been reached.")
            self.text(entries)
            text += "\n" + untrusted("saved-section", entries[read_version - 1].payload["markdown"])
        elif show_tail and entries:
            text += "\n" + untrusted("saved-tail", self.text(entries)[-600:])
        if not final:
            text += f" Continue with {TOOL} at base_version={version}."
        return {"content": [{"type": "text", "text": text}], "details": {"version": version, "final": final}}

    def apply(self, request, *, proposer, cut=False):
        """Inspect, append or seal. Call inside the owner's write transaction."""
        entries = self.entries()
        version = len(entries)
        if request.markdown is None:
            if request.base_version is not None or request.final is not None or request.replace:
                raise ValueError("Include markdown with the last piece, or call with {} to inspect the draft.")
            return self.receipt(entries, show_tail=True, read_version=request.read_version), None
        if request.read_version is not None or not request.markdown.strip():
            raise ValueError("Send a nonempty Markdown section in its own call.")
        base, final = request.base_version, request.final
        if base is None and final is None and not request.replace:
            base, final = 0, True  # Existing single-call report contract.
        if base is None or final is None:
            raise ValueError(f"Supply both base_version={version} and final for a section.")
        part = {"base_version": base, "markdown": request.markdown, "sha256": digest(request.markdown),
                "replace": request.replace, "final": final, "cut": cut}
        if base == version - 1 and entries and entries[-1].payload == part:
            # The acknowledgement may have been lost. Never append or deliver it twice.
            return self.receipt(entries), self.text(entries) if final else None
        if base != version or (entries and entries[-1].payload["final"]):
            raise ValueError(f"Saved version {version} does not accept this write. Inspect it with {TOOL}({{}}).")
        self.text(entries)
        saved = graph.propose(self.con, self.run_id, "research_section", part,
                              scope=self.node_id, key=self.prefix + str(version + 1), proposer=proposer)
        entries = (*entries, saved)
        return self.receipt(entries), self.text(entries) if final else None

    def adopt_edit(self, text, *, base, proposer):
        """Preserve a checked file revision without unsealing or rewriting any earlier pieces."""
        entries = self.entries()
        if not entries or not entries[-1].payload["final"] or not text.strip():
            raise ValueError("Only a completed draft can accept an edited file.")
        version = len(entries)
        saved_text = self.text(entries)
        previous = entries[-1].payload
        if base == version - 1 and previous.get("revises") and saved_text == text:
            return self.receipt(entries)
        if base != version:
            raise ValueError(f"Check the current version {version} before confirming an edit.")
        if text == saved_text:
            return self.receipt(entries)
        part = {"base_version": version, "markdown": text, "sha256": digest(text),
                "replace": True, "final": True, "cut": False, "revises": digest(saved_text)}
        entry = graph.propose(self.con, self.run_id, "research_section", part,
                              scope=self.node_id, key=self.prefix + str(version + 1), proposer=proposer)
        return self.receipt((*entries, entry))

    def save_cut(self, text, *, proposer):
        """Keep only visible, text-only output. Never tack unsolicited prose onto a tool-written draft."""
        entries = self.entries()
        if entries and (not entries[-1].payload["cut"] or entries[-1].payload["markdown"] == text):
            return False
        self.apply(ReportText(markdown=text, base_version=len(entries), final=False), proposer=proposer, cut=True)
        return True
