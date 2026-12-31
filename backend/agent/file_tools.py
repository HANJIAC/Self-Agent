"""每轮对话单独记录读过的版本，模型不能自行指定版本号或扩大写权限。"""

from langchain_core.tools import tool

from ..errors import ServiceError
from ..services.files import TextEdit, TextFile, Workspace


def file_tools(workspace: Workspace):
    snapshots: dict[str, TextFile] = {}
    proposed = False

    @tool
    def list_text_files() -> str:
        """列出工作区中可以查看的 TXT、Markdown 文本文件。"""
        return (
            "\n".join(f"{item.name} ({item.size} 字节)" for item in workspace.list())
            or "工作区为空"
        )

    @tool(response_format="content_and_artifact")
    def read_text_file(name: str, offset: int = 0):
        """读取文件原文。offset 为字符偏移，每次最多 12000 个字符。"""
        file = workspace.read(name)
        if not 0 <= offset <= len(file.content):
            raise ServiceError(422, "读取位置超出文本范围")
        snapshots[name] = file
        end = min(offset + 12000, len(file.content))
        return (
            f"{name} [{offset}:{end}] 共 {len(file.content)} 字符\n{file.content[offset:end]}",
            name,
        )

    @tool(response_format="content_and_artifact")
    def edit_text_file(name: str, old_text: str, new_text: str):
        """先读取文件，再用 new_text 替换唯一匹配的原文 old_text。空文件用空串作原文。每轮最多一处编辑。"""
        nonlocal proposed
        if proposed:
            raise ServiceError(409, "本轮已生成编辑，请下一轮再提交")
        if name not in snapshots:
            raise ServiceError(409, "请先调用 read_text_file 查看原文")
        file = snapshots[name]
        edit = TextEdit(name=name, version=file.version, old_text=old_text, new_text=new_text)
        edit.preview(file.content)
        proposed = True
        return "修改建议已生成。请简述改动，是否已写入以接口返回的状态为准。", edit

    return [list_text_files, read_text_file, edit_text_file]
