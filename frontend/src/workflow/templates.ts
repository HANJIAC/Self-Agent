import {
  Play,
  Square,
  Sparkles,
  FileText,
  Wrench,
  GitBranch,
  Repeat,
  Library,
  Blocks,
  Cable,
  UserRoundCheck,
  Split,
  Merge,
  Variable,
  Workflow,
} from 'lucide-react'
import type { Flow, Step, Kind, Link } from './api'

export const palette = {
  start: ['开始', Play, 'green', '接收本轮输入'],
  end: ['结束', Square, 'red', '返回上一步的内容'],
  llm: ['大模型', Sparkles, 'blue', '跟随当前会话'],
  prompt: ['提示词模板', FileText, 'blue', '组合文本与变量'],
  knowledge: ['知识库', Library, 'teal', '检索文档片段'],
  skill: ['Skill', Blocks, 'teal', '载入已启用的技能'],
  tools: ['工具执行', Wrench, 'teal', '按授权执行请求'],
  mcp: ['MCP 工具', Cable, 'teal', '调用指定工具'],
  condition: ['条件判断', GitBranch, 'purple', '判断是否调用工具'],
  variable: ['变量赋值', Variable, 'purple', '记录本轮中间结果'],
  loop: ['循环', Repeat, 'purple', '按次数循环'],
  parallel: ['并行', Split, 'purple', '并行执行多个模型'],
  merge: ['合并', Merge, 'purple', '汇总分支输出'],
  confirm: ['用户确认', UserRoundCheck, 'orange', '等待用户决定'],
  subflow: ['子工作流', Workflow, 'blue', '运行已有流程'],
} as const

export const kinds = Object.keys(palette) as Kind[]
function node(id: string, kind: Kind, x: number, y: number, label?: string, prompt?: string): Step {
  return { id, kind, x, y, label: label || palette[kind][0], prompt }
}
const edge = (source: string, target: string, port: Link['port'] = 'next') => ({
  source,
  target,
  port,
})
const start = node('start', 'start', 0, 0)
const base = (name: string, nodes: Step[], edges?: Link[]): Flow => ({
  version: 1,
  name,
  max_steps: 32,
  nodes,
  edges: edges || nodes.slice(1).map((n, i) => edge(nodes[i].id, n.id)),
})
function react(review: boolean) {
  const items = [
    start,
    node('agent', 'llm', 0, 132, '模型决策'),
    node('check', 'condition', 0, 270, '需要工具？'),
    node('tools', 'tools', 278, 270),
  ]
  if (review)
    items.push(
      node(
        'review',
        'llm',
        0,
        414,
        '检查结果',
        '核对上一步结论与原始请求，修正错误并给出最终答复。',
      ),
    )
  items.push(node('end', 'end', 0, review ? 548 : 414))
  const links = [
    edge('start', 'agent'),
    edge('agent', 'check'),
    edge('check', 'tools', 'yes'),
    edge('tools', 'agent'),
    edge('check', review ? 'review' : 'end', 'no'),
  ]
  if (review) links.push(edge('review', 'end'))
  return base(review ? '反思式 Agent' : '标准 ReAct', items, links)
}
export const templates = [
  { flow: react(false), detail: '由模型按需调用工具' },
  { flow: react(true), detail: '回复前独立检查结果' },
  {
    flow: base('计划与执行', [
      start,
      node('plan', 'llm', 0, 130, '制定计划', '先分析目标，列出简洁的执行计划。'),
      node('work', 'llm', 0, 260, '执行计划', '请执行这份计划并给出结果：{{ plan.output }}'),
      node('end', 'end', 0, 390),
    ]),
    detail: '先拆解任务，再按计划执行',
  },
  {
    flow: base(
      '并行分析',
      [
        start,
        node('split', 'parallel', 0, 120),
        node('a', 'llm', -143, 250, '分析优势', '分析这个方案的优势。'),
        node('b', 'llm', 143, 250, '分析风险', '分析这个方案的风险。'),
        node('merge', 'merge', 0, 380),
        node('end', 'end', 0, 510),
      ],
      [
        edge('start', 'split'),
        edge('split', 'a'),
        edge('split', 'b'),
        edge('a', 'merge'),
        edge('b', 'merge'),
        edge('merge', 'end'),
      ],
    ),
    detail: '分析优势与风险并汇总',
  },
]
export const blank = base('未命名工作流', [start, node('end', 'end', 0, 390)], [])
export function uniqueName(name: string, existing: string[]) {
  let i = 1,
    next = name.slice(0, 76)
  while (existing.includes(next)) next = name.slice(0, 72) + ' ' + ++i
  return next
}
