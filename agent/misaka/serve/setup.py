"""Authenticated onboarding endpoints. Credentials are accepted only in POST bodies."""

from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from misaka.core import setup_actions as actions


async def _response(operation) -> JSONResponse:
    try:
        status = await operation
    except actions.SisterExists as error:
        raise HTTPException(409, str(error)) from None
    except actions.SetupProblem as error:
        raise HTTPException(400, str(error)) from None
    except actions.VerificationFailed:
        raise HTTPException(502, "验证失败，请检查密钥、模型访问权限和网络连接。") from None
    except PermissionError:
        raise HTTPException(403, "无法访问配置。请检查当前用户对配置目录的读写权限。") from None
    except (OSError, RuntimeError, ValueError):
        raise HTTPException(409, "无法读写配置。请检查本机配置文件是否完整或被占用。") from None
    return JSONResponse(status.model_dump(mode="json"))


async def inspect(request: Request) -> JSONResponse:
    return await _response(actions.inspect_setup())


async def verify(request: Request) -> JSONResponse:
    change = actions.SetupChange.model_validate(await request.json())
    return await _response(actions.verify_setup(change))


async def apply(request: Request) -> JSONResponse:
    change = actions.SetupChange.model_validate(await request.json())
    return await _response(actions.apply_setup(change))


async def add_sister(request: Request) -> JSONResponse:
    change = actions.SetupSister.model_validate(await request.json())
    return await _response(actions.add_sister(change))


routes = [
    Route("/api/v1/setup", inspect),
    Route("/api/v1/setup/model/verify", verify, methods=["POST"]),
    Route("/api/v1/setup/apply", apply, methods=["POST"]),
    Route("/api/v1/setup/sister", add_sister, methods=["POST"]),
]
