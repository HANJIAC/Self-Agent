"""画布与执行器的共同协议。导入时不接受脚本、任意表达式或模型凭据。"""

from typing import Annotated, Literal

from pydantic import Field, FiniteFloat

from ..config import Schema, Text

Key = Annotated[str, Field(pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,47}$")]
Kind = Literal[
    "start",
    "end",
    "llm",
    "prompt",
    "variable",
    "tools",
    "condition",
    "loop",
    "knowledge",
    "skill",
    "mcp",
    "confirm",
    "parallel",
    "merge",
    "subflow",
]
Port = Literal["next", "yes", "no"]


class Node(Schema):
    id: Key
    kind: Kind
    label: Text = Field(max_length=64)
    x: FiniteFloat = Field(0, ge=-100000, le=100000)
    y: FiniteFloat = Field(0, ge=-100000, le=100000)
    prompt: str = Field("", max_length=8000)
    model: str = Field("", max_length=256)
    temperature: float | None = Field(None, ge=0, le=2, strict=True)
    history: bool = True
    mode: Literal["calls", "contains", "equals", "nonempty"] = "calls"
    limit: int = Field(2, ge=1, le=20)
    ref: str = Field("", max_length=256)
    allowed: list[Text] | None = Field(None, max_length=32)
    arguments: dict[str, str] = Field(default_factory=dict, max_length=40)


class Edge(Schema):
    source: Key
    target: Key
    port: Port = "next"


class Definition(Schema):
    version: Literal[1] = 1
    name: Text = Field(max_length=80)
    max_steps: int = Field(32, ge=2, le=100)
    nodes: list[Node] = Field(min_length=2, max_length=64)
    edges: list[Edge] = Field(max_length=128)
