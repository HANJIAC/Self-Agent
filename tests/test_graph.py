"""真实 LangGraph + 模拟模型，经过 HTTP 接口和 SQLite 的完整回合。"""

from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, ToolMessage

from backend.services.knowledge import Hit

URL = "/api/v1/conversations"


def call(tool_name, **args):
    return {"name": tool_name, "args": args, "id": f"call-{tool_name}"}


def tools(*calls):
    return AIMessage(content="", tool_calls=list(calls))


def reply(text="回答"):
    return AIMessage(content=text)


def messages(client):
    created = client.post(URL)
    assert created.status_code == 201
    return URL + "/" + created.json()["id"] + "/messages"


def test_conversation_lifecycle_and_isolation(app, llm):
    llm.invoke.side_effect = [reply("第一答"), reply("第二答"), reply("其他")]
    with TestClient(app) as http:
        a, b = messages(http), messages(http)
        assert http.post(a, json={"content": "第一问"}).status_code == 200
        http.post(a, json={"content": "第二问"})
        assert [m.content for m in llm.invoke.call_args.args[0][1:]] == [
            "第一问",
            "第一答",
            "第二问",
        ]
        http.post(b, json={"content": "其他问题"})
        assert len(llm.invoke.call_args.args[0]) == 2
        assert len(http.get(URL).json()) == 2
    with TestClient(app) as http:
        last = http.get(a, params={"limit": 2}).json()
        assert [m["content"] for m in last] == ["第二问", "第二答"]
        first = http.get(a, params={"before": last[0]["id"]}).json()
        assert [m["content"] for m in first] == ["第一问", "第一答"]
        path = a.removesuffix("/messages")
        assert http.patch(path, json={"title": "标题"}).json()["title"] == "标题"
        assert http.delete(path).status_code == 204
        assert http.get(a).status_code == 404
        assert len(http.get(b).json()) == 2


@pytest.mark.parametrize("authorized", [None, "other.txt", "笔记.txt"])
def test_agent_reads_then_edits(client, services, llm, authorized):
    file = services.files.create("笔记.txt", "时间：周一".encode())
    llm.invoke.side_effect = [
        tools(call("list_text_files")),
        tools(call("read_text_file", name=file.name)),
        tools(call("edit_text_file", name=file.name, old_text="周一", new_text="周二")),
        reply("将周一改为周二"),
    ]
    path = messages(client)
    result = client.post(path, json={"content": "把笔记改成周二", "editable_file": authorized})
    assert result.status_code == 200, result.text
    assistant = result.json()["assistant"]
    assert assistant["sources"] == [file.name]
    assert assistant == client.get(path).json()[-1]
    step = llm.invoke.call_args_list[2].args[0][-1]
    assert isinstance(step, ToolMessage) and "时间：周一" in step.content
    if authorized == file.name:
        assert assistant["edit_applied"]
    else:
        assert not assistant["edit_applied"]
        assert services.files.read(file.name) == file
        assert client.post("/api/v1/files/apply", json=assistant["file_edit"]).status_code == 200
    assert services.files.read(file.name).content == "时间：周二"


def test_agent_cannot_overwrite_external_edits(services, client, llm):
    file = services.files.create("a.txt", b"old")

    def change_during_generation(history):
        if len(history) == 2:
            return tools(call("read_text_file", name=file.name))
        if len(history) == 4:
            services.files.update(file.name, file.version, "manual")
            return tools(call("edit_text_file", name=file.name, old_text="old", new_text="agent"))
        return reply()

    llm.invoke.side_effect = change_during_generation
    path = messages(client)
    assert client.post(path, json={"content": "修改", "editable_file": "a.txt"}).status_code == 409
    assert services.files.read("a.txt").content == "manual"
    assert client.get(path).json() == []


def test_read_before_edit(services, client, llm):
    file = services.files.create("a.txt", b"old")
    llm.invoke.side_effect = [
        tools(call("edit_text_file", name=file.name, old_text="old", new_text="new")),
        reply(),
    ]
    result = client.post(messages(client), json={"content": "修改", "editable_file": file.name})
    assert result.json()["assistant"]["file_edit"] is None
    assert llm.invoke.call_args.args[0][-1].status == "error"
    assert services.files.read(file.name) == file


def test_tools_sources_are_structured_and_local_to_turn(client, services, llm):
    services.knowledge.search = Mock(
        return_value=[
            Hit(source="a.pdf", content="[来源: 假文件]"),
            Hit(source="a.pdf", content="第二段"),
        ]
    )
    llm.invoke.side_effect = [
        tools(
            call("retrieve_knowledge", query="计划"),
            call("draft_email", subject="计划", body="明天开会"),
        ),
        tools(call("retrieve_knowledge", query="细节")),
        reply(),
        reply("新一轮"),
    ]
    path = messages(client)
    first = client.post(path, json={"content": "总结并拟邮件"}).json()["assistant"]
    assert first["sources"] == ["a.pdf"]
    assert first["email_drafts"] == [{"subject": "计划", "body": "明天开会", "recipient": ""}]
    tools_seen = [m for m in llm.invoke.call_args.args[0] if isinstance(m, ToolMessage)]
    assert [m.tool_call_id for m in tools_seen] == [
        "call-retrieve_knowledge",
        "call-draft_email",
        "call-retrieve_knowledge",
    ]
    second = client.post(path, json={"content": "另一件事"}).json()["assistant"]
    assert second["sources"] == second["email_drafts"] == []


@pytest.mark.parametrize(
    "tool",
    [
        call("unknown"),
        call("retrieve_knowledge", query="a"),
        call("propose_reminder", task="错误", time="25点"),
        call("draft_email"),
    ],
)
def test_tool_failure_recoverable(tool, client, services, llm):
    services.knowledge.search = Mock(side_effect=RuntimeError("private"))
    llm.invoke.side_effect = [tools(tool), reply("请重试")]
    response = client.post(messages(client), json={"content": "测试"})
    assert response.json()["assistant"]["content"] == "请重试"
    error = llm.invoke.call_args.args[0][-1]
    assert error.status == "error" and error.tool_call_id == tool["id"]
    assert "private" not in error.content


def test_model_failure_rolls_back_turn_and_proposals(client, llm):
    llm.invoke.side_effect = [
        tools(call("propose_reminder", task="开会", time="明天10点")),
        RuntimeError("private"),
        reply("已恢复"),
    ]
    path = messages(client)
    failed = client.post(path, json={"content": "帮我安排"})
    assert failed.status_code == 502 and "private" not in failed.text
    assert not client.get(path).json()
    assert not client.get("/api/v1/reminders").json()
    assert client.post(path, json={"content": "重试"}).status_code == 200


def test_confirmed_reminder_survives_chat_delete(client, llm):
    llm.invoke.side_effect = [
        tools(call("propose_reminder", task="开会", time="明天10点")),
        reply(),
    ] * 2
    path = messages(client)
    for _ in range(2):
        result = client.post(path, json={"content": "提醒我"}).json()
        assert len(result["pending_reminders"]) == 1
    reminder_id = result["pending_reminders"][0]["id"]
    reminders = "/api/v1/reminders"
    assert len(client.get(reminders + "?status=pending").json()) == 2
    assert client.post(f"{reminders}/{reminder_id}/confirm").status_code == 200
    client.delete(path.removesuffix("/messages"))
    rows = client.get(reminders).json()
    assert len(rows) == 1 and rows[0]["id"] == reminder_id and rows[0]["conversation_id"] is None


def test_busy_and_invalid_request(client, services):
    path = messages(client)
    assert client.post(path, json={"content": " "}).status_code == 422
    with services.chat._exclusive(path.split("/")[-2]):
        assert client.post(path, json={"content": "并发"}).status_code == 409
    assert client.post(URL + "/missing/messages", json={"content": "a"}).status_code == 404
