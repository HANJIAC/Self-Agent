"""提供给模型的工具。模型只能生成草稿，实际发送和调度由用户操作触发。"""

from langchain_core.tools import tool

from ..services.knowledge import Knowledge
from ..services.mail import Mail
from ..services.reminders import Proposal


def make_tools(knowledge: Knowledge):
    @tool(response_format="content_and_artifact")
    def retrieve_knowledge(query: str):
        """检索用户上传的个人知识库，回答文档相关问题前先检索。"""
        hits = knowledge.search(query)
        text = "\n\n---\n\n".join(f"[来源: {hit.source}]\n{hit.content}" for hit in hits)
        return text or "知识库中没有找到相关内容。", hits

    @tool(response_format="content_and_artifact")
    def propose_reminder(task: str, time: str, recipient: str = ""):
        """提出提醒，等待用户确认。time 例如明天下午3点或 2030-01-02 15:30。"""
        row = Proposal(task=task, time=time, recipient=recipient).to_row()
        return f"请用户确认提醒：{task}，{row.scheduled_at}，{recipient or '默认收件人'}", row

    @tool(response_format="content_and_artifact")
    def draft_email(subject: str, body: str, recipient: str = ""):
        """按用户要求拟定邮件，返回待确认的草稿。不会直接投递邮件。"""
        draft = Mail(subject=subject, body=body, recipient=recipient)
        return "已生成邮件草稿，尚未发送，请用户核对后发送。", draft

    return [retrieve_knowledge, propose_reminder, draft_email]
