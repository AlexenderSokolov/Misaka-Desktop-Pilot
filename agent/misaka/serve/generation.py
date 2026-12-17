"""Resolve user choices per recipient and check a fully assembled, provider-specific request."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException

from misaka.extensions.misaka_lcm.host.capacity import payload_tokens


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    contextWindow: int | None = Field(default=None, ge=1024, le=100_000_000)
    maxOutput: int | None = Field(default=None, ge=1, le=10_000_000)
    reasoning: Literal["auto", "off", "minimal", "low", "medium", "high", "xhigh", "max"] = "auto"


def fields(option):
    return option.model_dump(exclude_unset=True) if isinstance(option, Settings) else option or {}


def stage_for(run, actor):
    for step in run["stages"]:
        if step["by"] == actor and step["kind"] in ("cold", "review"):
            return step["kind"]
    return None


def options(prefs, role, once, roles, stage=None):
    return {**fields(prefs.generationSettings), **fields(prefs.rolesGeneration.get(role)),
            **fields(prefs.stageGeneration.get(stage)), **fields(once), **fields(roles.get(role))}


def resolve(caps, spec, *, research):
    if caps.get("supportsMaxOutputTokens") is False and spec.get("maxOutput") is not None:
        raise HTTPException(409, "ChatGPT 订阅不支持严格输出上限。请明确清空该上限，或选择支持的服务。")
    window = spec.get("contextWindow") or caps["contextWindow"]
    if window <= 0 or window > caps["contextWindow"]:
        raise HTTPException(409, "上下文窗口超过当前模型声明的上限，请切回自动或缩小窗口。")
    requested = spec.get("reasoning", "auto")
    level = caps["researchDefault"] if research and requested == "auto" else requested
    if level != "auto" and level not in caps["levels"]:
        raise HTTPException(409, "模型不支持选定的推理强度。请重新选择，或设为自动。")
    default = min(caps["maxOutput"], 2800 if research and caps["researchDefault"] == "auto" else 8192)
    out = spec.get("maxOutput") or min(default, max(1, window // 2))
    if not 0 < out <= caps["maxOutput"] or out >= window:
        raise HTTPException(409, "最大输出超过当前模型上限或占满上下文窗口，请调整。")
    return {"contextWindow": window, "reasoning": level, "maxOutput": out, "requested": requested,
            "endpoint": caps["endpoint"], "fingerprint": caps["fingerprint"]}


def plan_options(run, prefs, capabilities):
    actors = {"总管": run["model"], **run["memberModels"]}
    roles = run.get("rolesGeneration", {})
    if set(roles) - {"last_order", *run["members"]}:
        raise HTTPException(409, "请重新选择研究成员与推理设置。")
    result = {}
    for who, model in actors.items():
        key = "last_order" if who == "总管" else who
        spec = options(prefs, key, run.get("generationSettings"), roles, stage_for(run, who))
        if model not in capabilities:
            raise HTTPException(409, f"无法确定 {who} 的模型能力，请核对模型设置。")
        if prefs.allowedLocalModel and (model != prefs.allowedLocalModel or not capabilities[model].get("isLocal")):
            raise HTTPException(409, f"{who} · 仅允许指定的本机回环模型，请重新核对。")
        try:
            result[who] = resolve(capabilities[model], spec, research=True)
        except HTTPException as e:
            raise HTTPException(e.status_code, f"{who} · {e.detail}") from None
    return result


class TooLarge(ValueError):
    """No request has been sent when raised in the pre-transport callback."""


def _reasoning(payload):
    value = payload.get("reasoning_effort") or payload.get("reasoning") or payload.get("thinking")
    if isinstance(value, dict):
        value = value.get("effort") or value.get("type")
    if isinstance(value, str) and value in {"enabled", "disabled", "none", "off", "minimal", "low",
                                           "medium", "high", "xhigh", "max", "adaptive"}:
        return value
    return None


def breakdown(payload):
    """Estimate portions of the final request without storing any prompt text."""
    fixed = {k: payload.get(k) for k in ("system", "instructions", "systemInstruction")}
    messages = payload.get("messages") or payload.get("input") or payload.get("contents") or []
    if isinstance(messages, str):
        messages = [messages]
    def is_instruction(item):
        return isinstance(item, dict) and item.get("role") in {"system", "developer"}
    content = [msg for msg in messages if not is_instruction(msg)]
    fixed["messages"] = [msg for msg in messages if is_instruction(msg)]
    latest = messages[0] if isinstance(payload.get("input"), str) and messages else content[-1:]
    return {"system": payload_tokens(fixed), "tools": payload_tokens({"tools": payload.get("tools")}),
            "history": payload_tokens({"messages": content[:-1]}), "latest": payload_tokens({"messages": latest})}


def measure(payload, config):
    limit = config["maxOutput"]
    output = (payload.get("max_completion_tokens") or payload.get("max_tokens")
              or payload.get("max_output_tokens") or (payload.get("generationConfig") or {}).get("maxOutputTokens"))
    cost = payload_tokens(payload)
    if (output and output > limit) or cost + limit > config["contextWindow"]:
        raise TooLarge("本机估算输入与保留输出超过窗口或输出上限，未发送。请调整取材、输出上限或窗口。")
    return {"contextWindow": config["contextWindow"], "estimatedInput": cost, "breakdown": breakdown(payload),
            "maxOutput": limit, "wireOutput": output, "wireReasoning": _reasoning(payload),
            "requested": config.get("requested", "auto"), "reasoning": config["reasoning"]}


def usage_info(usage):
    if usage is None or getattr(usage, "totalTokens", None) is None:
        return {}
    input_tokens = getattr(usage, "input", None)
    output_tokens = getattr(usage, "output", None)
    cache_read = getattr(usage, "cacheRead", None)
    cache_write = getattr(usage, "cacheWrite", None)
    reasoning = getattr(usage, "reasoning", None)
    sent_input = (input_tokens + cache_read + cache_write
                  if all(type(value) is int for value in (input_tokens, cache_read, cache_write)) else None)
    cost = getattr(usage, "cost", None)
    cost_total = getattr(cost, "total", None)
    return {
        "reportedInput": input_tokens,
        "reportedOutput": output_tokens,
        "reportedReasoning": reasoning,
        "reportedCacheRead": cache_read,
        "reportedCacheWrite": cache_write,
        "reportedTotal": getattr(usage, "totalTokens", None),
        "sentInput": sent_input,
        "cacheMiss": (input_tokens + cache_write
                      if all(type(value) is int for value in (input_tokens, cache_write)) else None),
        "outputIncludesReasoning": True,
        "estimatedCostUsd": cost_total if type(cost_total) in (int, float) and cost_total > 0 else None,
    }


def summary_target(prefs, caps, main, fingerprint=None):
    """Summaries may have narrower limits and their own explicitly approved recipient."""
    ref = prefs.stageModels.get("summary") or main
    target = caps.get(ref)
    if not target or (ref != main and not fingerprint) or fingerprint not in (None, target["fingerprint"]):
        raise HTTPException(409, "摘要接收者或模型能力已变化，请重新核对。")
    if prefs.localOnly or (prefs.allowedLocalModel and
                           (ref != prefs.allowedLocalModel or not target.get("isLocal"))):
        raise HTTPException(409, "摘要模型超出项目授权，请指定获准的本机模型。")
    return ref, resolve(target, fields(prefs.stageGeneration.get("summary")), research=False)
