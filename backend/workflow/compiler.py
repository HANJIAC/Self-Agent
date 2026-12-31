"""每轮按已校验的连线构造独立 LangGraph。并行分支只合并各自的输出。"""

from operator import or_
from typing import Annotated, TypedDict

from langgraph.graph import END, START, StateGraph

from ..agent.graph import Turn
from .validator import Plan


class Frame(TypedDict):
    turn: Turn
    input: str
    last: str
    values: Annotated[dict[str, str], or_]
    route: str


def choose(frame: Frame):
    return frame["route"]


def compile_flow(plan: Plan, handler):
    graph = StateGraph(Frame)

    # 节点名与状态字段、LangGraph 保留名隔离。
    def key(node_id):
        return "step_" + node_id

    for node in plan.nodes.values():
        graph.add_node(key(node.id), handler(node))
    graph.add_edge(START, key(plan.start))
    for node in plan.nodes.values():
        ports = plan.out[node.id]
        if node.id in plan.branches:
            continue
        if node.kind == "end":
            graph.add_edge(key(node.id), END)
        elif node.kind == "parallel":
            branches = list(ports.values())
            for branch in branches:
                graph.add_edge(key(node.id), key(branch))
            merge = plan.out[branches[0]]["next"]
            graph.add_edge([key(branch) for branch in branches], key(merge))
        elif "yes" in ports:
            graph.add_conditional_edges(key(node.id), choose, {p: key(t) for p, t in ports.items()})
        else:
            graph.add_edge(key(node.id), key(ports["next"]))
    return graph.compile()
