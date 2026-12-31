"""真实 OpenAI 适配器、LangGraph 和文件落盘，只替换 HTTP 传输层。"""

import json

import httpx
from langchain_openai import ChatOpenAI

from backend.agent import models


def test_openai_tool_roundtrip(client, monkeypatch, tmp_path):
    seen = []

    def transport(request):
        payload = json.loads(request.content)
        seen.append(payload)
        tool_calls = [
            ("read_text_file", {"name": "test.txt"}),
            ("edit_text_file", {"name": "test.txt", "old_text": "yesterday", "new_text": "today"}),
        ]
        message = {"role": "assistant", "content": "Updated draft"}
        if len(seen) <= len(tool_calls):
            name, args = tool_calls[len(seen) - 1]
            message.update(
                content=None,
                tool_calls=[
                    {
                        "id": f"call_{len(seen)}",
                        "type": "function",
                        "function": {"name": name, "arguments": json.dumps(args)},
                    }
                ],
            )
        return httpx.Response(
            200,
            json={
                "id": "local",
                "model": "offline",
                "created": 1,
                "object": "chat.completion",
                "choices": [
                    {
                        "index": 0,
                        "message": message,
                        "finish_reason": "tool_calls" if message.get("tool_calls") else "stop",
                    }
                ],
            },
        )

    with httpx.Client(transport=httpx.MockTransport(transport)) as http:
        model = ChatOpenAI(api_key="offline", model="offline", http_client=http, max_retries=0)
        monkeypatch.setattr(models, "chat_model", lambda cfg: model)
        client.post(
            "/api/v1/files", json={"name": "test.txt", "content": "yesterday!"}
        ).raise_for_status()
        cid = client.post("/api/v1/conversations").json()["id"]
        response = client.post(
            f"/api/v1/conversations/{cid}/messages",
            json={"content": "Change yesterday to today", "editable_file": "test.txt"},
        )
    assert response.status_code == 200, response.text
    assert response.json()["assistant"]["edit_applied"]
    assert (tmp_path / "workspace/test.txt").read_text() == "today!"
    assert len(seen) == 3
    assert {"read_text_file", "edit_text_file"} <= {t["function"]["name"] for t in seen[0]["tools"]}
    assert seen[1]["messages"][-1]["tool_call_id"] == "call_1"
    assert "yesterday!" in seen[1]["messages"][-1]["content"]
    assert seen[2]["messages"][-1]["tool_call_id"] == "call_2"
