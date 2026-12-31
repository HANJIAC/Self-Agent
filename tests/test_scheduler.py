from datetime import datetime, timedelta
from threading import Event
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from backend.errors import ServiceError
from backend.services import reminders
from backend.storage import Reminder

URL = "/api/v1/reminders"


def propose(client, time="明天10点"):
    r = client.post(URL, json={"task": "开会", "time": time})
    assert r.status_code == 201
    row = r.json()
    assert row["status"] == "pending"
    return row["id"]


def confirm(client, rid):
    return client.post(f"{URL}/{rid}/confirm")


def test_propose_confirm_cancel_and_missing(client, services):
    assert client.post(URL, json={"task": "开会", "time": "错误"}).status_code == 422
    assert confirm(client, "missing").status_code == 404
    assert client.delete(URL + "/missing").status_code == 404
    a, b = propose(client), propose(client, "后天10点")
    assert not services.reminders.scheduler.get_jobs()
    assert confirm(client, a).json()["status"] == "scheduled"
    assert confirm(client, a).status_code == 409
    assert client.post(f"{URL}/{a}/read").status_code == 409
    assert services.reminders.scheduler.get_job(a) is not None
    assert client.delete(f"{URL}/{a}").json()["status"] == "cancelled"
    assert services.reminders.scheduler.get_job(a) is None
    services.reminders.fire(a)
    assert client.get(URL + "?unread=true").json() == []
    assert [r["id"] for r in client.get(URL + "?status=pending").json()] == [b]
    assert client.delete(f"{URL}/{b}").status_code == 200
    assert confirm(client, b).status_code == 409


def test_expired_proposal_and_scheduling_failure(client, services, monkeypatch):
    rid = propose(client)
    with services.reminders.sessions.begin() as db:
        db.get(Reminder, rid).scheduled_at = datetime.now() - timedelta(minutes=10)
    assert confirm(client, rid).status_code == 409
    rid = propose(client)
    monkeypatch.setattr(services.reminders.scheduler, "add_job", Mock(side_effect=RuntimeError()))
    with pytest.raises(RuntimeError):
        services.reminders.confirm(rid)
    assert all(row.status == "pending" for row in services.reminders.list())


@pytest.mark.parametrize("outcome,expected", [(None, "sent"), (409, "skipped"), (502, "failed")])
def test_fire_once_and_read(client, services, monkeypatch, outcome, expected):
    send = Mock(side_effect=ServiceError(outcome, "发送异常") if outcome else None)
    monkeypatch.setattr(reminders, "send_mail", send)
    rid = propose(client)
    confirm(client, rid)
    services.reminders.fire(rid)
    services.reminders.fire(rid)
    send.assert_called_once()
    assert send.call_args.args[1].subject == "⏰ 提醒：开会"
    rows = client.get(URL + "?unread=true").json()
    assert len(rows) == 1 and rows[0]["delivery"] == expected
    assert rows[0]["triggered_at"] and rows[0]["status"] == "triggered"
    assert client.delete(f"{URL}/{rid}").status_code == 409
    assert client.post(f"{URL}/{rid}/read").json()["read_at"]
    assert not client.get(URL + "?unread=true").json()


def test_restart_recovers_due_job_once(app, monkeypatch):
    sent = Event()
    send = Mock(side_effect=lambda *_: sent.set())
    monkeypatch.setattr(reminders, "send_mail", send)
    with TestClient(app) as client:
        pending, future, overdue = propose(client), propose(client), propose(client)
        confirm(client, future)
        confirm(client, overdue)
        with app.state.services.reminders.sessions.begin() as db:
            db.get(Reminder, overdue).scheduled_at = datetime.now() - timedelta(hours=1)
    with TestClient(app):
        scheduler = app.state.services.reminders.scheduler
        assert sent.wait(timeout=5)
        assert scheduler.get_job(future)
        assert not scheduler.get_job(pending)
    with TestClient(app) as client:
        assert client.get(URL + "?unread=true").json()[0]["delivery"] == "sent"
    send.assert_called_once()
