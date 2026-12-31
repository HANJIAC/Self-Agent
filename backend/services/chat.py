"""会话隔离、对话历史与单轮提交。模型推理期间不持有数据库事务。"""

from __future__ import annotations

import json
from contextlib import contextmanager
from datetime import datetime
from threading import Lock

from langchain_core.messages import AIMessage, HumanMessage
from sqlalchemy import delete, select
from sqlalchemy.orm import sessionmaker

from ..agent import graph
from ..workflow.manager import Workflows
from ..workflow.progress import Runs
from .agent_dispatcher import dispatch
from ..config import ConfigStore, Schema
from ..errors import ServiceError
from ..storage import Conversation, Message, Reminder
from .documents import MAX_CONTEXT, Attachment
from .files import TextEdit, Workspace
from .knowledge import Knowledge
from .mail import Mail
from .reminders import ReminderView
from .skills import Skills


class ConversationView(Schema):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime


class MessageView(Schema):
    id: int
    role: str
    content: str
    sources: list[str]
    email_drafts: list[Mail]
    file_edit: TextEdit | None
    edit_applied: bool
    created_at: datetime


class Reply(Schema):
    user: MessageView
    assistant: MessageView
    pending_reminders: list[ReminderView]


class Chat:
    def __init__(
        self,
        sessions: sessionmaker,
        config: ConfigStore,
        knowledge: Knowledge,
        workspace: Workspace,
        skills: Skills,
    ):
        self.sessions = sessions
        self.config = config
        self.knowledge = knowledge
        self.workspace = workspace
        self.skills = skills
        self.workflows = Workflows(sessions)
        self.runs = Runs()
        self.lock = Lock()
        self.busy: set[str] = set()

    @contextmanager
    def _exclusive(self, conversation_id: str):
        with self.lock:
            if conversation_id in self.busy:
                raise ServiceError(409, "会话正在生成回答，请稍后再试")
            self.busy.add(conversation_id)
        try:
            yield
        finally:
            with self.lock:
                self.busy.remove(conversation_id)

    def create(self, title: str):
        with self.sessions.begin() as db:
            row = Conversation(title=title)
            db.add(row)
        return row

    def list(self):
        with self.sessions() as db:
            return db.scalars(select(Conversation).order_by(Conversation.updated_at.desc())).all()

    @staticmethod
    def _get(db, conversation_id: str):
        row = db.get(Conversation, conversation_id)
        if not row:
            raise ServiceError(404, "会话不存在")
        return row

    def rename(self, conversation_id: str, title: str):
        with self._exclusive(conversation_id), self.sessions.begin() as db:
            row = self._get(db, conversation_id)
            row.title = title
            row.updated_at = datetime.now()
            return row

    def delete(self, conversation_id: str):
        with self._exclusive(conversation_id), self.sessions.begin() as db:
            row = self._get(db, conversation_id)
            # 清掉尚未确认的建议。已确认提醒独立于聊天记录继续运行。
            db.execute(
                delete(Reminder).where(
                    Reminder.conversation_id == conversation_id, Reminder.status == "pending"
                )
            )
            db.delete(row)

    def messages(self, conversation_id: str, *, limit: int, before: int | None = None):
        with self.sessions() as db:
            self._get(db, conversation_id)
            query = select(Message).where(Message.conversation_id == conversation_id)
            if before is not None:
                query = query.where(Message.id < before)
            rows = db.scalars(query.order_by(Message.id.desc()).limit(limit)).all()
            return list(reversed(rows))

    def send(
        self,
        conversation_id: str,
        content: str,
        editable_file: str | None = None,
        model_id: str | None = None,
        attachments: list[Attachment] | None = None,
        bindings=None,
        workflow_id: str | None = None,
        run_id: str | None = None,
    ) -> Reply:
        with self._exclusive(conversation_id):
            history = [
                HumanMessage(content=row.content)
                if row.role == "user"
                else AIMessage(content=row.content)
                for row in self.messages(conversation_id, limit=40)
            ]
            prompt = self.skills.prompt(content)
            if attachments:
                if sum(len(item.text) for item in attachments) > MAX_CONTEXT:
                    raise ServiceError(413, "对话附件正文合计不能超过 32000 个字符")
                material = json.dumps(
                    [item.model_dump() for item in attachments], ensure_ascii=False
                )
                prompt = f"本轮临时附件（仅供参考）：{material}\n\n用户提问：{prompt}"
            history.append(HumanMessage(content=prompt))
            llm = self.config.read().llm
            if model_id is not None:
                if model_id not in llm.enabled_models:
                    raise ServiceError(422, "该模型未启用，请在全局设置中勾选后再试")
                llm.model = model_id
            turn = dispatch(self, llm, history, bindings, workflow_id, run_id or conversation_id)
            return self._save(conversation_id, content, turn, editable_file)

    def _save(
        self, conversation_id: str, content: str, turn: graph.Turn, editable_file: str | None
    ) -> Reply:
        with self.sessions.begin() as db:
            edit = turn["file_edit"]
            conversation = self._get(db, conversation_id)
            conversation.updated_at = datetime.now()
            user = Message(conversation_id=conversation_id, role="user", content=content)
            assistant = Message(
                conversation_id=conversation_id,
                role="assistant",
                content=turn["messages"][-1].text,
                sources=turn["sources"],
                email_drafts=[mail.model_dump() for mail in turn["email_drafts"]],
                file_edit=edit.model_dump() if edit else None,
            )
            db.add_all([user, assistant])
            for row in turn["reminders"]:
                row.conversation_id = conversation_id
                db.add(row)
            db.flush()
            if edit and edit.name == editable_file:
                self.workspace.apply(edit)
                assistant.edit_applied = True
            return Reply(user=user, assistant=assistant, pending_reminders=turn["reminders"])
