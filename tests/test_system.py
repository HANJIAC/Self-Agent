from unittest.mock import Mock

import httpx
import pytest
import yaml

from backend.agent import models
from backend.agent.models import chat_model, embeddings
from backend.config import LLM, Embedding
from backend.errors import ServiceError
from backend.runtime import database_path

URL = "/api/v1/settings"


def test_database_rename(tmp_path):
    old = tmp_path / "cyberhjc.sqlite3"
    new = tmp_path / "self-agent.sqlite3"
    old.write_bytes(b"previous")
    assert database_path(tmp_path) == new
    assert new.read_bytes() == b"previous"
    old.write_bytes(b"other")
    assert database_path(tmp_path) == new
    assert new.read_bytes() == b"previous"
    assert old.read_bytes() == b"other"


@pytest.mark.asyncio
async def test_health_and_openapi(app):
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost"
        ) as client:
            assert (await client.get("/api/v1/health")).json() == {"status": "ok"}
            spec = (await client.get("/openapi.json")).json()
            assert spec["info"]["title"] == "Self-Agent"
            assert "/api/v1/files/apply" in spec["paths"]
            assert "/api/v1/conversations/{conversation_id}/messages" in spec["paths"]


def test_cors(client):
    for origin in ("http://localhost:5173", "http://127.0.0.1:5173"):
        preflight = client.options(
            URL, headers={"Origin": origin, "Access-Control-Request-Method": "PATCH"}
        )
        assert preflight.headers["access-control-allow-origin"] == origin
    assert (
        client.post(
            "/api/v1/conversations", headers={"Origin": "https://untrusted.example"}
        ).status_code
        == 403
    )
    assert client.get(URL, headers={"host": "untrusted.example"}).status_code == 400


def test_settings_merge_and_mask(client, tmp_path):
    body = {
        "llm": {"api_key": "sensitive", "embedding": {"api_key": "sensitive", "model": "example"}},
        "email": {"password": "sensitive"},
    }
    response = client.patch(URL, json=body)
    assert response.status_code == 200 and "sensitive" not in response.text
    client.patch(URL, json={"llm": {"model": "chat"}})
    result = client.get(URL)
    assert "sensitive" not in result.text
    public = result.json()
    assert public["llm"]["embedding"]["model"] == "example"
    assert public["llm"]["api_key_set"] and public["email"]["password_set"]
    assert yaml.safe_load((tmp_path / "config.yaml").read_bytes())["llm"]["api_key"] == "sensitive"
    response = client.patch(
        URL, json={"llm": {"base_url": "https://new.example", "embedding": {"api_key": ""}}}
    )
    assert not response.json()["llm"]["api_key_set"]
    assert "api_key" not in (tmp_path / "config.yaml").read_text(encoding="utf8")


def test_bad_settings_unchanged(client, tmp_path):
    for body in [
        {"kb": {"persist_directory": ".."}},
        {"kb": {"chunk_size": 10}},
        {"email": {"smtp_port": 65536}},
        {"llm": {"api_key": {"private": "payload"}}},
    ]:
        result = client.patch(URL, json=body)
        assert result.status_code == 422 and "payload" not in result.text
    assert not (tmp_path / "config.yaml").exists()


def test_legacy_config_null_and_invalid_yaml(client, tmp_path):
    path = tmp_path / "config.yaml"
    path.write_text("llm: {base_url: null, embedding: {base_url: null}}")
    assert client.get(URL).json()["llm"]["base_url"] == ""
    path.write_text("llm: [broken")
    result = client.get(URL)
    assert result.status_code == 500 and "broken" not in result.text


def test_model_and_embedding_configuration(monkeypatch):
    # 只替换底层 SDK 类，检查模型工厂传入的参数。
    llm = Mock()
    embed = Mock()
    monkeypatch.setattr(models, "ChatOpenAI", llm)
    monkeypatch.setattr(models, "OpenAIEmbeddings", embed)
    config = LLM(api_key="fake", base_url="https://example.com", embedding=Embedding(model="embed"))
    chat_model(config)
    embeddings(config)
    assert llm.call_args.kwargs["api_key"] == embed.call_args.kwargs["api_key"] == "fake"
    config.embedding = Embedding(base_url="https://other.example", model="embed")
    with pytest.raises(ServiceError):
        embeddings(config)
    config.embedding.api_key = "other"
    embeddings(config)
    assert embed.call_args.kwargs["api_key"] == "other"
    with pytest.raises(ServiceError):
        chat_model(LLM())


def test_switching_provider_clears_inherited_secrets(client):
    client.patch(URL, json={"llm": {"api_key": "dummy", "embedding": {"api_key": "dummy"}}})
    result = client.patch(URL, json={"llm": {"provider": "deepseek"}}).json()
    assert not result["llm"]["api_key_set"]
    assert not result["llm"]["embedding"]["api_key_set"]
    rejected = client.patch(URL, json={"llm": {"base_url": "https://dummy@host.example"}})
    assert rejected.status_code == 422 and "dummy" not in rejected.text
