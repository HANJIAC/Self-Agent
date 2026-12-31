"""每条连接由同一个异步任务打开和回收，避免跨任务退出 SDK 的取消作用域。"""

import asyncio
import os
from builtins import BaseExceptionGroup
from contextlib import AsyncExitStack
from pathlib import Path

import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamable_http_client

from .config import ServerConfig


def connection_error(error: BaseException) -> str:
    """仅公开错误类型，不转发 SDK 可能携带的认证信息、URL 或响应正文。"""
    if isinstance(error, BaseExceptionGroup):
        return connection_error(error.exceptions[0])
    if isinstance(error, FileNotFoundError):
        return "找不到启动程序或工作目录，请检查路径"
    if isinstance(error, PermissionError):
        return "无权启动该程序或访问工作目录"
    if isinstance(error, httpx.HTTPStatusError):
        return f"服务返回 HTTP {error.response.status_code}，请检查地址和认证配置"
    if isinstance(error, httpx.RequestError):
        return "网络连接失败，请检查服务地址、网络和证书"
    return "MCP 初始化或工具发现失败，请检查传输方式及服务配置"


class Connection:
    def __init__(self, config: ServerConfig, root: Path):
        self.config = config
        self.root = root
        self.ready = asyncio.Event()
        self.stop = asyncio.Event()
        self.session = None
        self.tools = {}
        self.error = "服务已关闭"
        self.task = asyncio.create_task(self.run())

    async def open_streams(self, stack):
        cfg = self.config
        if cfg.transport == "http":
            client = await stack.enter_async_context(
                httpx.AsyncClient(
                    headers=cfg.headers or {},
                    follow_redirects=False,
                    timeout=httpx.Timeout(60, connect=10),
                )
            )
            return await stack.enter_async_context(
                streamable_http_client(cfg.url, http_client=client)
            )
        params = StdioServerParameters(
            command=cfg.command, args=cfg.args, cwd=cfg.cwd or str(self.root), env=cfg.env or {}
        )
        errlog = stack.enter_context(open(os.devnull, "w"))
        return await stack.enter_async_context(stdio_client(params, errlog=errlog))

    async def run(self):
        try:
            async with AsyncExitStack() as stack:
                read, write, *_ = await self.open_streams(stack)
                session = await stack.enter_async_context(ClientSession(read, write))
                await session.initialize()
                cursor = None
                for _ in range(50):
                    page = await session.list_tools(cursor=cursor)
                    for tool in page.tools:
                        if not tool.name or tool.name in self.tools or len(self.tools) >= 1000:
                            raise ValueError("工具列表无效")
                        self.tools[tool.name] = {
                            "name": tool.name,
                            "description": tool.description or "",
                            "schema": tool.inputSchema,
                        }
                    cursor = page.nextCursor
                    if not cursor:
                        break
                else:
                    raise ValueError("工具分页过多")
                self.session = session
                self.ready.set()
                while not self.stop.is_set():
                    try:
                        await asyncio.wait_for(self.stop.wait(), 60)
                    except TimeoutError:
                        await asyncio.wait_for(session.send_ping(), 10)
        except Exception as error:
            self.error = connection_error(error)
        finally:
            self.session = None
            self.ready.set()

    async def close(self):
        self.stop.set()
        if not self.ready.is_set():
            self.task.cancel()
        await asyncio.gather(self.task, return_exceptions=True)
