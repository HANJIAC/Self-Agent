from fastapi import APIRouter, UploadFile
from pydantic import Field

from ..config import Schema, Text
from ..services.files import MAX_BYTES, FileInfo, TextEdit, TextFile
from .dependencies import AppServices

router = APIRouter(prefix="/files", tags=["文本工作区"])


class CreateFile(Schema):
    name: Text
    content: str = Field(max_length=MAX_BYTES)


class UpdateFile(Schema):
    version: Text
    content: str = Field(max_length=MAX_BYTES)


@router.get("", summary="列出工作区文件")
def files(svc: AppServices) -> list[FileInfo]:
    return svc.files.list()


@router.post("", status_code=201, summary="创建 UTF-8 文本文件")
def create(body: CreateFile, svc: AppServices) -> TextFile:
    return svc.files.create(body.name, body.content.encode("utf-8"))


@router.post("/upload", status_code=201, summary="从本机上传 TXT 或 Markdown 副本")
def upload(file: UploadFile, svc: AppServices) -> TextFile:
    return svc.files.create(file.filename or "", file.file.read(MAX_BYTES + 1))


@router.post("/apply", summary="确认并应用 Agent 的 file_edit 修改建议")
def apply_edit(body: TextEdit, svc: AppServices) -> TextFile:
    return svc.files.apply(body)


@router.get("/{name}", summary="查看原文及文件版本")
def read(name: str, svc: AppServices) -> TextFile:
    return svc.files.read(name)


@router.put("/{name}", summary="以读取时的版本号保存完整文本")
def update(name: str, body: UpdateFile, svc: AppServices) -> TextFile:
    return svc.files.update(name, body.version, body.content)
