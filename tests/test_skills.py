import pytest
from langchain_core.messages import AIMessage

URL = "/api/v1/skills"
DOC = "---\nname: polish\ndescription: 文本润色\n---\n润色以下文字"


def test_skill_lifecycle(client, llm):
    files = [
        ("files", ("SKILL.md", DOC.encode())),
        ("files", ("references/example.txt", b"special-example")),
    ]
    result = client.post(URL, files=files)
    assert result.status_code == 201, result.text
    assert client.get(URL).json() == [result.json()]
    assert client.post(URL, files=files).status_code == 409
    path = URL + "/polish"
    assert client.get(path).json()["files"]["references/example.txt"] == "special-example"
    chats = "/api/v1/conversations"
    messages = chats + "/" + client.post(chats).json()["id"] + "/messages"
    llm.invoke.return_value = AIMessage(content="ok")
    command = {"content": "/skill polish 一段话"}
    assert client.post(messages, json=command).status_code == 200
    prompt = llm.invoke.call_args.args[0][-1].content
    assert "special-example" in prompt and "润色以下文字" in prompt and "一段话" in prompt
    assert "special-example" not in client.get(messages).text
    assert client.post(messages, json={"content": "继续"}).status_code == 200
    assert all("special-example" not in msg.content for msg in llm.invoke.call_args.args[0])
    assert client.patch(path, json={"enabled": False}).status_code == 200
    assert client.post(messages, json=command).status_code == 409
    assert client.put(path, files={"files": ("SKILL.md", b"# different")}).status_code == 422
    updated = client.put(path, files={"files": ("SKILL.md", b"# polish\nnew")})
    assert updated.json()["enabled"] is False
    assert client.get(path).json()["files"] == {"SKILL.md": "# polish\nnew"}
    assert client.patch(path, json={"enabled": True}).json()["enabled"]
    assert client.delete(path).status_code == 204
    assert client.post(messages, json=command).status_code == 404
    assert client.get(URL).json() == []


@pytest.mark.parametrize(
    "path,data,status",
    [
        ("SKILL.md", b"", 422),
        ("SKILL.md", b"---\nname: invalid name\n---\ntext", 422),
        ("SKILL.md", b"\xff", 422),
        ("SKILL.md", b"x" * 32001, 413),
        ("references/../secret.txt", b"private", 422),
        ("scripts/run.py", b"script", 422),
        ("references/notes.md", b"missing", 422),
    ],
)
def test_rejected_skill(client, path, data, status):
    assert client.post(URL, files={"files": (path, data)}).status_code == status
    assert client.get(URL).json() == []
