"""SQLite 保存提醒状态。APScheduler 只负责唤醒已确认的任务。"""

from datetime import datetime
from threading import RLock
from typing import Literal

from apscheduler.jobstores.base import JobLookupError
from apscheduler.schedulers.background import BackgroundScheduler
from pydantic import Field
from sqlalchemy import select, update
from sqlalchemy.orm import sessionmaker

from ..config import Address, ConfigStore, Schema, Text
from ..errors import ServiceError
from ..storage import Reminder, new_id
from .clock import parse_time
from .mail import Mail, send_mail

Status = Literal["pending", "scheduled", "triggered", "cancelled"]


class Proposal(Schema):
    task: Text = Field(max_length=200)
    time: Text = Field(max_length=80)
    recipient: Address = ""

    def to_row(self, conversation_id: str | None = None) -> Reminder:
        scheduled_at = parse_time(self.time, datetime.now())
        if scheduled_at is None:
            raise ServiceError(422, "请提供有效的未来时间，例如明天下午3点或 2030-01-02 15:30")
        return Reminder(
            id=new_id(),
            conversation_id=conversation_id,
            scheduled_at=scheduled_at,
            **self.model_dump(),
        )


class ReminderView(Proposal):
    id: str
    conversation_id: str | None
    status: Status
    scheduled_at: datetime
    triggered_at: datetime | None
    read_at: datetime | None
    delivery: Literal["none", "sending", "sent", "failed", "skipped", "unknown"]


class Reminders:
    def __init__(self, sessions: sessionmaker, config: ConfigStore):
        self.sessions = sessions
        self.config = config
        self.scheduler = BackgroundScheduler(daemon=True)
        self.lock = RLock()

    def start(self):
        # 若上次在 SMTP 请求中退出，不能确认邮件是否送达，不自动重发。
        with self.sessions.begin() as db:
            db.execute(
                update(Reminder).where(Reminder.delivery == "sending").values(delivery="unknown")
            )
            for row in db.scalars(select(Reminder).where(Reminder.status == "scheduled")):
                self._schedule(row)
        self.scheduler.start()

    def _schedule(self, row: Reminder):
        self.scheduler.add_job(
            self.fire,
            "date",
            run_date=row.scheduled_at,
            args=[row.id],
            id=row.id,
            replace_existing=True,
            misfire_grace_time=None,
        )

    def list(
        self, status: Status | None = None, conversation_id: str | None = None, unread: bool = False
    ):
        query = select(Reminder).order_by(Reminder.scheduled_at)
        if status:
            query = query.where(Reminder.status == status)
        if conversation_id:
            query = query.where(Reminder.conversation_id == conversation_id)
        if unread:
            query = query.where(Reminder.status == "triggered", Reminder.read_at.is_(None))
        with self.sessions() as db:
            return db.scalars(query).all()

    def propose(self, proposal: Proposal):
        row = proposal.to_row()
        with self.sessions.begin() as db:
            db.add(row)
        return row

    @staticmethod
    def _get(db, reminder_id: str) -> Reminder:
        row = db.get(Reminder, reminder_id)
        if not row:
            raise ServiceError(404, "提醒不存在")
        return row

    def confirm(self, reminder_id: str):
        # 锁覆盖事务提交，防止即将到期的任务先于提交执行。
        with self.lock, self.sessions.begin() as db:
            row = self._get(db, reminder_id)
            if row.status != "pending":
                raise ServiceError(409, "只能确认待确认的提醒")
            if row.scheduled_at <= datetime.now():
                raise ServiceError(409, "提醒已过期，请重新创建")
            row.status = "scheduled"
            self._schedule(row)
            return row

    def cancel(self, reminder_id: str):
        with self.lock:
            with self.sessions.begin() as db:
                row = self._get(db, reminder_id)
                if row.status not in {"pending", "scheduled"}:
                    raise ServiceError(409, "提醒已触发或已取消")
                row.status = "cancelled"
            try:
                self.scheduler.remove_job(reminder_id)
            except JobLookupError:
                pass  # 待确认的提醒没有调度任务
            return row

    def mark_read(self, reminder_id: str):
        with self.sessions.begin() as db:
            row = self._get(db, reminder_id)
            if row.status != "triggered":
                raise ServiceError(409, "提醒尚未触发")
            row.read_at = row.read_at or datetime.now()
            return row

    def fire(self, reminder_id: str):
        # 在发送邮件之前提交触发状态。重复回调、已取消的任务都不会再次发送。
        with self.lock, self.sessions.begin() as db:
            row = db.get(Reminder, reminder_id)
            if not row or row.status != "scheduled":
                return
            row.status = "triggered"
            row.triggered_at = datetime.now()
            row.delivery = "sending"

        try:
            settings = self.config.read().email
            title = "⏰ 提醒：" + " ".join(row.task.splitlines())
            send_mail(
                settings, Mail(subject=title, body="⏰ 提醒：" + row.task, recipient=row.recipient)
            )
            delivery = "sent"
        except ServiceError as error:
            delivery = "skipped" if error.status == 409 else "failed"
        with self.sessions.begin() as db:
            db.get(Reminder, reminder_id).delivery = delivery
