"""只在内存中解析上传内容，不把用户文件名当成本地路径。"""

from io import BytesIO
from pathlib import PurePosixPath

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter
from pypdf import PdfReader
from pydantic import Field

from ..config import Chunking, Schema, Text
from ..errors import ServiceError

MAX_BYTES = 20 * 1024 * 1024
MAX_FILES = 10
MAX_CONTEXT = 32000


class Attachment(Schema):
    source: Text = Field(max_length=512)
    text: str = Field(min_length=1, max_length=MAX_CONTEXT)
    truncated: bool = False


class ChatUpload(Schema):
    notice: str
    attachments: list[Attachment]


def chat_upload(documents: dict[str, list[Document]], reason: str) -> ChatUpload:
    """只返回提取出的正文，交给当前对话，避免经过工作区或向量库。"""
    attachments = []
    for source, pages in documents.items():
        text = "\n".join(page.page_content for page in pages).strip()
        attachments.append(
            Attachment(source=source, text=text[:MAX_CONTEXT], truncated=len(text) > MAX_CONTEXT)
        )
    return ChatUpload(
        notice=reason + "，文件仅用于当前对话，不会写入向量库。", attachments=attachments
    )


def parse_document(name: str, content: bytes) -> list[Document]:
    source = PurePosixPath(name.replace("\\", "/")).name
    if len(source) > 512:
        raise ServiceError(422, "文件名过长")
    suffix = PurePosixPath(source).suffix.lower()
    if suffix not in {".txt", ".md", ".pdf"}:
        raise ServiceError(415, "仅支持 TXT、Markdown、PDF 文件")
    if not content:
        raise ServiceError(422, "文件为空")
    try:
        if suffix == ".pdf":
            pages = [
                Document(
                    page_content=page.extract_text() or "",
                    metadata={"source": source, "page": index},
                )
                for index, page in enumerate(PdfReader(BytesIO(content)).pages)
            ]
        else:
            pages = [
                Document(page_content=content.decode("utf-8-sig"), metadata={"source": source})
            ]
    except Exception:
        raise ServiceError(422, "文件解析失败，请检查 UTF-8 编码或 PDF 是否损坏、加密") from None
    if not any(page.page_content.strip() for page in pages):
        raise ServiceError(422, "没有可提取的文本，扫描版 PDF 需要先做 OCR")
    return pages


def split_pages(pages: list[Document], settings: Chunking) -> list[Document]:
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=settings.chunk_size,
        chunk_overlap=settings.chunk_overlap,
        separators=["\n\n", "\n", "。", ".", " ", ""],
        add_start_index=True,
    )
    chunks = splitter.split_documents(pages)
    for index, chunk in enumerate(chunks):
        chunk.metadata["chunk_index"] = index
    return chunks


def join_chunks(chunks: list[Document]) -> str:
    """按原始页码、块序恢复正文，并去掉分块重叠。旧库缺失位置时保留全文。"""

    def order(doc):
        return doc.metadata.get("page", 0), doc.metadata.get("chunk_index", 0)

    parts = []
    previous_page = None
    end = 0
    for doc in sorted(chunks, key=order):
        page = doc.metadata.get("page", 0)
        start = doc.metadata.get("start_index", -1)
        if page != previous_page or start < 0:
            end = 0
        if start < 0 or start > end or page != previous_page:
            parts.append("\n")
        overlap = max(0, end - start) if start >= 0 else 0
        parts.append(doc.page_content[overlap:])
        end = start + len(doc.page_content)
        previous_page = page
    return "".join(parts).strip()
