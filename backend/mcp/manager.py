"""MCP 连接、工具白名单与单次调用确认。所有可变状态归 FastAPI 事件循环所有。"""

import asyncio
import json
from collections import defaultdict, deque
from datetime import datetime
from functools import partial
from hashlib import sha256

from ..errors import ServiceError
from ..storage import new_id
from .client import Connection
from .config import Registry, ServerConfig


def tool_alias(server_id, name):
    return "mcp_" + sha256((server_id + ":" + name).encode()).hexdigest()[:16]


class Manager:
    def __init__(self, sessions, root):
        self.registry = Registry(sessions)
        self.root = root
        self.connections = {}
        self.logs = defaultdict(lambda: deque(maxlen=40))
        self.pending = {}
        self.lock = asyncio.Lock()

    def log(self, key, event):
        self.logs[key].appendleft(
            {"time": datetime.now().isoformat(timespec="seconds"), "event": event}
        )

    def view(self, row):
        cfg = ServerConfig(**row.config)
        conn = self.connections.get(row.id)
        connected = bool(conn and conn.session)
        return dict(
            id=row.id,
            revision=row.revision,
            **cfg.model_dump(exclude={"env", "headers"}),
            env_keys=list(cfg.env or {}),
            header_keys=list(cfg.headers or {}),
            connected=connected,
            allowed=row.allowed,
            tools=[{**tool, "alias": tool_alias(row.id, name)} for name, tool in conn.tools.items()]
            if connected
            else [],
            logs=list(self.logs[row.id]),
        )

    async def connect(self, row, test=False):
        key = row.id
        if key in self.connections:
            if self.connections[key].session:
                raise ServiceError(409, "服务已连接")
            await self.disconnect(key)
        conn = Connection(ServerConfig(**row.config), self.root)
        try:
            await asyncio.wait_for(conn.ready.wait(), 20)
            if conn.session is None:
                raise ServiceError(502, conn.error)
            names = list(conn.tools)
            if not test:
                self.registry.authorize(row, [n for n in row.allowed if n in names])
                self.connections[key] = conn
                conn.task.add_done_callback(lambda _: self.lost(key, conn))
            self.log(key, ("测试通过" if test else "已连接") + f" · {len(names)} 个工具")
            return {"count": len(names)}
        except TimeoutError:
            self.log(key, "连接超时")
            raise ServiceError(504, "服务初始化超过 20 秒") from None
        except ServiceError as error:
            self.log(key, error.detail)
            raise
        finally:
            if key not in self.connections:
                await conn.close()

    def lost(self, key, conn):
        if self.connections.get(key) is conn:
            self.connections.pop(key)
            self.log(key, "连接已中断，请手动重连")
            self.reject_pending(key)

    def reject_pending(self, key, allowed=()):
        for item, decision in tuple(self.pending.values()):
            if item["server_id"] == key and item["tool"] not in allowed and not decision.done():
                decision.set_result(False)

    async def disconnect(self, key):
        conn = self.connections.pop(key, None)
        if conn:
            self.reject_pending(key)
            await conn.close()
            self.log(key, "已断开")

    async def close(self):
        await asyncio.gather(*(self.disconnect(key) for key in list(self.connections)))

    def authorize(self, row, names):
        conn = self.connections.get(row.id)
        if not conn or not conn.session or set(names) - conn.tools.keys():
            raise ServiceError(409, "请连接服务并核对可用工具")
        self.registry.authorize(row, list(dict.fromkeys(names)))
        self.reject_pending(row.id, row.allowed)
        self.log(row.id, f"已授权 {len(row.allowed)} 个工具")

    def resolve(self, conversation, ids):
        # LangGraph 在工作线程里运行。只传递本轮工具快照，调用时回到连接所属循环。
        loop = asyncio.get_running_loop()
        bindings = {}
        for key in dict.fromkeys(ids):
            row = self.registry.get(key)
            conn = self.connections.get(key)
            if not conn or not conn.session or not row.allowed:
                raise ServiceError(409, f"{row.name} 未连接或未授权工具，请检查 MCP 服务")
            for name in row.allowed:
                tool = conn.tools[name]
                alias = tool_alias(key, name)
                spec = {
                    "type": "function",
                    "function": {
                        "name": alias,
                        "description": f"{row.name} / {name} — {tool['description']}",
                        "parameters": tool["schema"],
                    },
                }
                bindings[alias] = (spec, partial(self.invoke, loop, conversation, row, conn, name))
        if len(bindings) > 100:
            raise ServiceError(422, "当前会话启用的 MCP 工具超过 100 个，请减少授权")
        return bindings

    def invoke(self, loop, conversation, row, conn, name, args):
        future = asyncio.run_coroutine_threadsafe(
            self.call(conversation, row, conn, name, args), loop
        )
        try:
            return future.result(timeout=165)
        except TimeoutError:
            future.cancel()
            raise ServiceError(504, "MCP 调用超时，未自动重试") from None

    def decide(self, key, conversation, approved):
        pending = self.pending.get(key)
        if not pending or pending[0]["conversation_id"] != conversation or pending[1].done():
            raise ServiceError(409, "确认请求已过期或不属于该会话")
        pending[1].set_result(approved)

    async def call(self, conversation, row, conn, name, args):
        def check():
            if (
                self.connections.get(row.id) is not conn
                or not conn.session
                or name not in self.registry.get(row.id).allowed
            ):
                raise ServiceError(409, "MCP 服务或工具授权已改变")

        check()
        key = new_id()
        decision = asyncio.get_running_loop().create_future()
        self.pending[key] = (
            {
                "id": key,
                "conversation_id": conversation,
                "server_id": row.id,
                "server": row.name,
                "tool": name,
                "arguments": args,
            },
            decision,
        )
        try:
            approved = await asyncio.wait_for(decision, 120)
        except TimeoutError:
            approved = False
        finally:
            self.pending.pop(key, None)
        if not approved:
            self.log(row.id, f"未批准 · {name}")
            raise ServiceError(403, "未获用户批准，不得重试该操作")
        check()
        try:
            result = await asyncio.wait_for(conn.session.call_tool(name, args), 30)
        except Exception:
            self.log(row.id, f"请求失败 · {name}")
            raise ServiceError(502, "MCP 请求失败或超时，执行结果未知，请勿自动重试") from None
        if result.isError:
            self.log(row.id, f"工具报错 · {name}")
            raise ServiceError(502, "MCP 服务报告工具执行失败")
        self.log(row.id, f"调用完成 · {name}")
        text = "\n".join(c.text for c in result.content if c.type == "text")
        if not text and result.structuredContent is not None:
            text = json.dumps(result.structuredContent, ensure_ascii=False)
        if len(text) > 32000:
            text = text[:32000] + "（结果已截断）"
        return text or "工具执行完成，未返回文本"
