"""工作流版本 1：保存即成为可选流程，启用需显式修改全局默认值。"""

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from ..errors import ServiceError
from ..storage import Workflow, WorkflowDefault
from .schema import Definition
from .validator import Plan, require


class Workflows:
    def __init__(self, sessions):
        self.sessions = sessions

    @staticmethod
    def get(db, key):
        row = db.get(Workflow, key)
        if row is None:
            raise ServiceError(404, "工作流不存在，请重新选择")
        return row

    def catalog(self):
        with self.sessions() as db:
            default = db.get(WorkflowDefault, 1)
            return {
                "enabled": bool(default and default.enabled),
                "default_id": default.workflow_id if default else None,
                "items": [
                    {
                        "id": row.id,
                        "name": row.name,
                        "updated_at": row.updated_at,
                        "count": len(row.definition["nodes"]),
                    }
                    for row in db.scalars(select(Workflow).order_by(Workflow.updated_at.desc()))
                ],
            }

    def read(self, key):
        with self.sessions() as db:
            return Definition(**self.get(db, key).definition).model_dump(exclude_none=True)

    @staticmethod
    def activate(db, key):
        current = db.get(WorkflowDefault, 1)
        if not current or not current.enabled:
            raise ServiceError(409, "请在设置中开启自定义工作流")
        current.workflow_id = key

    def enable(self, enabled):
        with self.sessions.begin() as db:
            current = db.get(WorkflowDefault, 1)
            if current:
                current.enabled = enabled
            else:
                db.add(WorkflowDefault(id=1, enabled=enabled))

    def set_default(self, key):
        with self.sessions.begin() as db:
            if key is not None:
                self.get(db, key)
            self.activate(db, key)

    def plan(self, db, definition, key=None):
        plans = {}

        def visit(flow, stack):
            require(len(stack) <= 5, "子工作流嵌套过深")
            require(len(plans) < 32, "子工作流数量过多")
            plan = Plan(flow)
            for node in flow.nodes:
                if node.kind == "subflow":
                    require(node.ref not in stack, "子工作流不能循环引用")
                    if node.ref not in plans:
                        sub = self.get(db, node.ref)
                        plans[node.ref] = visit(Definition(**sub.definition), stack + [node.ref])
            return plan

        root = visit(definition, [key])
        return root, plans

    def resolve(self, key):
        if key == "react":
            return None
        with self.sessions() as db:
            default = db.get(WorkflowDefault, 1)
            if not default or not default.enabled:
                if key is not None:
                    raise ServiceError(409, "自定义工作流已关闭，请刷新或在设置中重新开启")
                return None
            if key is None:
                if default.workflow_id is None:
                    return None
                key = default.workflow_id
            return self.plan(db, Definition(**self.get(db, key).definition), key)

    def validate(self, flow, key=None, debug=False):
        with self.sessions() as db:
            if debug:
                default = db.get(WorkflowDefault, 1)
                if not default or not default.enabled:
                    raise ServiceError(409, "请在设置中开启自定义工作流")
            return self.plan(db, flow, key)

    def save(self, flow, key=None, activate=False):
        try:
            with self.sessions.begin() as db:
                self.plan(db, flow, key)
                row = self.get(db, key) if key else Workflow()
                row.name = flow.name
                row.definition = flow.model_dump(exclude_defaults=True)
                db.add(row)
                db.flush()
                if activate:
                    self.activate(db, row.id)
            return {"id": row.id}
        except IntegrityError:
            raise ServiceError(409, "已有同名工作流，请更换名称") from None

    def delete(self, key):
        with self.sessions.begin() as db:
            row = self.get(db, key)
            default = db.get(WorkflowDefault, 1)
            if default and default.workflow_id == key:
                raise ServiceError(409, "请先切换全局默认工作流")
            for other in db.scalars(select(Workflow)):
                if any(
                    n["kind"] == "subflow" and n.get("ref") == key
                    for n in other.definition["nodes"]
                ):
                    raise ServiceError(409, f"「{other.name}」仍引用此工作流")
            db.delete(row)
