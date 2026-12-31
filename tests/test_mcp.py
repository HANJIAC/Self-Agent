import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest
from langchain_core.messages import AIMessage

from backend.mcp import client as transport

BASE = "/api/v1/mcp"
URL = BASE + "/servers"
LOCAL = {
    "name": "local",
    "transport": "stdio",
    "command": sys.executable,
    "args": ["-B", str(Path(__file__).with_name("mcp_echo.py"))],
    "env": {"DEMO_KEY": "private-value"},
}
REMOTE = {
    "name": "remote",
    "transport": "http",
    "url": "https://example.test/mcp",
    "headers": {"Authorization": "Bearer private-value"},
}


def add(client, config):
    response = client.post(URL, json=config)
    assert response.status_code == 201, response.text
    assert "private-value" not in response.text
    row = response.json()
    return URL + "/" + row["id"], {"confirmed": True, "revision": row["revision"]}


def test_import_edit_and_remove(client, services):
    body = {
        "mcpServers": {
            "one": {"command": "python", "args": ["demo.py"]},
            "two": {"type": "streamable-http", "url": REMOTE["url"], "headers": REMOTE["headers"]},
        }
    }
    result = client.post(BASE + "/import", json=body)
    assert result.status_code == 201 and "private-value" not in result.text
    assert not services.mcp.connections
    assert client.post(BASE + "/import", json=body).status_code == 409
    assert len(client.get(URL).json()) == 2
    path = URL + "/" + result.json()[1]["id"]
    patch = {"name": "edited", "transport": "http", "url": REMOTE["url"]}
    assert client.patch(path, json=patch).json()["header_keys"] == ["Authorization"]
    patch["url"] = "https://different.test/mcp"
    assert client.patch(path, json=patch).json()["header_keys"] == []
    assert client.delete(path).status_code == 204
    assert client.delete(path).status_code == 404


@pytest.mark.parametrize(
    "url",
    [
        "file:///bad",
        "https://secret@test/",
        "http://external.test",
        "https://example.test/?secret=private-value",
    ],
)
def test_invalid_address(client, url):
    response = client.post(URL, json={**REMOTE, "url": url})
    assert response.status_code == 422 and "private-value" not in response.text


def test_stdio_lifecycle(client):
    path, approval = add(client, LOCAL)
    assert client.post(path + "/connect", json={**approval, "confirmed": False}).status_code == 409
    assert client.post(path + "/test", json=approval).json() == {"count": 1}
    assert not client.get(URL).json()[0]["connected"]
    assert client.post(path + "/connect", json=approval).status_code == 200
    assert client.get(path + "/tools").json()[0]["name"] == "echo"
    assert client.patch(path + "/tools", json={"allowed": ["bad"]}).status_code == 409
    assert client.patch(path, json=LOCAL).status_code == 409
    assert client.post(path + "/disconnect").status_code == 204
    assert client.patch(path, json=LOCAL).status_code == 200
    assert client.post(path + "/connect", json=approval).status_code == 409


@pytest.mark.parametrize("approve", [True, False])
@pytest.mark.parametrize("custom", [True, False])
def test_chat_requires_authorization_and_confirmation(client, llm, approve, custom):
    path, approval = add(client, LOCAL)
    assert client.post(path + "/connect", json=approval).status_code == 200
    chats = "/api/v1/conversations"
    chat = client.post(chats).json()["id"]
    target = chats + "/" + chat + "/messages"
    body = {"content": "test", "mcp_servers": [path.split("/")[-1]]}
    assert client.post(target, json=body).status_code == 409
    assert client.patch(path + "/tools", json={"allowed": ["echo"]}).status_code == 200

    if custom:
        alias = client.get(path + "/tools").json()[0]["alias"]
        flows = "/api/v1/workflows"
        assert client.put(flows + "/enabled", json={"enabled": True}).is_success
        data = {
            "name": "直接调用",
            "nodes": [
                {"id": "a", "kind": "start", "label": "开始"},
                {
                    "id": "b",
                    "kind": "mcp",
                    "label": "回声",
                    "ref": alias,
                    "arguments": {"text": "{{ start.input }}"},
                },
                {"id": "c", "kind": "end", "label": "结束"},
            ],
            "edges": [{"source": "a", "target": "b"}, {"source": "b", "target": "c"}],
        }
        body["workflow_id"] = client.post(flows, json=data).json()["id"]

    def answer(history):
        if history[-1].type == "tool":
            return AIMessage(content=history[-1].content)
        alias = llm.bind_tools.call_args.args[0][-1]["function"]["name"]
        return AIMessage(
            content="", tool_calls=[{"id": "first", "name": alias, "args": {"text": "test"}}]
        )

    llm.invoke.side_effect = answer
    with ThreadPoolExecutor() as pool:
        future = pool.submit(client.post, target, json=body)
        for _ in range(100):
            pending = client.get(BASE + "/pending/" + chat).json()
            if pending or future.done():
                break
            time.sleep(0.03)
        assert pending and pending[0]["tool"] == "echo"
        decision = BASE + "/decisions/" + pending[0]["id"]
        assert (
            client.post(decision, json={"conversation_id": "wrong", "approved": True}).status_code
            == 409
        )
        assert (
            client.post(decision, json={"conversation_id": chat, "approved": approve}).status_code
            == 204
        )
        result = future.result(timeout=8)
        if custom and not approve:
            assert result.status_code == 403 and client.get(target).json() == []
        else:
            reply = result.json()["assistant"]["content"]
            assert ("echo: test" if approve else "未获用户批准") in reply
    assert client.get(BASE + "/pending/" + chat).json() == []
    llm.invoke.side_effect = None
    llm.invoke.return_value = AIMessage(content="ok")
    client.post(target, json={"content": "normal"})
    assert all(not isinstance(t, dict) for t in llm.bind_tools.call_args.args[0])


@pytest.mark.parametrize("stream", [False, True])
def test_streamable_http(client, monkeypatch, stream):
    seen = []

    def respond(request):
        assert request.headers["Authorization"] == "Bearer private-value"
        if request.method != "POST":
            return httpx.Response(405)
        data = json.loads(request.content)
        seen.append(data["method"])
        if "id" not in data:
            return httpx.Response(202)
        result = (
            {
                "protocolVersion": data["params"]["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "demo", "version": "1"},
            }
            if data["method"] == "initialize"
            else {"tools": []}
        )
        envelope = {"jsonrpc": "2.0", "id": data["id"], "result": result}
        if stream:
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                text="event: message\ndata: " + json.dumps(envelope) + "\n\n",
            )
        return httpx.Response(200, json=envelope)

    original = httpx.AsyncClient
    monkeypatch.setattr(
        transport.httpx,
        "AsyncClient",
        lambda **kw: original(transport=httpx.MockTransport(respond), **kw),
    )
    path, approval = add(client, REMOTE)
    assert client.post(path + "/test", json=approval).json() == {"count": 0}
    assert "tools/list" in seen


def test_import_is_atomic_and_arguments_are_public(client):
    response = client.post(
        BASE + "/import",
        json={
            "mcpServers": {
                "safe": {"command": "python"},
                "invalid": {"command": "python", "args": ["--api-key", "private-value"]},
            }
        },
    )
    assert response.status_code == 422 and "private-value" not in response.text
    assert client.get(URL).json() == []


def test_shutdown_and_restart(app):
    from fastapi.testclient import TestClient

    with TestClient(app) as http:
        path, approval = add(http, LOCAL)
        assert http.post(path + "/connect", json=approval).is_success
        assert http.patch(path + "/tools", json={"allowed": ["echo"]}).is_success
        conn = next(iter(app.state.services.mcp.connections.values()))
    assert conn.task.done() and conn.session is None
    with TestClient(app) as http:
        row = http.get(URL).json()[0]
        assert not row["connected"] and row["allowed"] == ["echo"]
        assert not app.state.services.mcp.connections


def test_process_exits_before_handshake(client, services):
    path, approval = add(client, {**LOCAL, "args": ["-B", "-c", "pass"]})
    result = client.post(path + "/connect", json=approval)
    assert result.status_code == 502 and "private-value" not in result.text
    assert not services.mcp.connections
    assert not client.get(URL).json()[0]["connected"]
