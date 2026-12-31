"""所有邮件都走同一个 SMTP 适配器。"""

import smtplib
import ssl
from email.mime.text import MIMEText
from typing import Annotated

from pydantic import StringConstraints

from ..config import Address, Email, Schema, Text
from ..errors import ServiceError


class Mail(Schema):
    subject: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=250, pattern=r"^[^\r\n]+$"
        ),
    ]
    body: Text
    recipient: Address = ""


def send_mail(settings: Email, mail: Mail) -> str:
    recipient = mail.recipient or settings.default_recipient
    if not all([settings.smtp_server, settings.username, settings.password, recipient]):
        raise ServiceError(409, "邮件配置不完整，请检查 SMTP、账号、授权码和收件人")
    if any(c in recipient + settings.username for c in "\r\n"):
        raise ServiceError(422, "邮箱地址不能包含换行符")

    message = MIMEText(mail.body, "plain", "utf-8")
    message["Subject"] = mail.subject
    message["From"] = settings.username
    message["To"] = recipient
    tls = ssl.create_default_context()
    try:
        if settings.smtp_port == 465:
            smtp = smtplib.SMTP_SSL(settings.smtp_server, 465, timeout=15, context=tls)
        else:
            smtp = smtplib.SMTP(settings.smtp_server, settings.smtp_port, timeout=15)
        with smtp as connection:
            if settings.smtp_port != 465:
                connection.starttls(context=tls)
            connection.login(settings.username, settings.password)
            connection.sendmail(settings.username, [recipient], message.as_string())
    except (OSError, smtplib.SMTPException, ValueError):
        raise ServiceError(502, "邮件发送失败，请检查 SMTP 地址、授权码和收件人") from None
    return recipient
