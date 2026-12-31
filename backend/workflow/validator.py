"""预先校验控制流，避免在执行了外部工具后才发现结构错误。"""

import re
from collections import defaultdict

from ..errors import ServiceError
from .schema import Definition

VARIABLE = re.compile(r"\{\{\s*([a-zA-Z][a-zA-Z0-9_-]*)\.(input|output)\s*\}\}")
BUILTINS = {
    "read_text_file",
    "edit_text_file",
    "list_text_files",
    "retrieve_knowledge",
    "draft_email",
    "propose_reminder",
    "mcp",
}


def require(ok, detail):
    if not ok:
        raise ServiceError(422, detail)


def reachable(start, links):
    seen, stack = set(), [start]
    while stack:
        key = stack.pop()
        if key not in seen:
            seen.add(key)
            stack.extend(links[key])
    return seen


class Plan:
    def __init__(self, flow: Definition):
        self.flow = flow
        self.nodes = {n.id: n for n in flow.nodes}
        require(len(self.nodes) == len(flow.nodes), "节点 ID 重复")
        self.start, self.end = self.single("start", "开始"), self.single("end", "结束")
        self.out, self.parents = defaultdict(dict), defaultdict(list)
        forward = defaultdict(list)
        for edge in flow.edges:
            a, b = edge.source, edge.target
            require(a in self.nodes and b in self.nodes and a != b, "连线节点不存在或指向自身")
            require(b != self.start and a != self.end, "开始不能有输入，结束不能有输出")
            port = b if self.nodes[a].kind == "parallel" and edge.port == "next" else edge.port
            require(port not in self.out[a], f"「{self.nodes[a].label}」输出端口重复连接")
            self.out[a][port] = b
            forward[a].append(b)
            self.parents[b].append(a)
        for n in flow.nodes:
            if n.kind == "parallel":
                require(
                    2 <= len(forward[n.id]) <= 4
                    and all(e.port == "next" for e in flow.edges if e.source == n.id),
                    "并行节点需连接 2 到 4 条分支",
                )
            else:
                ports = (
                    {"yes", "no"}
                    if n.kind in ("condition", "loop")
                    else set()
                    if n.kind == "end"
                    else {"next"}
                )
                require(set(self.out[n.id]) == ports, f"请检查「{n.label}」的输出连线")
        require(reachable(self.start, forward) == self.nodes.keys(), "存在无法从开始到达的节点")
        require(
            reachable(self.end, self.parents) == self.nodes.keys(), "存在无法到达结束的分支或死循环"
        )
        self.branches = set()
        for n in flow.nodes:
            self.check(n)

    def single(self, kind, title):
        ids = [n.id for n in self.nodes.values() if n.kind == kind]
        require(len(ids) == 1, f"必须有且仅有一个{title}节点")
        return ids[0]

    def check(self, n):
        parents = [self.nodes[k] for k in self.parents[n.id]]
        if n.kind == "condition":
            if n.mode == "calls":
                require(
                    all(p.kind == "llm" for p in parents)
                    and self.nodes[self.out[n.id]["yes"]].kind == "tools",
                    "工具判断须接在大模型之后，「是」连接工具执行",
                )
            elif n.mode != "nonempty":
                require(n.prompt.strip(), "请填写判断内容")
        if n.kind == "tools":
            require(
                all(
                    p.kind == "condition" and p.mode == "calls" and self.out[p.id]["no"] != n.id
                    for p in parents
                ),
                "工具执行只能接收工具判断的「是」分支",
            )
            require(n.allowed is None or set(n.allowed) <= BUILTINS, "工具列表含未知工具")
        if n.kind == "parallel":
            children = list(self.out[n.id].values())
            require(
                all(self.nodes[k].kind == "llm" and len(self.parents[k]) == 1 for k in children),
                "每条并行分支需要一个独立大模型节点",
            )
            joins = {self.out[k]["next"] for k in children}
            require(
                len(joins) == 1
                and self.nodes[next(iter(joins))].kind == "merge"
                and set(self.parents[next(iter(joins))]) == set(children),
                "并行分支应连接到同一个合并节点",
            )
            self.branches.update(children)
        if n.kind == "merge":
            require(
                len(parents) >= 2
                and all(
                    p.kind == "llm"
                    and len(self.parents[p.id]) == 1
                    and self.nodes[self.parents[p.id][0]].kind == "parallel"
                    for p in parents
                ),
                "合并节点需要并行的大模型分支",
            )
        if n.kind in ("skill", "mcp", "subflow"):
            require(
                n.ref.strip() and not any(c.isspace() for c in n.ref),
                f"请在「{n.label}」中选择目标",
            )
        if n.kind == "prompt":
            require(n.prompt.strip(), "请填写模板内容")
        for text in (n.prompt, *n.arguments.values()):
            require(len(text) <= 8000, "单项模板超过 8000 字符")
            for key, attr in VARIABLE.findall(text):
                require(
                    (key == "start" and attr == "input")
                    or (key in self.nodes and attr == "output"),
                    f"「{n.label}」引用了无效变量 {key}.{attr}",
                )

    def tool_node(self, model_id):
        child = self.nodes[self.out[model_id]["next"]]
        if child.kind == "condition" and child.mode == "calls":
            return self.nodes[self.out[child.id]["yes"]]
        return None
