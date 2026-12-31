import asyncio

from fastapi import APIRouter, Query
from pydantic import Field

from ..config import Schema, Text
from ..services.chat import ConversationView, MessageView, Reply
from ..services.documents import MAX_FILES, Attachment
from .dependencies import AppServices

router = APIRouter(prefix="/conversations", tags=["对话"])


class Title(Schema):
    title: Text = Field(max_length=100)


class Prompt(Schema):
    workflow_id: Text | None = Field(
        None, max_length=64, description="省略跟随全局，react 强制原生，或提供已保存的工作流 ID"
    )
    run_id: Text | None = Field(None, pattern=r"^[a-f0-9-]{32,36}$")
    mcp_servers: list[Text] = Field(default_factory=list, max_length=32)
    content: Text = Field(max_length=32000)
    attachments: list[Attachment] = Field(default_factory=list, max_length=MAX_FILES)
    model: Text | None = Field(None, description="本轮使用的已启用模型，省略时使用默认模型")
    editable_file: Text | None = Field(
        None, description="可选，仅授权本轮直接修改这个工作区文件，其余只生成建议"
    )


@router.post("", status_code=201, summary="创建会话")
def create(svc: AppServices, body: Title | None = None) -> ConversationView:
    return svc.chat.create(body.title if body else "新对话")


@router.get("", summary="按最近活动时间列出会话")
def conversations(svc: AppServices) -> list[ConversationView]:
    return svc.chat.list()


@router.patch("/{conversation_id}", summary="重命名会话")
def rename(conversation_id: str, body: Title, svc: AppServices) -> ConversationView:
    return svc.chat.rename(conversation_id, body.title)


@router.delete("/{conversation_id}", status_code=204, summary="删除会话和未确认的建议")
def remove(conversation_id: str, svc: AppServices):
    svc.chat.delete(conversation_id)


@router.get("/{conversation_id}/messages", summary="读取历史，before 传上一页最早消息 ID")
def messages(
    conversation_id: str,
    svc: AppServices,
    limit: int = Query(50, ge=1, le=200),
    before: int | None = Query(None, ge=1),
) -> list[MessageView]:
    return svc.chat.messages(conversation_id, limit=limit, before=before)


@router.post("/{conversation_id}/messages", summary="发送消息并等待完整回答")
async def send(conversation_id: str, body: Prompt, svc: AppServices) -> Reply:
    bindings = svc.mcp.resolve(conversation_id, body.mcp_servers)
    return await asyncio.to_thread(
        svc.chat.send,
        conversation_id,
        body.content,
        body.editable_file,
        body.model,
        body.attachments,
        bindings,
        body.workflow_id,
        body.run_id,
    )
