"""MCP 服务管理。新增、导入和修改配置都不会启动程序。"""

from fastapi import APIRouter
from pydantic import Field

from ..config import Schema, Text
from ..errors import ServiceError
from ..mcp.config import ImportConfig, ServerConfig
from .dependencies import AppServices

router = APIRouter(prefix="/mcp", tags=["MCP 服务"])


class Start(Schema):
    revision: Text
    confirmed: bool = Field(strict=True)


class Grants(Schema):
    allowed: list[str]


class Decision(Schema):
    conversation_id: Text
    approved: bool = Field(strict=True)


@router.get("/servers")
async def servers(svc: AppServices):
    return [svc.mcp.view(row) for row in svc.mcp.registry.all()]


@router.post("/servers", status_code=201)
async def create(body: ServerConfig, svc: AppServices):
    async with svc.mcp.lock:
        return svc.mcp.view(svc.mcp.registry.save([body])[0])


@router.post("/import", status_code=201)
async def import_servers(body: ImportConfig, svc: AppServices):
    async with svc.mcp.lock:
        return [svc.mcp.view(row) for row in svc.mcp.registry.save(body.entries())]


@router.patch("/servers/{key}")
async def edit(key: str, body: ServerConfig, svc: AppServices):
    async with svc.mcp.lock:
        row = svc.mcp.registry.get(key)
        if key in svc.mcp.connections:
            raise ServiceError(409, "请先断开连接再编辑")
        return svc.mcp.view(svc.mcp.registry.save([body], row)[0])


@router.delete("/servers/{key}", status_code=204)
async def delete(key: str, svc: AppServices):
    async with svc.mcp.lock:
        row = svc.mcp.registry.get(key)
        await svc.mcp.disconnect(key)
        svc.mcp.registry.delete(row)
        svc.mcp.logs.pop(key, None)


async def start(key, body, svc, test):
    async with svc.mcp.lock:
        row = svc.mcp.registry.get(key)
        if not body.confirmed or body.revision != row.revision:
            raise ServiceError(409, "请先核对并确认最新服务配置")
        return await svc.mcp.connect(row, test)


@router.post("/servers/{key}/connect")
async def connect(key: str, body: Start, svc: AppServices):
    return await start(key, body, svc, False)


@router.post("/servers/{key}/test")
async def test(key: str, body: Start, svc: AppServices):
    return await start(key, body, svc, True)


@router.post("/servers/{key}/disconnect", status_code=204)
async def disconnect(key: str, svc: AppServices):
    async with svc.mcp.lock:
        svc.mcp.registry.get(key)
        await svc.mcp.disconnect(key)


@router.get("/servers/{key}/tools")
async def tools(key: str, svc: AppServices):
    return svc.mcp.view(svc.mcp.registry.get(key))["tools"]


@router.patch("/servers/{key}/tools")
async def authorize(key: str, body: Grants, svc: AppServices):
    async with svc.mcp.lock:
        row = svc.mcp.registry.get(key)
        svc.mcp.authorize(row, body.allowed)
        return svc.mcp.view(row)


@router.get("/pending/{conversation_id}")
async def pending(conversation_id: str, svc: AppServices):
    return [
        item
        for item, future in svc.mcp.pending.values()
        if item["conversation_id"] == conversation_id and not future.done()
    ]


@router.post("/decisions/{key}", status_code=204)
async def decide(key: str, body: Decision, svc: AppServices):
    svc.mcp.decide(key, body.conversation_id, body.approved)
