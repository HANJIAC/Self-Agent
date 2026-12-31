"""可视化工作流管理与独立调试。调试不写入会话、文件、提醒，也不注入 MCP。"""

from fastapi import APIRouter
from langchain_core.messages import HumanMessage
from pydantic import Field

from ..config import Schema, Text
from ..errors import ServiceError
from ..services.agent_dispatcher import custom
from ..workflow.schema import Definition
from .dependencies import AppServices

router = APIRouter(prefix="/workflows", tags=["工作流"])


class Default(Schema):
    workflow_id: Text | None


class Toggle(Schema):
    enabled: bool = Field(strict=True)


@router.put("/enabled", status_code=204)
def enable(body: Toggle, svc: AppServices):
    svc.chat.workflows.enable(body.enabled)


class Debug(Schema):
    definition: Definition
    content: Text = Field(max_length=32000)
    run_id: Text = Field(pattern=r"^[a-f0-9-]{32,36}$")


class Decision(Schema):
    key: Text
    approved: bool = Field(strict=True)


@router.get("")
def catalog(svc: AppServices):
    return svc.chat.workflows.catalog()


@router.post("", status_code=201)
def create(body: Definition, svc: AppServices, activate: bool = False):
    return svc.chat.workflows.save(body, activate=activate)


@router.put("/default", status_code=204)
def activate(body: Default, svc: AppServices):
    svc.chat.workflows.set_default(body.workflow_id)


@router.post("/validate", status_code=204)
def validate(body: Definition, svc: AppServices, key: str | None = None):
    svc.chat.workflows.validate(body, key)


@router.post("/debug")
def debug(body: Debug, svc: AppServices, key: str | None = None):
    plans = svc.chat.workflows.validate(body.definition, key, debug=True)
    turn, status = custom(
        svc.chat,
        svc.config.read().llm,
        [HumanMessage(content=body.content)],
        {},
        plans,
        body.run_id,
    )
    return {**status, "answer": turn["messages"][-1].text}


@router.get("/runs/{run_id}")
async def progress(run_id: str, svc: AppServices):
    run = svc.chat.runs.find(run_id)
    return run.view() if run else {"events": [], "tokens": 0, "question": None}


@router.post("/runs/{run_id}/decision", status_code=204)
async def decide(run_id: str, body: Decision, svc: AppServices):
    run = svc.chat.runs.find(run_id)
    if not run:
        raise ServiceError(409, "工作流已结束")
    run.decide(body.key, body.approved)


@router.get("/{key}")
def read(key: str, svc: AppServices):
    return svc.chat.workflows.read(key)


@router.put("/{key}")
def update(key: str, body: Definition, svc: AppServices, activate: bool = False):
    return svc.chat.workflows.save(body, key, activate)


@router.delete("/{key}", status_code=204)
def delete(key: str, svc: AppServices):
    svc.chat.workflows.delete(key)
