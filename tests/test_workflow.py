"""通过 HTTP 驱动真实 SQLite、调度器、LangGraph，仅替换模型与外部服务。"""

from concurrent.futures import ThreadPoolExecutor
from time import sleep
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage

from backend.services.knowledge import Hit
from backend.storage import Skill

URL = "/api/v1/workflows"
CHATS = "/api/v1/conversations"
RUN = "a" * 32


@pytest.fixture(autouse=True)
def enable_workflows(app):
    with TestClient(app) as http:
        assert not http.get(URL).json()["enabled"]
        assert http.put(URL + "/enabled", json={"enabled": True}).is_success


def test_switch_preserves_default_but_disables_execution(client, llm):
    key = save(client, simple(), True)
    assert client.put(URL + "/enabled", json={"enabled": False}).is_success
    llm.invoke.return_value = AIMessage(content="原生")
    path = chat(client)
    assert client.post(path, json={"content": "问题"}).json()["assistant"]["content"] == "原生"
    assert client.post(path, json={"content": "问题", "workflow_id": key}).status_code == 409
    assert debug(client, simple()).status_code == 409
    client.put(URL + "/enabled", json={"enabled": True})
    assert client.post(path, json={"content": "问题"}).json()["assistant"]["content"] == "答：问题"


def flow(kinds, edges=None, **options):
    nodes = [dict(id=k, kind=v, label=k, **options.get(k, {})) for k, v in kinds.items()]
    if edges is None:
        keys = list(kinds)
        edges = list(zip(keys, keys[1:]))
    return dict(
        name="示例",
        nodes=nodes,
        edges=[dict(source=e[0], target=e[1], port=e[2] if len(e) > 2 else "next") for e in edges],
    )


def simple(text="答：{{ start.input }}"):
    return flow(dict(a="start", b="prompt", c="end"), b={"prompt": text})


def react():
    return flow(
        dict(a="start", b="llm", c="condition", d="tools", e="end"),
        [("a", "b"), ("b", "c"), ("c", "d", "yes"), ("c", "e", "no"), ("d", "b")],
    )


def save(client, data, activate=False):
    response = client.post(URL, params={"activate": activate}, json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def chat(client):
    return CHATS + "/" + client.post(CHATS).json()["id"] + "/messages"


def debug(client, data):
    return client.post(URL + "/debug", json={"definition": data, "content": "问题", "run_id": RUN})


def test_default_selection_explicit_override_and_delete(client, llm):
    path = chat(client)
    llm.invoke.return_value = AIMessage(content="原生")

    def ask(**kw):
        return client.post(path, json={"content": "问题", **kw}).json()["assistant"]["content"]

    key = save(client, simple())
    assert ask() == "原生"
    assert ask(workflow_id=key) == "答：问题"
    assert client.put(URL + "/default", json={"workflow_id": key}).status_code == 204
    assert ask() == "答：问题"
    assert ask(workflow_id="react") == "原生"
    assert client.post(URL, json=simple()).status_code == 409
    assert client.delete(URL + "/" + key).status_code == 409
    assert client.put(URL + "/" + key, json=simple("新版")).status_code == 200
    assert ask() == "新版"
    assert client.put(URL + "/default", json={"workflow_id": None}).is_success
    assert client.delete(URL + "/" + key).is_success
    assert client.post(path, json={"content": "x", "workflow_id": key}).status_code == 404
    assert llm.invoke.call_count == 2


def test_restart_and_export(app):
    with TestClient(app) as http:
        key = save(http, simple(), True)
    with TestClient(app) as http:
        assert http.get(URL).json()["default_id"] == key
        exported = http.get(URL + "/" + key).json()
        assert debug(http, exported).json()["answer"] == "答：问题"
        assert not http.get(CHATS).json()


@pytest.mark.parametrize(
    "case",
    [
        "id",
        "orphan",
        "dangling",
        "ports",
        "cycle",
        "script",
        "variable",
        "position",
        "noend",
        "wrong_tool",
        "limit",
    ],
)
def test_validation(client, case):
    body = react()
    nodes, edges = body["nodes"], body["edges"]
    if case == "id":
        nodes[-1]["id"] = "a"
    if case == "orphan":
        nodes.append(dict(id="z", kind="llm", label="z"))
        edges.append(dict(source="z", target="e"))
    if case == "dangling":
        edges[0]["target"] = "bad"
    if case == "ports":
        edges.append(edges[0])
    if case == "cycle":
        edges[-2]["target"] = "b"
    if case == "script":
        nodes[1]["kind"] = "python"
    if case == "variable":
        nodes[1]["prompt"] = "{{ ghost.output }}"
    if case == "position":
        nodes[1]["x"] = 100001
    if case == "noend":
        nodes.pop()
    if case == "wrong_tool":
        edges[2]["target"] = "e"
    if case == "limit":
        body["max_steps"] = 1000
    assert client.post(URL + "/validate", json=body).status_code == 422
    assert client.post(URL, json=body).status_code == 422
    assert not client.get(URL).json()["items"]


def test_tool_cycle_and_edit_permission(client, services, llm):
    services.files.create("a.txt", b"old")

    def tool(name, /, **kw):
        return AIMessage(content="", tool_calls=[{"name": name, "args": kw, "id": name}])

    llm.invoke.side_effect = [
        tool("read_text_file", name="a.txt"),
        tool("edit_text_file", name="a.txt", old_text="old", new_text="new"),
        AIMessage(content="修改建议"),
    ]
    path = chat(client)
    result = client.post(path, json={"content": "测试", "workflow_id": save(client, react())})
    assert result.is_success, result.text
    answer = result.json()["assistant"]
    assert answer["sources"] == ["a.txt"] and answer["file_edit"]["new_text"] == "new"
    assert services.files.read("a.txt").content == "old"


def test_filtered_tools_and_steps(client, llm):
    data = react()
    data["nodes"][3]["allowed"] = ["list_text_files"]
    llm.invoke.return_value = AIMessage(
        content="", tool_calls=[dict(name="read_text_file", args={}, id="x")]
    )
    response = debug(client, {**data, "max_steps": 5})
    assert response.status_code == 422, response.text
    assert [t.name for t in llm.bind_tools.call_args.args[0]] == ["list_text_files"]
    assert llm.invoke.call_args.args[0][-1].content == "未知工具"


def test_parallel_and_merge(client, llm):
    data = flow(
        dict(a="start", p="parallel", b="llm", c="llm", d="merge", e="end"),
        [("a", "p"), ("p", "b"), ("p", "c"), ("b", "d"), ("c", "d"), ("d", "e")],
        b=dict(prompt="甲"),
        c=dict(prompt="乙"),
        d=dict(prompt="{{ b.output }}+{{ c.output }}"),
    )
    llm.invoke.side_effect = lambda msgs, **kw: AIMessage(content=msgs[-1].text)
    r = debug(client, data)
    assert r.is_success, r.text
    assert r.json()["answer"] == "甲+乙" and len(r.json()["events"]) == 6


def test_subflow_and_recursion(client):
    child = save(client, simple())
    sub = flow(dict(a="start", b="subflow", c="end"), b=dict(ref=child))
    parent = save(client, {**sub, "name": "主流程"})
    assert debug(client, sub).json()["answer"] == "答：问题"
    assert client.delete(URL + "/" + child).status_code == 409
    sub["nodes"][1]["ref"] = parent
    assert client.put(URL + "/" + child, json=sub).status_code == 422


def test_loop(client):
    data = flow(
        dict(a="start", b="loop", c="prompt", d="end"),
        [("a", "b"), ("b", "c", "yes"), ("b", "d", "no"), ("c", "b")],
        c=dict(prompt="{{ b.output }}+"),
    )
    assert debug(client, data).json()["answer"] == "问题++"


def test_skill_and_knowledge(client, services):
    services.skills.save(
        Skill(name="demo", description="demo", enabled=True, paths=[], files={"SKILL.md": "研究"})
    )
    services.knowledge.search = Mock(return_value=[Hit(source="doc", content="材料")])
    data = flow(dict(a="start", b="skill", c="knowledge", d="end"), b=dict(ref="demo"))
    assert "材料" in debug(client, data).json()["answer"]
    assert "研究" in services.knowledge.search.call_args.args[0]
    services.skills.change("demo", False)
    assert debug(client, data).status_code == 409


@pytest.mark.parametrize("approved", [False, True])
def test_confirmation(client, approved):
    data = flow(dict(a="start", b="confirm", c="end"))
    path = URL + "/runs/" + RUN
    with ThreadPoolExecutor() as pool:
        future = pool.submit(debug, client, data)
        for _ in range(100):
            question = client.get(path).json()["question"]
            if question:
                break
            sleep(0.02)
        assert question["text"] == "问题"
        assert client.post(
            path + "/decision", json={"key": question["key"], "approved": approved}
        ).is_success
        assert future.result(timeout=5).status_code == (200 if approved else 403)
    assert not client.get(path).json()["events"]


def test_model_failure_private_and_no_fallback(client, llm):
    data = flow(dict(a="start", b="llm", c="end"), b=dict(model="missing"))
    assert debug(client, data).status_code == 422
    data["nodes"][1]["model"] = ""
    llm.invoke.side_effect = RuntimeError("private")
    path = chat(client)
    r = client.post(path, json={"workflow_id": save(client, data), "content": "x"})
    assert r.status_code == 502 and "private" not in r.text and llm.invoke.call_count == 1
    assert not client.get(path).json()


def test_direct_mcp_needs_binding(client):
    data = flow(dict(a="start", b="mcp", c="end"), b=dict(ref="unknown"))
    assert debug(client, data).status_code == 422


def test_variable_and_text_branch(client):
    data = flow(
        dict(a="start", v="variable", b="condition", c="prompt", d="end"),
        [("a", "v"), ("v", "b"), ("b", "c", "yes"), ("b", "d", "no"), ("c", "d")],
        v=dict(prompt="记录 {{ start.input }}"),
        b=dict(mode="contains", prompt="问"),
        c=dict(prompt="{{ v.output }}"),
    )
    assert debug(client, data).json()["answer"] == "记录 问题"
    data["nodes"][2]["prompt"] = "不匹配"
    assert debug(client, data).json()["answer"] == "问题"
    data["nodes"][-1]["prompt"] = "{{ c.output }}"
    assert debug(client, data).status_code == 422


def test_model_selection_and_context(client, monkeypatch):
    from backend.agent import models

    client.patch(
        "/api/v1/settings", json={"llm": {"model": "one", "enabled_models": ["one", "two"]}}
    )
    model = Mock()
    model.invoke.side_effect = [AIMessage(content="结果一"), AIMessage(content="结果二")]
    factory = Mock(return_value=model)
    monkeypatch.setattr(models, "chat_model", factory)
    body = flow(
        dict(a="start", b="llm", c="llm", d="end"),
        c=dict(model="two", temperature=0.2, history=False, prompt="检查 {{ b.output }}"),
    )
    result = debug(client, body)
    assert result.json()["answer"] == "结果二"
    assert [call.args[0].model for call in factory.call_args_list] == ["one", "two"]
    assert "temperature" not in model.invoke.call_args_list[0].kwargs
    assert model.invoke.call_args.kwargs["temperature"] == 0.2
    assert [m.text for m in model.invoke.call_args.args[0][1:]] == ["结果一", "检查 结果一"]


@pytest.mark.parametrize("value", [0, 0.7, 1.25, 2])
def test_temperature_override_and_reset(client, llm, value):
    data = flow(dict(a="start", b="llm", c="end"), b=dict(temperature=value))
    llm.invoke.return_value = AIMessage(content="ok")
    key = save(client, data)
    saved = client.get(URL + "/" + key).json()
    assert saved["nodes"][1]["temperature"] == value
    assert debug(client, saved).is_success
    assert llm.invoke.call_args.kwargs == {"temperature": value}
    del saved["nodes"][1]["temperature"]
    assert client.put(URL + "/" + key, json=saved).is_success
    reset = client.get(URL + "/" + key).json()
    assert "temperature" not in reset["nodes"][1]
    assert debug(client, reset).is_success
    assert "temperature" not in llm.invoke.call_args.kwargs


@pytest.mark.parametrize("value", [-0.1, 2.01, True])
def test_temperature_invalid(client, value):
    data = flow(dict(a="start", b="llm", c="end"), b=dict(temperature=value))
    assert client.post(URL, json=data).status_code == 422
