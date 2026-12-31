"""SQLite 表结构和连接工厂。每次业务操作使用独立的短事务。"""

from datetime import datetime
from pathlib import Path
from uuid import uuid4

from sqlalchemy import JSON, URL, ForeignKey, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


def new_id() -> str:
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class Workflow(Base):
    __tablename__ = "workflows"

    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(unique=True)
    definition: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.now, onupdate=datetime.now)


class WorkflowDefault(Base):
    __tablename__ = "workflow_default"

    id: Mapped[int] = mapped_column(primary_key=True)
    enabled: Mapped[bool] = mapped_column(default=False)
    workflow_id: Mapped[str | None] = mapped_column(ForeignKey("workflows.id"))


class MCPServer(Base):
    __tablename__ = "mcp_servers"

    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(unique=True)
    config: Mapped[dict] = mapped_column(JSON)
    allowed: Mapped[list] = mapped_column(JSON, default=list)
    revision: Mapped[str] = mapped_column(default=new_id)


class Skill(Base):
    __tablename__ = "skills"
    name: Mapped[str] = mapped_column(primary_key=True)
    description: Mapped[str]
    enabled: Mapped[bool]
    paths: Mapped[list] = mapped_column(JSON)
    files: Mapped[dict] = mapped_column(JSON, deferred=True)


class Conversation(Base):
    __tablename__ = "conversations"

    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    title: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str]
    content: Mapped[str]
    sources: Mapped[list] = mapped_column(JSON, default=list)
    email_drafts: Mapped[list] = mapped_column(JSON, default=list)
    file_edit: Mapped[dict | None] = mapped_column(JSON)
    edit_applied: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Reminder(Base):
    __tablename__ = "reminders"

    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    conversation_id: Mapped[str | None] = mapped_column(
        ForeignKey("conversations.id", ondelete="SET NULL")
    )
    task: Mapped[str]
    time: Mapped[str]
    scheduled_at: Mapped[datetime] = mapped_column(index=True)
    recipient: Mapped[str]
    status: Mapped[str] = mapped_column(default="pending", index=True)
    triggered_at: Mapped[datetime | None]
    read_at: Mapped[datetime | None]
    delivery: Mapped[str] = mapped_column(default="none")


def open_database(path: Path):
    engine = create_engine(URL.create("sqlite", database=str(path)), connect_args={"timeout": 10})

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    return engine, sessionmaker(engine, expire_on_commit=False)
