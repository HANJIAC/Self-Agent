"""模型发现、可用列表及按轮选择。所有上游请求都经过模拟传输。"""

from unittest.mock import Mock

import httpx
import pytest
from langchain_core.messages import AIMessage

from backend.agent import catalog, models
from backend.config import Settings

SETTINGS = "/api/v1/settings"
DISCOVERY = SETTINGS + "/models"
BASE = "https://example.test/v1"


@pytest.fixture
def upstream(client, monkeypatch):
    real_client = httpx.Client
    handler = Mock()
    monkeypatch.setattr(
        catalog.httpx,
        "Client",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )
    return handler


def test_discovery_reads_all_pages_without_saving(client, upstream):
    before = client.get(SETTINGS).json()
    upstream.side_effect = [
        httpx.Response(
            200,
            json={
                "data": [{"id": "beta"}, {"id": "alpha"}, {"id": ""}, {}],
                "has_more": True,
                "last_id": "alpha",
            },
        ),
        httpx.Response(200, json={"data": [{"id": "beta"}, {"id": "embed"}]}),
    ]
    response = client.post(DISCOVERY, json={"base_url": BASE + "/", "api_key": "preview-secret"})
    assert response.json() == ["alpha", "beta", "embed"]
    requests = [call.args[0] for call in upstream.call_args_list]
    assert [str(req.url) for req in requests] == [BASE + "/models", BASE + "/models?after=alpha"]
    assert all(req.headers["authorization"] == "Bearer preview-secret" for req in requests)
    assert client.get(SETTINGS).json() == before


def test_discovery_key_stays_on_saved_endpoint(client, upstream):
    client.patch(SETTINGS, json={"llm": {"provider": "deepseek", "api_key": "saved-secret"}})
    assert client.post(DISCOVERY, json={"base_url": BASE}).status_code == 422
    assert client.post(DISCOVERY, json={"provider": "qwen"}).status_code == 422
    upstream.assert_not_called()
    upstream.return_value = httpx.Response(200, json={"data": []})
    assert client.post(DISCOVERY, json={"provider": "deepseek"}).json() == []
    assert upstream.call_args.args[0].headers["authorization"] == "Bearer saved-secret"


@pytest.mark.parametrize(
    "response,status",
    [
        (httpx.Response(401, text="sensitive"), 502),
        (httpx.Response(404), 502),
        (httpx.Response(302, headers={"location": BASE + "/redirect"}), 502),
        (httpx.Response(200, json={"bad": "sensitive"}), 502),
        (httpx.Response(200, json={"data": [], "has_more": True}), 502),
        (httpx.Response(200, text="not-json"), 502),
        (httpx.ReadTimeout("sensitive"), 504),
    ],
)
def test_discovery_errors_do_not_expose_secrets(client, upstream, response, status):
    upstream.side_effect = [response]
    result = client.post(DISCOVERY, json={"base_url": BASE, "api_key": "sensitive"})
    assert result.status_code == status
    assert "sensitive" not in result.text
    upstream.assert_called_once()


def test_legacy_and_enabled_models(client):
    assert Settings(llm={"model": "existing"}).llm.enabled_models == ["existing"]
    response = client.patch(SETTINGS, json={"llm": {"enabled_models": ["b", "a", "b"]}})
    assert response.json()["llm"]["model"] == "b"
    assert client.patch(SETTINGS, json={"llm": {"enabled_models": []}}).status_code == 422
    assert client.get(SETTINGS).json()["llm"]["enabled_models"] == ["b", "a"]
    assert client.patch(SETTINGS, json={"llm": {"model": "a"}}).json()["llm"]["model"] == "a"


def test_model_override_is_validated_and_does_not_change_default(client, llm, monkeypatch):
    factory = Mock(return_value=llm)
    monkeypatch.setattr(models, "chat_model", factory)
    llm.invoke.return_value = AIMessage(content="ok")
    client.patch(SETTINGS, json={"llm": {"model": "main", "enabled_models": ["other", "main"]}})
    chats = "/api/v1/conversations"
    path = chats + "/" + client.post(chats).json()["id"] + "/messages"
    assert client.post(path, json={"content": "test", "model": "disabled"}).status_code == 422
    factory.assert_not_called()
    assert client.get(path).json() == []
    assert client.post(path, json={"content": "test", "model": "other"}).status_code == 200
    assert client.post(path, json={"content": "test"}).status_code == 200
    assert [call.args[0].model for call in factory.call_args_list] == ["other", "main"]
    assert client.get(SETTINGS).json()["llm"]["model"] == "main"
