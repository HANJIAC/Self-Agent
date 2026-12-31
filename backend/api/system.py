from fastapi import APIRouter

from ..agent import catalog
from ..config import PublicSettings, Schema, SettingsPatch
from ..services.mail import Mail, send_mail
from .dependencies import AppServices

router = APIRouter(tags=["系统与邮件"])


class Sent(Schema):
    recipient: str


@router.get("/health", summary="检查服务是否已启动")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/settings", summary="查看配置，凭据只显示是否已设置")
def settings(svc: AppServices) -> PublicSettings:
    return PublicSettings.from_settings(svc.config.read())


@router.patch("/settings", summary="局部修改配置，未提交的字段保持原值")
def configure(body: SettingsPatch, svc: AppServices) -> PublicSettings:
    return PublicSettings.from_settings(svc.config.update(body))


@router.post("/settings/models", summary="查询模型列表，不保存配置")
def list_models(body: catalog.Discovery, svc: AppServices) -> list[str]:
    return catalog.discover(body, svc.config.read().llm)


@router.post("/emails", summary="发送确认后的邮件，省略 recipient 使用默认收件人")
def send(body: Mail, svc: AppServices) -> Sent:
    return Sent(recipient=send_mail(svc.config.read().email, body))
