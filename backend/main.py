"""FastAPI 应用工厂。供本机单用户使用，不对外网开放。"""

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .api import conversations, files, knowledge, mcp, reminders, skills, system, workflows
from .config import DATA_DIR
from .errors import ServiceError
from .runtime import runtime

FRONTENDS = {"http://localhost:5173", "http://127.0.0.1:5173"}


def create_app(data_dir: Path = DATA_DIR) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        with runtime(data_dir.resolve()) as services:
            app.state.services = services
            try:
                yield
            finally:
                await services.mcp.close()

    app = FastAPI(title="Self-Agent", version="1.0.0", lifespan=lifespan)

    @app.middleware("http")
    async def check_origin(request: Request, call_next):
        # 普通跨站表单也可发起 POST，不能只依赖浏览器的 CORS 响应限制。
        origin = request.headers.get("origin")
        if origin and origin not in FRONTENDS and origin != str(request.base_url).rstrip("/"):
            return JSONResponse({"detail": "来源未获允许"}, status_code=403)
        return await call_next(request)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=sorted(FRONTENDS),
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type"],
    )
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"]
    )

    @app.exception_handler(ServiceError)
    async def service_error(request: Request, exc: ServiceError):
        return JSONResponse({"detail": exc.detail}, status_code=exc.status)

    @app.exception_handler(OSError)
    async def storage_error(request: Request, exc: OSError):
        return JSONResponse(
            {"detail": "本地读写失败，请检查磁盘空间、文件权限和占用情况"}, status_code=500
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        # 不回显 input，避免请求中的密码、密钥或原文出现在报错里。
        errors = [{"loc": e["loc"], "msg": e["msg"], "type": e["type"]} for e in exc.errors()]
        return JSONResponse({"detail": errors}, status_code=422)

    for module in (system, conversations, files, knowledge, reminders, skills, mcp, workflows):
        app.include_router(module.router, prefix="/api/v1")
    return app


app = create_app()
