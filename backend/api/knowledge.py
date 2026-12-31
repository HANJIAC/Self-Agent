from fastapi import APIRouter, Query, Response, UploadFile
from pydantic import Field

from ..config import Schema, Text
from ..errors import ServiceError
from ..services.documents import MAX_BYTES, MAX_FILES, ChatUpload
from ..services.knowledge import DocumentInfo, Hit
from .dependencies import AppServices

router = APIRouter(prefix="/knowledge", tags=["知识库"])


class Search(Schema):
    query: Text = Field(max_length=8000)
    limit: int = Field(4, ge=1, le=20)


class Source(Schema):
    source: Text


class Summary(Source):
    summary: str


@router.get("/documents", summary="列出知识库中的来源和块数")
def documents(svc: AppServices) -> list[DocumentInfo]:
    return svc.knowledge.documents()


@router.post(
    "/documents",
    status_code=201,
    summary="上传并索引文档，无嵌入服务时返回聊天附件",
    responses={200: {"model": ChatUpload}},
)
def ingest(
    files: list[UploadFile], svc: AppServices, response: Response, context_only: bool = False
) -> list[DocumentInfo] | ChatUpload:
    if len(files) > MAX_FILES:
        raise ServiceError(413, "每次最多上传 10 个文件")
    batch = []
    remaining = MAX_BYTES
    for file in files:
        content = file.file.read(remaining + 1)
        remaining -= len(content)
        if remaining < 0:
            raise ServiceError(413, "每批文件合计不能超过 20 MiB")
        batch.append((file.filename or "", content))
    result = svc.knowledge.ingest(batch, context_only=context_only)
    if isinstance(result, ChatUpload):
        response.status_code = 200
    return result


@router.post("/search", summary="按语义检索相关片段")
def search(body: Search, svc: AppServices) -> list[Hit]:
    return svc.knowledge.search(body.query, body.limit)


@router.post("/summary", summary="总结指定来源的全部文本块")
def summary(body: Source, svc: AppServices) -> Summary:
    return Summary(source=body.source, summary=svc.knowledge.summarize(body.source))


@router.delete("/documents", status_code=204, summary="按文件名移除文档索引")
def remove(source: Text, svc: AppServices):
    svc.knowledge.remove(source)


@router.delete("", status_code=204, summary="清空当前知识库，须传 confirm=true")
def clear(svc: AppServices, confirm: bool = Query(False)):
    if not confirm:
        raise ServiceError(400, "清空知识库需要 confirm=true")
    svc.knowledge.clear()
