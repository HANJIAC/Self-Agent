"""本地配置。路径相对配置文件所在目录，启动目录不影响数据位置。"""

import os
from pathlib import Path
from threading import RLock
from typing import Annotated
from urllib.parse import urlsplit

import yaml
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from .errors import ServiceError

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
ENDPOINTS = {
    "qwen": "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "deepseek": "https://api.deepseek.com",
}
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Address = Annotated[str, StringConstraints(pattern=r"^$|^[^@\s,;<>]+@[^@\s,;<>]+$")]


class Schema(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class Endpoint(Schema):
    base_url: str = ""
    api_key: str = Field("", repr=False, json_schema_extra={"writeOnly": True})

    @field_validator("base_url")
    @classmethod
    def check_url(cls, url: str):
        if url:
            parts = urlsplit(url)
            if (
                parts.scheme not in {"https", "http"}
                or not parts.hostname
                or parts.username is not None
                or parts.query
                or parts.fragment
                or any(c.isspace() for c in url)
            ):
                raise ValueError("请填写不包含凭据和查询参数的 HTTP(S) 服务地址")
        return url.rstrip("/")


class Embedding(Endpoint):
    model: Annotated[str, StringConstraints(strip_whitespace=True)] = ""


class LLM(Endpoint):
    provider: Text = "qwen"
    model: Text = "qwen-max"
    enabled_models: list[Text] = Field(default_factory=lambda data: [data["model"]], min_length=1)
    embedding: Embedding = Field(default_factory=Embedding)

    def embedding_connection(self) -> tuple[str, str] | None:
        chat_url = self.base_url or ENDPOINTS.get(self.provider)
        url = self.embedding.base_url or chat_url
        key = self.embedding.api_key.strip() or (self.api_key.strip() if url == chat_url else "")
        if self.embedding.model and url and key:
            return url, key
        return None


class Email(Schema):
    smtp_server: str = "smtp.qq.com"
    smtp_port: int = Field(587, ge=1, le=65535)
    username: str = ""
    password: str = Field("", repr=False, json_schema_extra={"writeOnly": True})
    default_recipient: Address = ""


class Chunking(Schema):
    chunk_size: int = Field(500, ge=1, le=16000)
    chunk_overlap: int = Field(50, ge=0)


class SettingsPatch(Schema):
    """只保存请求中显式出现的字段，空字符串可清除凭据。"""

    llm: LLM = Field(default_factory=LLM)
    email: Email = Field(default_factory=Email)
    kb: Chunking = Field(default_factory=Chunking)


class KnowledgeConfig(Chunking):
    persist_directory: Text = "vector_store"


class Settings(SettingsPatch):
    kb: KnowledgeConfig = Field(default_factory=KnowledgeConfig)

    @model_validator(mode="after")
    def validate_settings(self):
        if self.kb.chunk_overlap >= self.kb.chunk_size:
            raise ValueError("chunk_overlap 必须小于 chunk_size")
        # 旧配置只有一个模型。补全可选列表，确保默认值始终可选。
        self.llm.enabled_models = list(dict.fromkeys(self.llm.enabled_models))
        if self.llm.model not in self.llm.enabled_models:
            self.llm.model = self.llm.enabled_models[0]
        return self


class PublicEndpoint(Schema):
    model: str
    base_url: str
    api_key_set: bool


class PublicLLM(PublicEndpoint):
    provider: str
    enabled_models: list[str]
    embedding: PublicEndpoint
    embedding_configured: bool


class PublicEmail(Schema):
    smtp_server: str
    smtp_port: int
    username: str
    default_recipient: str
    password_set: bool


class PublicSettings(Schema):
    llm: PublicLLM
    email: PublicEmail
    kb: Chunking

    @classmethod
    def from_settings(cls, settings: Settings):
        llm = settings.llm
        email = settings.email
        return cls(
            llm={
                "provider": llm.provider,
                "model": llm.model,
                "enabled_models": llm.enabled_models,
                "base_url": llm.base_url,
                "api_key_set": bool(llm.api_key),
                "embedding_configured": llm.embedding_connection() is not None,
                "embedding": {
                    "model": llm.embedding.model,
                    "base_url": llm.embedding.base_url,
                    "api_key_set": bool(llm.embedding.api_key),
                },
            },
            email={
                "smtp_server": email.smtp_server,
                "smtp_port": email.smtp_port,
                "username": email.username,
                "default_recipient": email.default_recipient,
                "password_set": bool(email.password),
            },
            kb=Chunking(chunk_size=settings.kb.chunk_size, chunk_overlap=settings.kb.chunk_overlap),
        )


def merge(target: dict, changes: dict) -> None:
    for key, value in changes.items():
        if isinstance(value, dict):
            merge(target[key], value)
        else:
            target[key] = value


def clear_moved_credentials(before: Settings, after: Settings, changes: dict):
    """服务地址变动时清除原凭据，包括跟随聊天端点的嵌入模型。"""
    old, new = before.llm, after.llm
    llm_patch = changes.get("llm", {})
    changed = old.base_url != new.base_url or (not new.base_url and old.provider != new.provider)
    if changed and "api_key" not in llm_patch:
        new.api_key = ""
    embedding_changed = old.embedding.base_url != new.embedding.base_url or (
        not new.embedding.base_url and changed
    )
    if embedding_changed and "api_key" not in llm_patch.get("embedding", {}):
        new.embedding.api_key = ""
    if embedding_changed and "model" not in llm_patch.get("embedding", {}):
        new.embedding.model = ""
    if before.email.smtp_server != after.email.smtp_server and "password" not in changes.get(
        "email", {}
    ):
        after.email.password = ""


def normalize_legacy(raw):
    """旧 YAML 中未填写的地址和凭据可能是 null。"""
    if not isinstance(raw, dict):
        return raw
    model = raw.get("llm")
    embed = model.get("embedding") if isinstance(model, dict) else None
    if isinstance(model, dict) and embed is None:
        model.pop("embedding", None)
    if isinstance(embed, dict) and embed.get("model") is None:
        embed.pop("model", None)
    for section in (model, embed, raw.get("email")):
        if isinstance(section, dict):
            for key in ("base_url", "api_key", "username", "password", "default_recipient"):
                if key in section and section[key] is None:
                    section[key] = ""
    return raw


class ConfigStore:
    def __init__(self, path: Path):
        self.path = path
        self.lock = RLock()

    def read(self) -> Settings:
        with self.lock:
            try:
                raw = (
                    yaml.safe_load(self.path.read_text(encoding="utf-8"))
                    if self.path.exists()
                    else {}
                )
                return Settings.model_validate(normalize_legacy(raw or {}))
            except (OSError, ValueError, yaml.YAMLError):
                raise ServiceError(500, "无法读取配置，请检查 config.yaml 格式和权限") from None

    def update(self, patch: SettingsPatch) -> Settings:
        with self.lock:
            before = self.read()
            current = before.model_dump()
            changes = patch.model_dump(exclude_unset=True)
            llm_patch = changes.get("llm", {})
            if "model" in llm_patch and "enabled_models" not in llm_patch:
                if llm_patch["model"] not in before.llm.enabled_models:
                    llm_patch["enabled_models"] = [llm_patch["model"]]
            merge(current, changes)
            try:
                result = Settings.model_validate(current)
            except ValueError:
                raise ServiceError(422, "切块重叠长度必须小于切块长度") from None
            clear_moved_credentials(before, result, changes)
            current = result.model_dump()
            for section in (current["llm"], current["llm"]["embedding"]):
                if not section.get("api_key"):
                    section.pop("api_key", None)
            tmp = self.path.with_suffix(".yaml.tmp")
            try:
                tmp.write_text(
                    yaml.safe_dump(current, allow_unicode=True, sort_keys=False), encoding="utf-8"
                )
                os.replace(tmp, self.path)
            finally:
                tmp.unlink(missing_ok=True)
            return result
