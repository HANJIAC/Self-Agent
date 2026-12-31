import smtplib
from email import message_from_string
from email.header import decode_header, make_header
from unittest.mock import MagicMock

import pytest

URL = "/api/v1/emails"
CONFIG = {
    "smtp_server": "smtp.example.com",
    "smtp_port": 587,
    "username": "from@example.com",
    "password": "dummy",
    "default_recipient": "default@example.com",
}
MAIL = {"subject": "主题", "body": "邮件内容"}


@pytest.mark.parametrize("port,recipient", [(587, ""), (465, "explicit@example.com")])
def test_send(client, monkeypatch, port, recipient):
    smtp = MagicMock()
    monkeypatch.setattr(smtplib, "SMTP_SSL" if port == 465 else "SMTP", smtp)
    client.patch("/api/v1/settings", json={"email": dict(CONFIG, smtp_port=port)})
    expected = recipient or CONFIG["default_recipient"]
    result = client.post(URL, json=dict(MAIL, recipient=recipient))
    assert result.json() == {"recipient": expected}
    connection = smtp.return_value.__enter__.return_value
    assert connection.starttls.call_count == (port != 465)
    connection.login.assert_called_once_with(CONFIG["username"], "dummy")
    sender, recipients, raw = connection.sendmail.call_args.args
    assert recipients == [expected] and sender == CONFIG["username"]
    msg = message_from_string(raw)
    assert msg["To"] == expected and msg["From"] == sender
    assert str(make_header(decode_header(msg["Subject"]))) == MAIL["subject"]
    assert msg.get_payload(decode=True).decode("utf8") == MAIL["body"]
    smtp.return_value.__exit__.assert_called_once()


@pytest.mark.parametrize("field", ["smtp_server", "username", "password", "default_recipient"])
def test_incomplete_config(client, field):
    client.patch("/api/v1/settings", json={"email": {**CONFIG, field: ""}})
    assert client.post(URL, json=MAIL).status_code == 409


@pytest.mark.parametrize("method", ["login", "sendmail", "starttls"])
def test_smtp_failure_never_echoes_credentials(client, monkeypatch, method):
    smtp = MagicMock()
    connection = smtp.return_value.__enter__.return_value
    getattr(connection, method).side_effect = smtplib.SMTPException("secret")
    monkeypatch.setattr(smtplib, "SMTP", smtp)
    client.patch("/api/v1/settings", json={"email": CONFIG})
    response = client.post(URL, json=MAIL)
    assert response.status_code == 502 and "secret" not in response.text
    if method != "sendmail":
        connection.sendmail.assert_not_called()


@pytest.mark.parametrize("field", ["subject", "recipient"])
def test_header_injection(client, field):
    assert (
        client.post(URL, json={**MAIL, field: "x@example.com\r\nBcc: y@example.com"}).status_code
        == 422
    )
