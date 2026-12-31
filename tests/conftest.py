"""网络服务以外使用真实组件。每个用例都有独立的存储目录。"""

import smtplib
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from backend.agent import models
from backend.main import create_app


@pytest.fixture(autouse=True)
def block_external_services(monkeypatch):
    def blocked(*args, **kwargs):
        pytest.fail("测试不允许访问外部模型、嵌入服务或 SMTP")

    for target, name in [
        (models, "chat_model"),
        (models, "embeddings"),
        (smtplib, "SMTP"),
        (smtplib, "SMTP_SSL"),
    ]:
        monkeypatch.setattr(target, name, blocked)


@pytest.fixture
def app(tmp_path):
    return create_app(tmp_path)


@pytest.fixture
def client(app):
    with TestClient(app) as http:
        yield http


@pytest.fixture
def services(client):
    return client.app.state.services


@pytest.fixture
def llm(monkeypatch):
    model = Mock()
    model.bind_tools.return_value = model
    monkeypatch.setattr(models, "chat_model", lambda settings: model)
    return model


@pytest.fixture
def fake_vectors(monkeypatch, client):
    client.patch(
        "/api/v1/settings", json={"llm": {"embedding": {"model": "embed", "api_key": "dummy"}}}
    )

    class LocalVectors:
        def embed_query(self, text):
            if "猫" in text:
                return [1.0, 0.0]
            return [0.0, 1.0]

        def embed_documents(self, texts):
            return [self.embed_query(text) for text in texts]

    vectors = LocalVectors()
    monkeypatch.setattr(models, "embeddings", lambda settings: vectors)
    return vectors
