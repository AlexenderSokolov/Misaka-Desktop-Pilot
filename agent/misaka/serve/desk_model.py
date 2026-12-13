"""One explicit, non-tool model turn. Never inherit a chat or auto-retry a charge."""
from __future__ import annotations

import asyncio
import time

from starlette.exceptions import HTTPException

from misaka.core.setup_actions import inspect_setup


class Unsent(RuntimeError):
    """The adapter failed before it submitted a request or invoked a transport."""


class Incomplete(RuntimeError):
    """There is a provider response, but no admissible manuscript."""

    def __init__(self, tokens, message):
        super().__init__(message)
        self.tokens = tokens


async def confirm(model, members, expected):
    setup = await inspect_setup()
    current = {s: setup.sisterModels.get(s) for s in members if s in setup.sisters}
    if (not setup.configured or not model or setup.coordinatorModel != model or current != expected
            or len(current) != len(members) or not all(current.values())):
        raise HTTPException(409, "模型或协作者已变化，请核对接收者后另建计划。")
    return current


async def ask(model_ref, prompt, check):
    from misaka.ai.types import Context, SimpleStreamOptions, UserMessage
    from misaka.ai.utils.diagnostics import guardProviderAttempts
    from misaka.cli.auth_overview import create_auth_runtime
    from misaka.config import profiles
    from misaka.utils.js import AbortController

    rt = (await create_auth_runtime(read_only=False, refresh=False)).runtime
    resolved = profiles.resolve_model_reference(model_ref, rt, fallback_provider=model_ref.partition("/")[0])
    model = rt.getModel(*resolved.split("/", 1))
    if model is None or resolved != model_ref:
        raise HTTPException(409, "无法核对计划中指定的模型。")
    control = AbortController()
    dispatched = False
    attempted = False

    def before_attempt():
        nonlocal attempted
        if attempted:
            raise RuntimeError("No additional transport attempt is authorized.")
        check()
        attempted = True

    def before_send(payload, _model):
        nonlocal dispatched
        if dispatched:
            raise RuntimeError("Only one send is approved for this step.")
        check()
        dispatched = True
        return payload

    context = Context(messages=[UserMessage(content=prompt, timestamp=int(time.time() * 1000))])
    # Step-5 charges reasoning against the same ceiling as the visible answer.
    # Use the bounded local profile, keeping one approved send per task.
    step5 = model_ref == "step5-air/step-5"
    options = SimpleStreamOptions(maxTokens=model.maxTokens if step5 else 2800,
                                  reasoning="low" if step5 else None,
                                  temperature=None if step5 else 0.1, signal=control.signal,
                                  onPayload=before_send, maxRetries=0)
    check()
    with guardProviderAttempts(before_attempt):
        stream = rt.streamSimple(model, context, options)
        try:
            async with asyncio.timeout(180):
                result = await asyncio.shield(stream.result())
        finally:
            control.abort()
            await stream.settled()
    if result.stopReason not in ("stop", "length"):
        # Only the adapter with the mandatory pre-transport callbacks has
        # evidence of a local rejection. Other failures stay conservative.
        if step5 and not (dispatched or attempted):
            raise Unsent()
        raise RuntimeError("No complete reply")
    response_model = getattr(result, "responseModel", None)
    if step5 and response_model not in (None, "", "step-5"):
        raise Incomplete(result.usage.totalTokens or None, "网关回报的模型与此计划不符，未采用返回内容。")
    text = "".join(block.text for block in result.content if block.type == "text").strip()
    if not text:
        raise Incomplete(result.usage.totalTokens or None, "模型没有返回正文。请检查输出上限和模型配置。")
    return text, result.usage.totalTokens or None, result.stopReason == "length", response_model
