"""只持久化配置与授权，连接状态只在当前进程有效。"""

import re
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from ..config import Schema, Text
from ..errors import ServiceError
from ..storage import MCPServer, new_id


class ServerConfig(Schema):
    name: Text = Field(max_length=80)
    transport: Literal["stdio", "http"]
    command: str = ""
    args: list[str] = Field(default_factory=list, max_length=100)
    cwd: str = ""
    env: dict[str, str] | None = Field(None, repr=False)
    url: str = ""
    headers: dict[str, str] | None = Field(None, repr=False)

    @model_validator(mode="after")
    def validate_target(self):
        if any(ord(c) < 32 for c in self.name):
            raise ValueError("服务名称包含控制字符")
        if self.transport == "http":
            url = urlsplit(self.url)
            if (
                url.scheme not in {"https", "http"}
                or not url.hostname
                or url.username is not None
                or url.query
                or url.fragment
                or "\\" in self.url
                or any(c.isspace() for c in self.url)
                or self.command
                or self.args
                or self.cwd
                or self.env
            ):
                raise ValueError("请填写不含凭据、查询参数的 MCP HTTP(S) 地址")
            if url.scheme == "http" and url.hostname not in {"localhost", "127.0.0.1", "::1"}:
                raise ValueError("非本机服务请使用 HTTPS")
            for key, value in (self.headers or {}).items():
                if (
                    not re.fullmatch(r"[A-Za-z0-9_-]+", key)
                    or not value.isascii()
                    or any(ord(c) < 32 for c in value)
                    or key.lower()
                    in {
                        "host",
                        "content-length",
                        "connection",
                        "transfer-encoding",
                        "accept",
                        "content-type",
                        "mcp-session-id",
                        "mcp-protocol-version",
                    }
                ):
                    raise ValueError("请求头无效或属于协议保留字段")
        else:
            if (
                self.url
                or self.headers
                or not self.command.strip()
                or any(c in self.command for c in "\r\n\0")
            ):
                raise ValueError("请单独填写程序名和参数")
            if any(not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", k) for k in self.env or {}):
                raise ValueError("环境变量名称无效")
            if any(
                re.search(
                    r"(?i)(?:^|[-_ ])(?:api[-_]?key|token|password|secret|authorization)(?:$|[=: ])|^Bearer ",
                    arg,
                )
                for arg in self.args
            ):
                raise ValueError("启动参数会公开显示，请改用环境变量传递凭据")
            if any("\0" in v for v in [self.cwd, *self.args, *(self.env or {}).values()]):
                raise ValueError("参数含非法字符")
        return self

    def target(self):
        return self.transport, self.command, self.args, self.cwd, self.url


class ImportConfig(Schema):
    mcpServers: dict[Text, dict] = Field(min_length=1, max_length=50)

    def entries(self):
        result = []
        for name, entry in self.mcpServers.items():
            params = entry.copy()
            kind = params.pop(
                "type", params.pop("transport", "http" if "url" in params else "stdio")
            )
            if kind in ("streamable-http", "streamable_http", "streamableHttp"):
                kind = "http"
            try:
                result.append(ServerConfig(name=name, transport=kind, **params))
            except (ValueError, TypeError):
                raise ServiceError(422, "服务配置无效，请检查名称、传输方式、地址和参数") from None
        return result


class Registry:
    def __init__(self, sessions):
        self.sessions = sessions

    def all(self):
        with self.sessions() as db:
            return db.scalars(select(MCPServer).order_by(MCPServer.name)).all()

    def get(self, key):
        with self.sessions() as db:
            row = db.get(MCPServer, key)
            if row is None:
                raise ServiceError(404, "未找到 MCP 服务")
            return row

    def save(self, entries, old=None):
        rows = []
        try:
            with self.sessions.begin() as db:
                for config in entries:
                    row = old or MCPServer()
                    if old:
                        previous = ServerConfig(**old.config)
                        if previous.target() == config.target():
                            if config.headers is None:
                                config.headers = previous.headers
                            if config.env is None:
                                config.env = previous.env
                        row.allowed = []
                        row.revision = new_id()
                    row.name = config.name
                    row.config = config.model_dump()
                    db.add(row)
                    rows.append(row)
            return rows
        except IntegrityError:
            raise ServiceError(409, "MCP 服务名称重复，请修改后重试") from None

    def authorize(self, row, names):
        with self.sessions.begin() as db:
            row.allowed = names
            db.add(row)

    def delete(self, row):
        with self.sessions.begin() as db:
            db.delete(row)
