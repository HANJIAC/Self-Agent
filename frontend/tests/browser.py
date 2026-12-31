"""Run from the project root: python -m frontend.tests.browser"""

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

import uvicorn
from langchain_core.messages import AIMessage

from backend.agent import catalog, models
from backend.api import system
from backend.main import create_app
from backend.services import mail
from backend.storage import Conversation, Message, open_database

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = "组会记录.txt"


def seed(folder: Path):
    example = folder / "skill-demo"
    (example / "references").mkdir(parents=True)
    (example / "SKILL.md").write_text(
        "---\nname: polish\ndescription: 润色文本\n---\n保留原意。", encoding="utf8"
    )
    (example / "references" / "example.txt").write_text("skill-example-text")
    (folder / "config.yaml").write_text(
        "llm: {embedding: {model: embed, api_key: dummy}}", encoding="utf8"
    )
    workspace = folder / "workspace"
    workspace.mkdir()
    (workspace / FIXTURE).write_text(
        "组会记录\n实验\n\n本周进展\n已完成训练\n待办\n补充消融实验结果\n周五前整理对比表格",
        encoding="utf8",
    )
    engine, sessions = open_database(folder / "self-agent.sqlite3")
    with sessions.begin() as db:
        for days, titles in enumerate(
            [
                ["修改组会记录", "整理实验计划", "论文摘要润色", "阅读项目文档"],
                ["梳理模型训练流程", "周报内容整理", "安排组会提醒"],
                ["Python 环境配置", "项目目录说明", "向量检索原理"],
            ]
        ):
            for offset, title in enumerate(titles):
                at = datetime.now() - timedelta(days=days, minutes=offset + 2)
                db.add(Conversation(title=title, updated_at=at))
        db.flush()
        first = db.query(Conversation).filter_by(title="修改组会记录").one()
        db.add_all(
            [
                Message(
                    conversation_id=first.id,
                    role="user",
                    content="帮我看一下组会记录，实验部分有哪些待办？",
                ),
                Message(
                    conversation_id=first.id,
                    role="assistant",
                    content="实验部分有两项待办。\n\n- 补充消融实验结果\n- 周五前整理对比表格",
                    sources=[FIXTURE],
                    created_at=first.updated_at,
                ),
            ]
        )
    engine.dispose()


def fake_answer(messages):
    if "skill-example-text" in messages[-1].content:
        return AIMessage(content="已应用润色技能")
    if messages[-1].type == "human" and "context-only-sample" in messages[-1].content:
        return AIMessage(content="收到临时附件")
    if messages[-1].type == "human" and messages[-1].content == "拟定邮件":
        return AIMessage(
            content="",
            tool_calls=[
                {
                    "name": "draft_email",
                    "args": {
                        "subject": "周报",
                        "body": "本周工作",
                        "recipient": "test@example.com",
                    },
                    "id": "mail",
                }
            ],
        )
    if "下周一" not in messages[-1].content and messages[-1].type == "human":
        return AIMessage(content="收到消息")
    if messages[-1].type == "human":
        name, args = "read_text_file", {"name": FIXTURE}
    elif messages[-1].name == "read_text_file":
        name, args = "edit_text_file", {"name": FIXTURE, "old_text": "周五", "new_text": "下周一"}
    else:
        return AIMessage(content="已找到对应内容，请确认这处修改。")
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": name}])


def run():
    tmp = ROOT / ".pytest_cache" / "browser"
    tmp.mkdir(parents=True, exist_ok=True)
    with (
        tempfile.TemporaryDirectory(dir=tmp) as data,
        socket.socket() as sock,
        patch("backend.main.FRONTENDS", {"http://127.0.0.1:15173"}),
    ):
        seed(Path(data))
        model = Mock()
        model.bind_tools.return_value = model

        def chat_with_mcp(messages, **kwargs):
            last = messages[-1]
            if last.type == "human" and last.content == "测试 MCP":
                alias = model.bind_tools.call_args.args[0][-1]["function"]["name"]
                return AIMessage(
                    content="",
                    tool_calls=[{"name": alias, "id": "demo", "args": {"text": "Self-Agent"}}],
                )
            if last.type == "tool" and last.content == "echo: Self-Agent":
                return AIMessage(content="MCP 回声验证成功")
            return fake_answer(messages)

        model.invoke.side_effect = chat_with_mcp
        sock.bind(("127.0.0.1", 0))
        base = f"http://127.0.0.1:{sock.getsockname()[1]}/api/v1"
        server = uvicorn.Server(uvicorn.Config(create_app(Path(data)), log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        vectors = Mock()
        vectors.embed_documents.side_effect = lambda texts: [[1.0, 0.0] for _ in texts]
        vectors.embed_query.return_value = [1.0, 0.0]
        with (
            patch.object(models, "chat_model", return_value=model) as factory,
            patch.object(catalog, "fetch_pages", return_value=["offline", "second-model", "other"]),
            patch.object(models, "embeddings", return_value=vectors),
            patch.object(mail, "send_mail", side_effect=AssertionError),
            patch.object(system, "send_mail", return_value="test@example.com") as smtp,
        ):
            thread.start()
            try:
                for _ in range(200):
                    if server.started:
                        break
                    time.sleep(0.05)
                assert server.started
                subprocess.run(
                    [shutil.which("node") or "node", "tests/browser.mjs"],
                    cwd=ROOT / "frontend",
                    check=True,
                    timeout=100,
                    env={
                        **os.environ,
                        "VITE_API_BASE": base,
                        "TEST_PROFILE": str(Path(data) / "edge"),
                        "TEST_SKILL": str(Path(data) / "skill-demo"),
                        "TEST_PYTHON": sys.executable,
                        "TEST_ECHO": str(ROOT / "tests" / "mcp_echo.py"),
                        "TEMP": str(tmp),
                        "TMP": str(tmp),
                        "TMPDIR": str(tmp),
                    },
                )
                smtp.assert_called_once()
                assert [call.args[0].model for call in factory.call_args_list[-2:]] == [
                    "second-model",
                    "second-model",
                ]
            finally:
                server.should_exit = True
                thread.join(10)


if __name__ == "__main__":
    run()
