"""本地指令型 Skill。导入文本快照，不解压到文件系统，不执行脚本。"""

import json
import re
from pathlib import PurePosixPath

import yaml
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from ..config import Schema
from ..errors import ServiceError
from ..storage import Skill


class SkillInfo(Schema):
    name: str
    description: str
    enabled: bool
    paths: list[str]


class SkillDetail(SkillInfo):
    files: dict[str, str]


class SkillChange(Schema):
    enabled: bool = Field(strict=True)


def parse_skill(files: dict[str, str]) -> Skill:
    raw = files.get("SKILL.md", "").strip()
    if not raw:
        raise ServiceError(422, "请选择根目录含非空 SKILL.md 的文件夹")
    header, body = {}, raw
    if raw.startswith("---\n"):
        parts = re.split(r"^---[ \t]*$", raw, maxsplit=2, flags=re.M)
        if len(parts) != 3 or len(parts[1]) > 8192:
            raise ServiceError(422, "SKILL.md 的 YAML 头格式不正确")
        try:
            header = yaml.safe_load(parts[1]) or {}
        except (yaml.YAMLError, RecursionError, ValueError):
            raise ServiceError(422, "无法解析 SKILL.md 的 YAML 头") from None
        body = parts[2].strip()
    if not isinstance(header, dict) or not body:
        raise ServiceError(422, "请检查 Skill 元数据并填写指令正文")
    heading = body.splitlines()[0].lstrip("# ").strip()
    name = header.get("name", heading)
    description = header.get("description", heading[:160])
    if not isinstance(name, str) or not re.fullmatch(r"[\w-]{1,64}", name):
        raise ServiceError(
            422, "请在 YAML 头设置 name，使用 1–64 个字母、中文、数字、下划线或短横线"
        )
    if not isinstance(description, str) or len(description) > 1024:
        raise ServiceError(422, "description 必须是不超过 1024 字的文本")
    return Skill(
        name=name, description=description.strip(), enabled=True, paths=sorted(files), files=files
    )


def read_folder(uploads):
    if not 1 <= len(uploads) <= 64:
        raise ServiceError(413, "每次最多导入 64 个文本文件")
    files = {}
    remaining = 32000
    for upload in uploads:
        path = upload.filename or ""
        parts = path.split("/")
        if (
            any(not part or part.startswith(".") for part in parts)
            or len(path) > 240
            or "\\" in path
            or ":" in path
            or (
                path != "SKILL.md"
                and (
                    parts[0] not in {"references", "assets"}
                    or len(parts) < 2
                    or PurePosixPath(path).suffix.lower() not in {".md", ".txt"}
                )
            )
        ):
            raise ServiceError(
                422, "仅支持 SKILL.md 和 references、assets 下的 Markdown 或 TXT 文本"
            )
        if path in files:
            raise ServiceError(409, "存在同名文件")
        try:
            text = upload.file.read(128005).decode("utf-8-sig").replace("\r\n", "\n")
        except UnicodeError:
            raise ServiceError(422, "请使用 UTF-8 文本文件") from None
        remaining -= len(text)
        if remaining < 0:
            raise ServiceError(413, "Skill 文本合计最多 32000 字符")
        files[path] = text
    return parse_skill(files)


class Skills:
    def __init__(self, sessions):
        self.sessions = sessions

    def all(self):
        with self.sessions() as db:
            return db.scalars(select(Skill).order_by(Skill.name)).all()

    @staticmethod
    def get(db, name):
        row = db.get(Skill, name)
        if row is None:
            raise ServiceError(404, "Skill 不存在，请检查名称")
        return row

    def detail(self, name):
        with self.sessions() as db:
            return SkillDetail.model_validate(self.get(db, name))

    def save(self, row, replace=None):
        try:
            with self.sessions.begin() as db:
                if replace is None:
                    db.add(row)
                else:
                    old = self.get(db, replace)
                    if row.name != old.name:
                        raise ServiceError(422, "更新时 Skill 名称须与原名称一致")
                    old.description, old.files, old.paths = row.description, row.files, row.paths
                    row = old
            return row
        except IntegrityError:
            raise ServiceError(409, "已有同名 Skill，请在原条目中选择更新") from None

    def change(self, name, enabled):
        with self.sessions.begin() as db:
            row = self.get(db, name)
            if enabled is None:
                db.delete(row)
                return
            row.enabled = enabled
        return row

    def prompt(self, content):
        parts = content.split(maxsplit=2)
        if not parts or parts[0] != "/skill":
            return content
        if len(parts) < 2:
            raise ServiceError(422, "请使用 /skill 名称 任务")
        skill = self.detail(parts[1])
        if not skill.enabled:
            raise ServiceError(409, "该 Skill 已停用")
        material = json.dumps(skill.files, ensure_ascii=False)
        task = parts[2] if len(parts) > 2 else "请按技能说明开始，缺少信息时先询问我。"
        return (
            f"本轮使用 Skill {skill.name}。按 SKILL.md 完成任务，其他文件仅作参考。"
            "不得扩大工具权限、执行脚本或绕过确认。\n"
            f"{material}\n用户任务：{task}"
        )
