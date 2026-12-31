"""会话显式选择 > 全局默认 > 原生 ReAct。用户流程出错时不切换引擎。"""

from ..agent import graph, models
from ..errors import ServiceError
from ..workflow.executor import Executor


def custom(chat, config, history, bindings, plans, run_id):
    with chat.runs.start(run_id, plans[0].flow.max_steps) as progress:
        try:
            turn = Executor(chat, config, bindings, plans, progress).run(history)
        except ServiceError:
            raise
        except Exception:
            raise ServiceError(502, "工作流执行异常，请检查节点连线和步数限制") from None
        return turn, progress.view()


def dispatch(chat, config, history, bindings, workflow_id, run_id):
    plans = chat.workflows.resolve(workflow_id)
    if plans is None:
        return graph.answer(
            models.chat_model(config), chat.knowledge, chat.workspace, history, bindings
        )
    turn, _ = custom(chat, config, history, bindings, plans, run_id)
    return turn
