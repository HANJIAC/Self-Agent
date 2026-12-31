"""工作区只开放顶层 UTF-8 文本文件。版本校验和原子替换集中在这里。"""

import codecs
import hashlib
import os
from pathlib import Path, PureWindowsPath
from tempfile import NamedTemporaryFile
from threading import RLock

from pydantic import Field

from ..config import Schema
from ..errors import ServiceError

MAX_BYTES = 256 * 1024


class FileInfo(Schema):
    name: str
    size: int


class TextFile(FileInfo):
    content: str
    version: str


class TextEdit(Schema):
    name: str
    version: str
    old_text: str = Field(max_length=MAX_BYTES)
    new_text: str = Field(max_length=MAX_BYTES)

    def preview(self, content: str) -> str:
        if not content and not self.old_text and self.new_text:
            return self.new_text
        # 模型一般返回 LF，Windows 文件可能使用 CRLF。
        if "\r\n" in content and "\n" not in content.replace("\r\n", ""):
            old = self.old_text.replace("\r\n", "\n").replace("\n", "\r\n")
            new = self.new_text.replace("\r\n", "\n").replace("\n", "\r\n")
        else:
            old, new = self.old_text, self.new_text
        if not old or content.find(old) < 0 or content.find(old) != content.rfind(old):
            raise ServiceError(409, "原文不存在或不唯一，请提供更完整的上下文")
        if old == new:
            raise ServiceError(422, "修改前后的文字相同")
        return content.replace(old, new, 1)


def decode(data: bytes) -> str:
    if len(data) > MAX_BYTES:
        raise ServiceError(413, "文本文件不能超过 256 KiB")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ServiceError(422, "请使用 UTF-8 编码") from None
    if "\x00" in text:
        raise ServiceError(422, "请使用纯文本文件")
    return text


class Workspace:
    def __init__(self, root: Path):
        if root.is_symlink() or root.is_junction():
            raise ServiceError(403, "工作区不能指向外部目录")
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()

    def _path(self, name: str) -> Path:
        if (
            not name
            or len(name) > 200
            or name != name.strip()
            or name.startswith(".")
            or any(c in '<>:"/\\|?*' or ord(c) < 32 for c in name)
            or PureWindowsPath(name).is_reserved()
            or Path(name).suffix.lower() not in {".txt", ".md"}
        ):
            raise ServiceError(422, "只允许工作区内的 .txt 和 .md 文件名，不允许路径")
        path = self.root / name
        if path.is_symlink() or path.is_junction() or path.resolve().parent != self.root:
            raise ServiceError(403, "工作区不允许链接或外部路径")
        if path.exists() and (not path.is_file() or path.stat().st_nlink > 1):
            raise ServiceError(403, "仅可访问普通文件")
        return path

    def list(self) -> list[FileInfo]:
        entries = []
        with self.lock:
            for path in self.root.iterdir():
                try:
                    self._path(path.name)
                    entries.append(FileInfo(name=path.name, size=path.stat().st_size))
                except (ServiceError, FileNotFoundError):
                    continue
        return sorted(entries, key=lambda item: item.name)

    def read(self, name: str) -> TextFile:
        with self.lock:
            path = self._path(name)
            if not path.exists():
                raise ServiceError(404, "文件不存在")
            with path.open("rb") as stream:
                raw = stream.read(MAX_BYTES + 1)
            return TextFile(
                name=name,
                size=len(raw),
                content=decode(raw),
                version=hashlib.sha256(raw).hexdigest(),
            )

    def create(self, name: str, data: bytes) -> TextFile:
        decode(data)
        with self.lock:
            path = self._path(name)
            try:
                with path.open("xb") as stream:
                    stream.write(data)
            except FileExistsError:
                raise ServiceError(409, "文件已存在，请改名或使用更新接口") from None
            return self.read(name)

    def update(self, name: str, version: str, content: str) -> TextFile:
        with self.lock:
            path = self._path(name)
            current = self.read(name)
            if version != current.version:
                raise ServiceError(409, "文件已被修改，请重新读取后再保存")
            with path.open("rb") as src:
                bom = src.read(3) == codecs.BOM_UTF8
            data = content.encode("utf-8-sig" if bom else "utf-8")
            decode(data)
            tmp = NamedTemporaryFile(dir=self.root, delete=False)
            temp_path = Path(tmp.name)
            try:
                with tmp:
                    tmp.write(data)
                os.replace(temp_path, path)
            finally:
                temp_path.unlink(missing_ok=True)
            return self.read(name)

    def apply(self, edit: TextEdit) -> TextFile:
        with self.lock:
            current = self.read(edit.name)
            if current.version != edit.version:
                raise ServiceError(409, "文件已被修改，请重新生成建议")
            return self.update(edit.name, edit.version, edit.preview(current.content))
