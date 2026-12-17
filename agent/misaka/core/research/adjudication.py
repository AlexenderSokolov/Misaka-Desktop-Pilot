"""Text patches and evidence checks between a saved draft and its publication."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from misaka.core.research import drafts, fact_checks

_EDIT_GUIDE = """Use the saved draft as your base. Prefer one call with base_sha256 and edits (a list of
verbatim before/after replacements). Use read_base_line=N alone to inspect exact numbered lines
of the current edit base. A repeated passage requires its one-based line field. An empty edits list confirms the base unchanged. For edits omit base_version and final.
{mode} In the last call include resolutions,
one for each requested review issue: issue (original 1-based integer), decision
(accept/partial/reject/disagree/unresolved),
reason (what you corrected and where, or why not). Do not invent or attribute additional issues.
The system builds the review appendix from these receipts. Record new discoveries separately.
For a changed number, variable, unit, sample or attribution include changes with the exact new
passage, the exact project source path or doc ID from the source list as locator, and the reason.
Keep page/line and table details in reason. Do not put prose in locator. Preserve qualifications.
On a repair, retain_resolutions=true keeps the prior decisions for this same review. Use it
only if the repairs leave their reasons accurate. Supply updated items by number. For inline
calculations retain exact source quotations containing the operands and units.
Edit only affected paragraphs. Preserve unchanged figures, table cells, headings and citation anchors.
Unsupported assertions must be withdrawn. State what cannot be decided if evidence is missing."""

GUIDE = _EDIT_GUIDE.format(mode="For a necessary rewrite, use versioned markdown instead.")
INDEX_GUIDE = _EDIT_GUIDE.format(mode="The supplied index is NOT the draft. Inspect exact passages with "
                                "read_base_line. Only edits are accepted. Use edits=[] for replies without changes.")


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    before: str = Field(min_length=1)
    line: int | None = Field(None, ge=1, strict=True)
    after: str


class Resolution(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    issue: int = Field(ge=1, strict=True)
    decision: Literal["accept", "partial", "reject", "disagree", "unresolved"]
    reason: str = Field(min_length=1)


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    passage: str = Field(min_length=1)
    locator: str = Field(min_length=1)
    reason: str = Field(min_length=1)


class CandidateText(drafts.ReportText):
    base_sha256: str | None = Field(None, pattern="^[0-9a-f]{64}$")
    edits: list[Edit] | None = Field(None, max_length=128)
    resolutions: list[Resolution] = Field(default_factory=list)
    retain_resolutions: bool = False
    read_base_line: int | None = Field(None, ge=1, strict=True)
    changes: list[Change] = Field(default_factory=list)


class IndexedRepair(CandidateText):
    """The editor sees only an index. Never mistake a fragment for the whole report."""

    @field_validator("markdown")
    @classmethod
    def reject_fragment(cls, value):
        if value is not None:
            raise ValueError("Only edits against the saved base are allowed. Use edits=[] to submit replies alone.")
        return value


def line_index(body):
    """A bounded route to any passage through read_base_line, without a second copy of the draft."""
    lines = body.splitlines()
    if not lines:
        return "0 lines."
    stride = max(1, (len(lines) + 15) // 16)
    numbers = set(range(0, len(lines), stride))
    headings = [i for i, text in enumerate(lines) if re.match(r"^#{1,6}\s", text)]
    numbers.update(headings[:16])
    numbers.add(len(lines) - 1)
    return f"{len(lines)} lines. Selected starts only.\n" + "\n".join(
        f"{i + 1}. {lines[i][:96]}" for i in sorted(numbers) if lines[i].strip()
    )


def inherit(previous, candidate):
    """Preserve explicit receipt references on a repair, never across review targets."""
    target = previous.get("target")
    if not target or target != candidate.get("target"):
        return candidate
    same = previous["markdown"].strip() == candidate["markdown"].strip()
    result = dict(candidate)
    if same and previous.get("changes") and "changes" not in result:
        result["changes"] = previous["changes"]
    if (candidate.get("retain_resolutions") or (same and result.get("resolutions") != [])) and target.get(
        "review_submission_id"
    ):
        updated = result.get("resolutions", [])
        replaced = {item["issue"] for item in updated}
        result["resolutions"] = [
            item for item in previous.get("resolutions", []) if item["issue"] not in replaced
        ] + updated
    return result


def inspect_base(original, line):
    """Only the editor of this candidate receives the original numbered text."""
    from misaka.core.platform.prompt_guard import untrusted

    lines = original.splitlines()
    if line > len(lines):
        raise ValueError(f"read_base_line is one-based. The edit base has {len(lines)} lines.")
    items = [f"{i}. {value}" for i, value in enumerate(lines[line-1:line+9], line)]
    block = "\n".join(items)
    header = (f"base_sha256={drafts.digest(original)}. {len(lines)} lines. "
              "Line numbers are labels. Omit them from before. ")
    if len(block) > 4096:
        header += "Truncated after 4096 characters. Use a shorter unique substring. "
    return {"content": [{"type": "text", "text": header + untrusted("edit-base", block[:4096])}]}


def amend(original, request):
    if request.base_sha256 != drafts.digest(original):
        raise ValueError(
            f"The draft changed. Use base_sha256={drafts.digest(original)} and inspect with read_base_line=1."
        )
    if (
        request.markdown is not None
        or request.replace
        or request.read_version is not None
        or request.base_version not in (None, 0)
        or request.final is False
    ):
        raise ValueError(
            "Use one edits call with base_sha256, edits, resolutions and changes. Omit final, base_version, path and markdown."
        )
    spans = []
    for index, edit in enumerate(request.edits):
        if edit.line is not None:
            lines = original.splitlines(keepends=True)
            if (
                edit.line > len(lines)
                or lines[edit.line - 1].rstrip("\r\n") != edit.before
            ):
                raise ValueError(
                    f"edits[{index}].line must name the exact original line in before. "
                    f"Inspect it with read_base_line={min(edit.line, len(lines))}."
                )
            start = sum(len(s) for s in lines[: edit.line - 1])
        else:
            start = original.find(edit.before)
        if start < 0 or (
            edit.line is None and original.find(edit.before, start + 1) >= 0
        ):
            matches = [i for i, line in enumerate(original.splitlines(), 1) if edit.before in line]
            hint = f" Matching lines {matches[:8]}." if matches else " No exact passage found."
            raise ValueError(
                f"edits[{index}].before must be present and unique in the saved version.{hint} "
                f"Call with read_base_line={matches[0] if matches else 1} alone. "
                "Copy an exact line from the edit base or choose a unique shorter passage."
            )
        spans.append((start, start + len(edit.before), edit.after))
    pos = 0
    result = []
    for start, end, replacement in sorted(spans):
        if start < pos:
            raise ValueError("Overlapping edits must be combined.")
        result.extend((original[pos:start], replacement))
        pos = end
    result.append(original[pos:])
    updated = "".join(result)
    if request.edits and updated.strip() == original.strip():
        raise ValueError("These edits leave the candidate unchanged. Supply a correction or confirm with edits=[].")
    return updated


_NUMBER = re.compile(r"(?<![\w./])[-+−]?\d+(?:[.,]\d+)*[%％]?(?![a-zA-Z])", re.ASCII)
_ATTRIBUTION = re.compile(
    r"审读指出|红队(?:指出|认为|提出)|(?:reviewer|red team) (?:said|argued|found|claimed)",
    re.IGNORECASE,
)
_TABLE = re.compile(r"^\s*\|.*\|\s*$")
_UNITS = re.compile(
    r"百分点|%|％|人次|人数|家店|全职当量|人均|每店|\bFTE\b|\bpercentage points?\b",
    re.IGNORECASE,
)


def _numbers(text):
    text = re.sub(
        r"\[[0-9]+\]|^\s*#{1,6}.*$|https?://\S+", " ", text, flags=re.MULTILINE
    )
    return Counter(
        n.replace("−", "-").replace("％", "%") for n in _NUMBER.findall(text)
    )


def changed_sources(changes):
    """Accept project locators separately from explanations of what changed."""
    from misaka.core.research.bundle import locators_in

    found = []
    for item in changes:
        loc = item["locator"].strip().strip("`")
        # The shorthand "path L3" must resolve to that exact line, never just its file.
        loc = re.sub(r"(?<=\S)\s+(?=L\d+)", "#", loc)
        values = locators_in(loc)
        if len(values) == 1 and values[0] == loc and not loc.startswith(("/", "\\")):
            found.append(loc)
    return list(dict.fromkeys(found))


def change_notes(changes):
    locators = changed_sources(changes)
    if not locators:
        return ""
    return "\n## 更正所据原件\n\n" + "".join(f"- `{entry}`\n" for entry in locators)


def valid_replies(review, responses):
    """Keep only single, attributable decisions. This does not certify the editor's reasoning."""
    counts = Counter(row["issue"] for row in responses)
    expected = set(range(1, len((review or {}).get("issues", [])) + 1))
    kept = []
    for row in responses:
        n = row["issue"]
        reason = row["reason"].strip()
        if (n not in expected or counts[n] != 1 or _ATTRIBUTION.search(reason)
                or "评审原问题" in reason or fact_checks.disputed_resolution(row["decision"], reason)
                or any(fact_checks.contradictions(reason)) or not fact_checks.substantive_reason(reason)):
            continue
        kept.append(row)
    return kept, sorted(expected - {r["issue"] for r in kept})


def _result_unit(calc):
    spec = calc.get("specification", {})
    kind = calc.get("output_unit") or spec.get("op")
    return {"percentage_points": "个百分点", "growth": "%"}.get(kind, calc.get("declared_unit", ""))


_STATISTIC = {
    "mean": re.compile(r"均值|平均|均数|\b(?:mean|average[ds]?|avg)\b", re.IGNORECASE),
    "sum": re.compile(r"合计|总计|总数|总和|\b(?:sum|total)\b", re.IGNORECASE),
}
_CLAUSE_BREAK = re.compile(r"[\n，,；;。！？!?]|\.(?!\d)")


def _reported(text, calc, *, statistic=None):
    """Require the original statistic, when named, in the clause reporting the value and unit."""
    unit = _result_unit(calc)
    if not unit or len(unit) > 64 or not calc.get("result"):
        return False
    value = Decimal(str(calc["result"]["value"]))
    if calc["specification"]["op"] == "ratio" and unit in {"%", "％"}:
        value *= 100
    wanted = r"个?百分点" if unit in {"百分点", "个百分点"} else re.escape(unit.replace("％", "%"))
    pattern = rf"(?<![\d.,+\-])([+\-]?\d{{1,15}}(?:\.\d{{1,14}})?)\s*{wanted}(?![a-zA-Z])"
    text = text.replace("−", "-").replace("％", "%").replace("*", "")
    for match in re.finditer(pattern, text):
        number = Decimal(match[1])
        if number * value < 0 or (not number and value):
            continue
        if abs(value - number) > Decimal(1).scaleb(number.as_tuple().exponent) / 2:
            continue
        if statistic is None:
            return True
        before = _CLAUSE_BREAK.split(text[max(0, match.start() - 80):match.start()])[-1]
        after = _CLAUSE_BREAK.split(text[match.end():match.end() + 80], 1)[0]
        if statistic.search(before) or statistic.search(after):
            return True
    return False


def problems(original, text, review, resolutions, verification, changes=()):
    """Find unaddressed changes. A matching citation is evidence of location, not of truth."""
    result = [x for x in verification.get("issues", ()) if x.get("severity") == "error"]

    def issue(code, message):
        owner = "coordinator" if code == "unanswered_review" else "writer"
        result.append({"code": code, "message": message, "severity": "error", "scope": "answer", "owner": owner})

    expected = set(range(1, len((review or {}).get("issues", [])) + 1))
    answers = Counter(r["issue"] for r in resolutions)
    if set(answers) - expected or any(n != 1 for n in answers.values()):
        issue(
            "unknown_review",
            "Unknown or duplicated review issue. Use only this submission's numbered items.",
        )
    _, pending = valid_replies(review, resolutions)
    if pending:
        issue(
            "unanswered_review",
            "Missing or invalid resolutions for issues " + str(pending),
        )
    for entry in resolutions:
        if _ATTRIBUTION.search(entry["reason"]) or "评审原问题" in entry["reason"]:
            issue("unbound_attribution", "Use the submitted issue number. Do not invent reviewer attributions.")
        if fact_checks.disputed_resolution(entry["decision"], entry["reason"]):
            issue(
                "resolution_conflict",
                f"Review issue {entry['issue']} contradicts its recorded disposition.",
            )
        for code, message in fact_checks.contradictions(entry["reason"]):
            issue(code, f"Review issue {entry['issue']}: {message}")
    if _ATTRIBUTION.search(text) or "评审原问题" in text:
        issue(
            "unbound_attribution",
            "Move reviewer attributions into numbered resolutions.",
        )
    for correction in verification.get("corrections", ()):
        prior = correction.get("previous")
        if prior and prior in text and correction.get("text") not in text:
            issue(
                "withdrawn",
                "A superseded statement remains. Resolve the correction before publication.",
            )
    if text == original and not changes:
        return result
    for calc in verification.get("calculations", ()):
        if (calc.get("status") != "matched" or calc.get("withheld")
                or not (calc.get("table_locator") or calc.get("operand_locators"))):
            continue
        if not _reported(original, calc):
            continue
        statistic = _STATISTIC.get(calc["specification"]["op"])
        if statistic and not _reported(original, calc, statistic=statistic):
            statistic = None
        if not _reported(text, calc, statistic=statistic):
            result.append({"code": "missing_result", "severity": "error", "scope": "answer",
                           "owner": "coordinator", "finding_id": calc["finding_id"],
                           "message": f"Restore the verified result and unit from {calc['finding_id']} "
                                      "with its sample and limits, or document an evidence correction."})
    sources = {
        v
        for item in verification.get("sources", ())
        if item.get("status") == "located"
        and item.get("check") not in {"invalid_lines", "quote_mismatch"}
        for v in (item.get("locator"), item.get("path"))
        if v
    }
    justified = []
    for i, change in enumerate(changes):
        if change["passage"] not in text:
            issue("change_source", f"changes[{i}].passage is stale. Copy exact text from the new candidate.")
        elif not sources.intersection(changed_sources([change])):
            issue("change_source", f"changes[{i}].locator needs one intact source path or doc ID.")
        elif not change.get("reason"):
            issue("change_source", f"changes[{i}].reason is missing.")
        else:
            justified.append(change["passage"])
    if fact_checks.shifted_labels(original, text):
        issue(
            "variable_binding",
            "Two labeled values were interchanged. Verify variable and sample labels.",
        )
    if fact_checks.shifted_rows(original, text):
        issue(
            "table_binding",
            "Values moved between distinct table variables. Recheck the source row and column.",
        )
    if fact_checks.transferred_ranges(original, text):
        issue(
            "citation_binding",
            "A source inherited a different document's page range. Check the edition.",
        )
    old = _numbers(original)
    additions = _numbers(text) - old
    for passage in justified:
        additions -= _numbers(passage)
    if additions:
        issue(
            "numeric_change",
            "Check new numbers and cite their changed passages: "
            + ", ".join(list(additions)[:15]),
        )
    before = set(original.splitlines())
    for line in text.splitlines():
        if line in before or not line.strip():
            continue
        if (
            _TABLE.match(line)
            and any(_TABLE.match(old_line) for old_line in before)
            and line not in justified
            and not any(line in part for part in justified)
        ):
            issue(
                "table_change",
                "Check changed table rows including headings, units, variable and sample.",
            )
            break
        if _UNITS.search(line) and _numbers(line):
            old_lines = [s for s in before if _numbers(s) == _numbers(line)]
            if (
                old_lines
                and all(_UNITS.findall(s) != _UNITS.findall(line) for s in old_lines)
                and not any(line in part for part in justified)
            ):
                issue(
                    "unit_change",
                    "The unit for an existing number changed without a source.",
                )
                break
    return result


_DECISIONS = {"accept": "采纳", "partial": "部分采纳", "reject": "驳回",
              "disagree": "保留分歧", "unresolved": "未决"}


def restricted_appendix(resolutions, pending):
    """Do not reassert a withdrawn conclusion in the editor's reason or review question."""
    if not resolutions and not pending:
        return ""
    lines = ["", "## 评审意见与处置", "", "以下记录对应候选稿。理由保留在该版记录中，尚未由作者采用。", ""]
    for row in sorted(resolutions, key=lambda row: row["issue"]):
        lines.append(f"- 第 {row['issue']} 项，{_DECISIONS[row['decision']]}。")
    if pending:
        lines.append("- 尚缺有效答复的意见编号为 " + "、".join(map(str, pending)) + "。")
    return "\n".join(lines) + "\n"


def review_gaps(review, unresolved):
    """Identify what remains in dispute without promoting a reviewer's assertions."""
    if not review or not unresolved:
        return ""
    lines = ["", "## 仍需总管裁决的意见", "", "以下位置对应受审初稿，复算结果不能代替这些核查。", ""]
    for index in unresolved:
        item = review["issues"][index - 1]
        kind = item.get("kind") or "复核意见"
        if not re.fullmatch(r"[a-zA-Z_ \u4e00-\u9fff]{1,28}", kind):
            kind = "复核意见"
        kind = {"calculation_mismatch": "计算不一致", "calculation": "复算"}.get(kind, kind)
        location = re.search(r"§\d+(?:\.\d+)*|第\s*\d+\s*行", item["question"])
        focus = f"，见初稿 {location[0]}" if location else ""
        qualifier = "关键" if item.get("material") else "补充"
        lines.append(f"- 第 {index} 项（{qualifier}），{kind}{focus}。")
    return "\n".join(lines) + "\n"


def appendix(review, resolutions):
    if not review or not resolutions:
        return ""
    lines = ["", "## 评审意见与处置", ""]
    for entry in sorted(resolutions, key=lambda row: row["issue"]):
        n = entry["issue"]
        item = review["issues"][n - 1]
        question = " ".join(item["question"].splitlines())
        reason = " ".join(entry["reason"].splitlines())
        lines.append(
            f"{n}. 评审原问题《{question}》  \n   {_DECISIONS[entry['decision']]}。{reason}"
        )
    return "\n".join(lines) + "\n"


def assertions(text, review, resolutions):
    """Only a rendered, receipt-bound question may restate an error without asserting it."""
    generated = appendix(review, resolutions)
    if not generated:
        return text
    before, block, after = text.rpartition(generated)
    if not block:
        return text
    reasons = [" ".join(item["reason"].splitlines()) for item in resolutions]
    return before + "\n".join(reasons) + "\n" + after


@dataclass(frozen=True)
class Reproduction:
    """One statistic rechecked locally against the original rows, never accepted from a model."""
    candidate_sha256: str
    line: int
    printed: str
    value: float
    label: str
    unit: str
    sample: str
    sources: dict[str, str]

    def supported(self, body, checks):
        lines = body.splitlines()
        if (not self.sources or self.candidate_sha256 != drafts.digest(body)
                or not 1 <= self.line <= len(lines) or not self.sample or not self.unit):
            return False
        current = {s["path"]: s["sha256"] for s in checks["sources"]
                   if s.get("status") == "located" and (s.get("path") or "").startswith("sources/")
                   and s.get("sha256")}
        if not self.sources.items() <= current.items():
            return False
        return self.agrees() and self.printed.replace("−", "-") in _numbers(lines[self.line - 1])

    def agrees(self):
        number = self.printed.replace("−", "-")
        if not re.fullmatch(r"[+-]?\d{1,16}(?:\.\d{1,16})?", number):
            return False
        printed = Decimal(number)
        actual = Decimal(str(self.value))
        return (actual.is_finite()
                and abs(printed - actual) <= Decimal(1).scaleb(printed.as_tuple().exponent) / 2)

    def render(self):
        locators = "、".join(f"`{s}`" for s in sorted(self.sources))
        printed = self.printed.replace("−", "-")
        return (f"- {self.label}，{self.value:+.6f} {self.unit}。{self.sample}。"
                f"候选第 {self.line} 行（原列 {printed}），依据 {locators}。")


def limited(checks, errors, disputed="", *, reproduced=()):
    """Never pass through a contradicted article after the correction allowance has expired."""
    lines = [
        "# 研究报告（证据受限）",
        "",
        "未通过核验的断言已撤回。下列结果只在注明的来源和计算口径内成立，差异成因仍待核实。",
    ]
    if disputed:
        lines += ["", "## 待裁决的分歧", "", disputed]
    integrity_failure = any(x.get("scope") == "integrity" or x.get("code") == "missing_answer" for x in errors)
    preserved = [] if integrity_failure else [item.render() for item in reproduced]
    for calculation in checks.get("calculations", ()):
        if (integrity_failure or calculation.get("withheld")
                or calculation.get("status") != "matched" or not calculation.get("result")):
            continue
        value = calculation["result"]["value"]
        method = calculation["result"]["algorithm"]
        locator = calculation.get("table_locator") or "`、`".join(calculation.get("operand_locators", ()))
        if not locator:
            continue
        spec = calculation.get("specification", {})
        if calculation.get("basis") == "source_rows":
            note = f"按已保存筛选规则，入样 {calculation['result']['n']} 条"
            if spec.get("field"):
                note += f"，字段 {spec['field']}"
            if spec.get("group"):
                note += f"，按 {spec['group']} 分组，配对前后两期（组 1 减组 0）"
            if groups := calculation["result"].get("group_n"):
                note += f"，两组样本量分别为 {groups[1]} 和 {groups[0]}"
        else:
            values = spec["values"]
            if len(values) > 12:
                continue
            percent = spec.get("input_unit") == "percent" or calculation.get("output_unit") == "percentage_points"
            suffix = "%" if percent else ""
            operands = "、".join(f"{v:.12g}{suffix}" for v in values)
            note = f"引文中的操作数为 {operands}，仅核对算术关系"
        unit = _result_unit(calculation)
        if not re.fullmatch(r"[\w%％/／·\s]{1,32}", unit):
            unit = ""
        if spec.get("op") == "ratio" and unit in {"%", "％"}:
            value *= 100
        if unit and unit not in {"%", "％"}:
            unit = " " + unit
        preserved.append(
            f"- {method} 得 {value:.10g}{unit}。{note}。依据 `{locator}`，记录 `{calculation['finding_id']}`。"
        )
    if preserved:
        lines += ["", "## 仍可复算的结果", "", *preserved]
    else:
        lines += ["", "主问题尚缺可靠答复。现有记录不足以确认计算或论证，需回查原件。"]
    references = [] if integrity_failure else checks.get("located_quotes") or []
    if references:
        lines += ["", "## 可直接查到的原文", ""]
        for ref in sorted(references, key=lambda ref: not ref.get("risk"))[:12]:
            quote = " ".join(ref["quote"].split())
            lines += [f"- `{ref['locator']}`", "", f"  > {quote}", ""]
    for role, title in (("source", "交资料负责人复核"), ("calculator", "交原任务卡复算"),
                        ("writer", "交写作者修订"), ("coordinator", "交总管补答或核对版本")):
        items = []
        for issue in errors:
            default = "source" if issue.get("scope") == "upstream" else "writer"
            if issue.get("owner", default) != role:
                continue
            if role in {"source", "calculator"}:
                items.append(f"- {issue.get('task_id', '')}，{issue['finding_id']}，{issue['code']}")
            else:
                items.append("- " + issue["message"])
        if items:
            lines += ["", "## " + title, "", *dict.fromkeys(items)]
    located = sorted(
        {
            str(x.get("path") or x.get("locator"))
            for x in checks.get("sources", ())
            if x.get("status") == "located" and (x.get("path") or "").startswith("sources/")
        }
    )
    if located:
        lines += ["", "## 可回查的材料", "", *(f"- `{s}`" for s in located)]
    return "\n".join(lines) + "\n"
