"""应用依赖只在 FastAPI lifespan 内创建，便于测试用临时目录替换。"""

from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from .config import ConfigStore
from .services.chat import Chat
from .services.files import Workspace
from .services.knowledge import Knowledge
from .services.reminders import Reminders
from .services.skills import Skills
from .storage import open_database


@dataclass
class Services:
    config: ConfigStore
    chat: Chat
    knowledge: Knowledge
    reminders: Reminders
    files: Workspace
    skills: Skills


@contextmanager
def runtime(data_dir: Path):
    data_dir.mkdir(parents=True, exist_ok=True)
    config = ConfigStore(data_dir / "config.yaml")
    files = Workspace(data_dir / "workspace")
    knowledge = Knowledge(config)
    engine, sessions = open_database(data_dir / "cyberhjc.sqlite3")
    reminders = Reminders(sessions, config)
    skills = Skills(sessions)
    chat = Chat(sessions, config, knowledge, files, skills)
    try:
        reminders.start()
        yield Services(config, chat, knowledge, reminders, files, skills)
    finally:
        if reminders.scheduler.running:
            reminders.scheduler.shutdown(wait=True)
        knowledge.close()
        engine.dispose()
