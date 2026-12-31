from fastapi import APIRouter

from ..services.reminders import Proposal, ReminderView, Status
from .dependencies import AppServices

router = APIRouter(prefix="/reminders", tags=["提醒"])


@router.post("", status_code=201, summary="创建待确认提醒，返回解析后的本地时间")
def create(body: Proposal, svc: AppServices) -> ReminderView:
    return svc.reminders.propose(body)


@router.get("", summary="查询提醒，unread=true 仅返回未读通知")
def reminders(
    svc: AppServices,
    status: Status | None = None,
    conversation_id: str | None = None,
    unread: bool = False,
) -> list[ReminderView]:
    return svc.reminders.list(status, conversation_id, unread)


@router.post("/{reminder_id}/confirm", summary="确认提醒并开始调度")
def confirm(reminder_id: str, svc: AppServices) -> ReminderView:
    return svc.reminders.confirm(reminder_id)


@router.delete("/{reminder_id}", summary="取消待确认或已排程的提醒")
def cancel(reminder_id: str, svc: AppServices) -> ReminderView:
    return svc.reminders.cancel(reminder_id)


@router.post("/{reminder_id}/read", summary="将已触发的通知标为已读")
def mark_read(reminder_id: str, svc: AppServices) -> ReminderView:
    return svc.reminders.mark_read(reminder_id)
