"""用临时 Chroma 集合和确定性向量验证完整的文档接口。"""

from io import BytesIO
from unittest.mock import Mock

import pytest
from langchain_core.messages import AIMessage
from pypdf import PdfWriter

from backend.config import Chunking
from backend.errors import ServiceError
from backend.services import documents
from backend.services.documents import join_chunks, parse_document, split_pages

URL = "/api/v1/knowledge"
DOCS = URL + "/documents"


@pytest.mark.parametrize("suffix", ["txt", "md", "MD"])
def test_chunk_roundtrip(suffix):
    text = "abcdefghijklmnopqrstuvwxyz"
    docs = parse_document("folder/file." + suffix, text.encode())
    chunks = split_pages(docs, Chunking(chunk_size=10, chunk_overlap=2))
    assert all(
        d.metadata["source"] == "file." + suffix and len(d.page_content) <= 10 for d in chunks
    )
    assert chunks[0].page_content[-2:] == chunks[1].page_content[:2]
    assert join_chunks(list(reversed(chunks))) == text


def test_pdf(monkeypatch):
    page = Mock()
    page.extract_text.return_value = "一页内容"
    monkeypatch.setattr(documents, "PdfReader", Mock(return_value=Mock(pages=[page])))
    doc = parse_document("sample.PDF", b"content")[0]
    assert doc.page_content == "一页内容" and doc.metadata == {"source": "sample.PDF", "page": 0}


def test_blank_pdf():
    buffer = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.write(buffer)
    with pytest.raises(ServiceError, match="没有可提取"):
        parse_document("blank.pdf", buffer.getvalue())


@pytest.mark.parametrize(
    "name,content,code",
    [
        ("empty.txt", b"", 422),
        ("abc.docx", b"word", 415),
        ("a.pdf", b"bad", 422),
        ("a.txt", b"\xff", 422),
        ("blank.md", b"  ", 422),
    ],
)
def test_parse_rejections(client, name, content, code):
    result = client.post(DOCS, files={"files": (name, content)})
    assert result.status_code == code


def test_upload_duplicate_limits_and_invalid_batch(client):
    multiple = [("files", ("a.txt", b"one"))] * 2
    assert client.post(DOCS, files=multiple).status_code == 409
    assert client.post(DOCS, files=multiple * 6).status_code == 413
    assert client.post(DOCS, files=[multiple[0], ("files", ("b.exe", b"bad"))]).status_code == 415
    assert client.app.state.services.knowledge.client is None


def test_index_search_summary_and_clear(client, services, fake_vectors, llm):
    assert client.post(URL + "/search", json={"query": "猫"}).json() == []
    result = client.post(
        DOCS,
        files=[("files", ("pet.txt", "猫的生活习性".encode())), ("files", ("work.md", b"review"))],
    )
    assert result.status_code == 201, result.text
    assert client.get(DOCS).json() == result.json()
    assert client.post(DOCS, files={"files": ("pet.txt", b"again")}).status_code == 409
    hits = client.post(URL + "/search", json={"query": "猫", "limit": 1}).json()
    assert hits == [{"source": "pet.txt", "content": "猫的生活习性", "page": None}]
    llm.invoke.return_value = AIMessage(content="小结")
    assert client.post(URL + "/summary", json={"source": "pet.txt"}).json()["summary"] == "小结"
    assert llm.invoke.call_args.args[0][-1].content == "猫的生活习性"
    assert client.delete(DOCS, params={"source": "pet.txt"}).status_code == 204
    assert client.delete(DOCS, params={"source": "pet.txt"}).status_code == 404
    assert client.post(URL + "/summary", json={"source": "pet.txt"}).status_code == 404
    svc = services.knowledge
    svc.client.create_collection("unrelated", embedding_function=None)
    assert client.delete(URL).status_code == 400
    assert len(client.get(DOCS).json()) == 1
    assert client.delete(URL + "?confirm=true").status_code == 204
    assert client.get(DOCS).json() == []
    assert svc.client.get_collection("unrelated", embedding_function=None).count() == 0


def test_failed_embedding_is_not_indexed(client, fake_vectors):
    fake_vectors.embed_documents = Mock(side_effect=RuntimeError("private"))
    result = client.post(DOCS, files={"files": ("one.txt", b"text")})
    assert result.status_code == 200 and "private" not in result.text
    assert "嵌入服务不可用" in result.json()["notice"]
    assert result.json()["attachments"][0]["text"] == "text"
    assert client.get(DOCS).json() == []


@pytest.mark.parametrize(
    "embedding", [{}, {"model": " "}, {"model": "embed", "base_url": "https://different.test/v1"}]
)
def test_chat_only_upload_without_embedding(client, services, llm, embedding):
    settings = client.patch(
        "/api/v1/settings", json={"llm": {"api_key": "dummy", "embedding": embedding}}
    )
    assert not settings.json()["llm"]["embedding_configured"]
    result = client.post(
        DOCS,
        files=[("files", ("a.txt", b"first document")), ("files", ("b.md", b"second document"))],
    )
    assert result.status_code == 200
    assert "不会写入向量库" in result.json()["notice"]
    assert services.knowledge.client is None
    assert client.get("/api/v1/files").json() == []
    llm.invoke.assert_not_called()
    llm.invoke.return_value = AIMessage(content="ok")
    chats = "/api/v1/conversations"
    path = chats + "/" + client.post(chats).json()["id"] + "/messages"
    result = client.post(
        path, json={"content": "读取附件", "attachments": result.json()["attachments"]}
    )
    assert result.status_code == 200
    prompt = llm.invoke.call_args.args[0][-1].content
    assert "first document" in prompt and "second document" in prompt and "读取附件" in prompt
    assert "first document" not in client.get(path).text
    assert client.post(path, json={"content": "下一轮"}).status_code == 200
    assert all("first document" not in msg.content for msg in llm.invoke.call_args.args[0])


def test_context_only_even_with_embedding(client, services, fake_vectors, monkeypatch):
    page = Mock()
    page.extract_text.return_value = "PDF page"
    monkeypatch.setattr(documents, "PdfReader", Mock(return_value=Mock(pages=[page])))
    files = [("files", ("report.pdf", b"pdf")), ("files", ("long.txt", b"x" * 35000))]
    result = client.post(DOCS + "?context_only=true", files=files)
    pdf, long = result.json()["attachments"]
    assert pdf == {"source": "report.pdf", "text": "PDF page", "truncated": False}
    assert long["truncated"] and len(long["text"]) == 32000
    assert services.knowledge.client is None
    chats = "/api/v1/conversations"
    path = chats + "/" + client.post(chats).json()["id"] + "/messages"
    assert (
        client.post(path, json={"content": "test", "attachments": [pdf, long]}).status_code == 413
    )
    assert client.post(path, json={"content": "test", "attachments": [pdf] * 11}).status_code == 422


def test_disable_embeddings_does_not_change_saved_index(client, fake_vectors):
    assert client.post(DOCS, files={"files": ("indexed.md", b"test")}).status_code == 201
    before = client.get(DOCS).json()
    settings = client.patch("/api/v1/settings", json={"llm": {"embedding": {"model": ""}}})
    assert not settings.json()["llm"]["embedding_configured"]
    assert client.post(DOCS, files={"files": ("temporary.md", b"test")}).status_code == 200
    assert client.get(DOCS).json() == before
