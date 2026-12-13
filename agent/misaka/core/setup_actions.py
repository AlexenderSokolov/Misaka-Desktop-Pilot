"""Non-interactive setup actions shared by the CLI wizard and the local service.

Inspect and apply are offline. Only verify_setup sends a probe, using an
ephemeral key override and a read-only credential store.
"""

from __future__ import annotations

import asyncio
import json
import os
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

from misaka.ai.auth.types import ApiKeyCredential, Credential
from misaka.ai.providers import step5_air
from misaka.ai.types import Context, SimpleStreamOptions, UserMessage
from misaka.cli import auth_overview
from misaka.config import current_config, home, profiles
from misaka.core.auth_storage import AuthStorage, ReadOnlyAuthStorage
from misaka.core.model_resolver import findExactModelReferenceMatch
from misaka.core.model_runtime import ModelRuntime
from misaka.core.network import roster
from misaka.core.resolve_config_value import isCommandConfigValue
from misaka.core.settings_manager import SettingsManager

_FEATURED = (
    "deepseek", "openai", "anthropic", "google", "moonshotai-cn", "zai",
    "minimax-cn", "xai", "mistral", "openrouter", step5_air.PROVIDER,
)


class SetupProvider(BaseModel):
    id: str
    name: str
    models: list[str]
    hasCredential: bool
    baseUrl: str | None = None
    credentialEnv: str | None = None
    envAvailable: bool | None = None


class SetupStatus(BaseModel):
    configured: bool
    hasCredential: bool
    provider: str
    model: str
    coordinatorModel: str
    sisters: list[str]
    sisterModels: dict[str, str]
    providers: list[SetupProvider]


class SetupChange(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True, hide_input_in_errors=True)

    provider: str = Field(min_length=1, max_length=128)
    model: str = Field(min_length=1, max_length=512)
    apiKey: SecretStr | None = Field(default=None, repr=False, exclude=True, max_length=4096)

    @field_validator("apiKey")
    @classmethod
    def literal_key(cls, key: SecretStr | None) -> SecretStr | None:
        if not key or not (value := key.get_secret_value().strip()):
            return None
        # AuthStorage also understands CLI shell commands and environment
        # templates. A web form must never introduce either into the home.
        if (isCommandConfigValue(value) or "$" in value
                or any(not "!" <= char <= "~" for char in value)):
            raise ValueError("Expected a literal API key")
        return SecretStr(value)


class SetupSister(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True, hide_input_in_errors=True)

    id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$")
    specialty: str = Field(default="", max_length=256, pattern=r"^[^\x00-\x1f\x7f]*$")


class SetupVerification(BaseModel):
    verified: Literal[True] = True


class SetupProblem(ValueError):
    """A fixed, safe message for the settings UI."""


class SisterExists(SetupProblem):
    pass


class VerificationFailed(Exception):
    pass


def model_choices(models: list, current: str | None) -> list:
    """Fold dated aliases except where a user explicitly selected one."""
    known = {(model.provider, model.id) for model in models}

    def dated_alias(model) -> bool:
        head, _, tail = model.id.rpartition("-")
        return len(tail) == 8 and tail.isdigit() and (model.provider, head) in known

    selected = findExactModelReferenceMatch(current, models) if current else None
    kept = [model for model in models if model is selected or not dated_alias(model)]
    return kept or list(models)


async def _runtime() -> tuple[ModelRuntime, ReadOnlyAuthStorage]:
    auth = await auth_overview.create_auth_runtime(read_only=True, refresh=True)
    # The availability snapshot can absorb a corrupt store as a provider
    # error. Detect it before an edit can replace an unreadable credential.
    if not isinstance(auth.credentials, ReadOnlyAuthStorage):
        raise TypeError("Expected read-only credential storage")
    auth.credentials.load()
    return auth.runtime, auth.credentials


async def inspect_setup() -> SetupStatus:
    runtime, _ = await _runtime()
    cfg = current_config()
    provider, model = cfg["provider"], cfg["default_model"]
    default = f"{provider}/{model}"
    sisters = roster.roster_names()
    selected = runtime.getModel(provider, model)
    status = runtime.getProviderAuthStatus(provider)
    available = runtime.hasConfiguredAuth(provider) and selected is not None
    providers = []
    for pid in dict.fromkeys((*_FEATURED, provider)):
        entry = runtime.getProvider(pid)
        models = runtime.getModels(pid)
        if entry is None or not models or auth_overview.missing_sdk_extras(runtime, pid):
            continue
        choices = model_choices(models, model if pid == provider else None)
        extra = {}
        if pid == step5_air.PROVIDER:
            choices = [m for m in choices if m.id == step5_air.MODEL and m.baseUrl.rstrip("/") == step5_air.URL]
            if not choices:
                continue
            extra = dict(baseUrl=step5_air.URL, credentialEnv=step5_air.ENV,
                         envAvailable=bool(os.getenv(step5_air.ENV, "").strip()))
        providers.append(SetupProvider(
            id=pid, name=entry.name or pid, models=[item.id for item in choices],
            hasCredential=runtime.hasConfiguredAuth(pid), **extra,
        ))
    return SetupStatus(
        configured=available and not auth_overview.missing_sdk_extras(runtime, provider),
        hasCredential=bool(status.configured or status.source),
        provider=provider, model=model,
        coordinatorModel=profiles.pinned_model(home.path("roles_root") / "last_order") or default,
        sisters=sisters,
        sisterModels={sid: profiles.pinned_model(home.path("profiles_root") / sid) or default
                      for sid in sisters},
        providers=providers,
    )


async def _validate(change: SetupChange) -> tuple[ModelRuntime, ReadOnlyAuthStorage]:
    runtime, credentials = await _runtime()
    provider = runtime.getProvider(change.provider)
    if provider is None or runtime.getModel(change.provider, change.model) is None:
        raise SetupProblem("请从本机模型列表中选择服务和模型。")
    if change.provider == step5_air.PROVIDER:
        if change.apiKey is not None or not os.getenv(step5_air.ENV, "").strip():
            raise SetupProblem("请在本机设置 STEP_5_API 并重新启动应用。")
        try:
            step5_air.check_endpoint(runtime.getModel(change.provider, change.model))
        except ValueError:
            raise SetupProblem("Step-5 模型或网关已改变，请核对本机配置。") from None
    if auth_overview.missing_sdk_extras(runtime, change.provider):
        raise SetupProblem("当前版本缺少此模型需要的组件，请选择其他服务。")
    if change.apiKey is None and not runtime.hasConfiguredAuth(change.provider):
        raise SetupProblem("请先填写所选服务的 API 密钥。")
    if change.apiKey is not None and provider.auth.apiKey is None:
        raise SetupProblem("此服务不支持通过 API 密钥连接。")
    return runtime, credentials


async def probe_model(runtime: ModelRuntime, provider: str, model_id: str, key: str | None = None):
    """Send only the wizard's one short test message, without retries."""
    model = runtime.getModel(provider, model_id)
    if model is None:
        raise ValueError("Unknown model")
    async with asyncio.timeout(20):
        return await runtime.completeSimple(
            model,
            Context(messages=[UserMessage(content="Reply with the single word OK.", timestamp=0)]),
            SimpleStreamOptions(apiKey=key, maxTokens=512 if provider == step5_air.PROVIDER else 16,
                                reasoning="low" if provider == step5_air.PROVIDER else None,
                                maxRetries=0, timeoutMs=15_000),
        )


async def verify_setup(change: SetupChange) -> SetupVerification:
    runtime, credentials = await _validate(change)
    key = change.apiKey.get_secret_value() if change.apiKey else None
    if not key:
        # A read-only store deliberately does not run key commands. Sending
        # that literal to the endpoint would disclose its contents.
        saved = credentials.load().get(change.provider, {})
        if saved.get("type") == "api_key" and isCommandConfigValue(saved.get("key", "")):
            raise SetupProblem("此凭据由外部命令管理。请填写临时密钥进行验证。")
    try:
        reply = await probe_model(runtime, change.provider, change.model, key)
    except Exception:  # noqa: BLE001 - providers can repeat keys in errors of any type
        raise VerificationFailed from None
    if reply.stopReason not in ("stop", "length"):
        raise VerificationFailed
    if change.provider == step5_air.PROVIDER:
        if getattr(reply, "responseModel", None) not in (None, "", step5_air.MODEL):
            raise VerificationFailed
        if not any(block.type == "text" and block.text.strip() for block in reply.content):
            raise VerificationFailed
    return SetupVerification()


def credential_with_key(current: Credential | None, key: str) -> ApiKeyCredential:
    """Keep provider-specific regional or environment options when rotating a key."""
    if isinstance(current, ApiKeyCredential):
        return current.model_copy(update={"key": key})
    return ApiKeyCredential(key=key)


def save_model_choice(
    provider: str, model: str, *, profile: str | None = None, manager: SettingsManager | None = None
) -> None:
    """The wizard may target a role. Desktop callers can only set the global choice."""
    if profile:
        profiles.persist_role_default_model(profile, f"{provider}/{model}", strict=True)
    else:
        if manager is None:
            manager = SettingsManager.create(str(home.home()), None, {"projectTrusted": False})
        manager.setDefaultModelAndProvider(provider, model)


async def _set_default(manager: SettingsManager, change: SetupChange) -> None:
    save_model_choice(change.provider, change.model, manager=manager)
    await manager.flush()
    if errors := manager.drainErrors():
        raise errors[0].error


def _restore_default(manager: SettingsManager, previous: dict, change: SetupChange) -> None:
    """Undo a failed two-file edit without replacing another writer's changes."""
    def restore(content: str | None) -> str | None:
        data = json.loads(content.removeprefix("\ufeff")) if content else {}
        if (data.get("defaultProvider"), data.get("defaultModel")) != (change.provider, change.model):
            return None
        for field in ("defaultProvider", "defaultModel"):
            if field in previous:
                data[field] = previous[field]
            else:
                data.pop(field, None)
        return json.dumps(data, indent=2, ensure_ascii=False)

    manager.storage.withLock("global", restore)


async def apply_setup(change: SetupChange) -> SetupStatus:
    """Set only the global model and, when supplied, one provider's key."""
    await _validate(change)
    manager = SettingsManager.forRole(None, str(home.home()))
    if errors := manager.drainErrors():
        raise errors[0].error
    if change.apiKey is None:
        await _set_default(manager, change)
    else:
        previous = manager.getGlobalSettings()
        saved = False

        async def update(current):
            nonlocal saved
            # AuthStorage holds its lock and commits only after this returns.
            # Failed settings writes therefore leave the old key untouched.
            await _set_default(manager, change)
            saved = True
            return credential_with_key(current, change.apiKey.get_secret_value())

        try:
            await AuthStorage.create().modify(change.provider, update)
        except BaseException:
            if saved:
                _restore_default(manager, previous, change)
            raise
    return await inspect_setup()


async def add_sister(change: SetupSister) -> SetupStatus:
    """Create one complete profile following the global model, on explicit request."""
    root = roster.profile_root()
    if roster.elevation_notice(root):
        raise SetupProblem("请用普通用户身份重新启动应用，再添加协作者。")
    existing = roster.roster_names(root)
    sid = change.id
    if not sid:
        number = 10032
        while str(number) in existing:
            number += 1
        sid = str(number)
    if sid in existing:
        raise SisterExists("这个协作者编号已存在，请刷新后重试。")
    if roster._creation_problem(sid, root):
        raise SetupProblem("协作者编号无效或已被占用。")
    ok, _ = roster.create_sister(sid, root=root, specialty=change.specialty or None)
    if not ok:
        raise PermissionError
    return await inspect_setup()
