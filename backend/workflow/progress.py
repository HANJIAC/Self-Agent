"""仅在内存记录节点名称、耗时和用量。每轮有独立的确认令牌。"""

from contextlib import contextmanager
from threading import Event, Lock
from time import monotonic

from ..errors import ServiceError
from ..storage import new_id


class Progress:
    def __init__(self, limit):
        self.limit = limit
        self.lock = Lock()
        self.events = []
        self.question = None
        self.signal = Event()
        self.deadline = monotonic() + 600
        self.tokens = 0

    def view(self):
        with self.lock:
            return {
                "events": [dict(e) for e in self.events],
                "question": self.question,
                "tokens": self.tokens,
            }

    @contextmanager
    def track(self, node, flow):
        start = monotonic()
        event = {"id": node.id, "label": node.label, "flow": flow, "state": "running"}
        with self.lock:
            if len(self.events) >= self.limit or start >= self.deadline or self.tokens >= 200000:
                raise ServiceError(422, f"「{node.label}」已达到流程步数、时间或用量上限")
            self.events.append(event)
        try:
            yield
        except Exception:
            event["state"] = "failed"
            raise
        else:
            event["state"] = "done"
        finally:
            event["ms"] = round((monotonic() - start) * 1000)

    def confirm(self, text):
        with self.lock:
            self.signal.clear()
            self.question = {"key": new_id(), "text": text}
        try:
            if not self.signal.wait(120) or not self.approved:
                raise ServiceError(403, "工作流未获批准，已停止")
        finally:
            with self.lock:
                self.question = None

    def decide(self, key, approved):
        with self.lock:
            if not self.question or self.question["key"] != key or self.signal.is_set():
                raise ServiceError(409, "确认已失效")
            self.approved = approved
            self.signal.set()


class Runs:
    def __init__(self):
        self.active = {}
        self.lock = Lock()

    @contextmanager
    def start(self, key, limit):
        progress = Progress(limit)
        with self.lock:
            if key in self.active:
                raise ServiceError(409, "该运行 ID 已在使用")
            self.active[key] = progress
        try:
            yield progress
        finally:
            with self.lock:
                self.active.pop(key, None)

    def find(self, key):
        with self.lock:
            return self.active.get(key)
