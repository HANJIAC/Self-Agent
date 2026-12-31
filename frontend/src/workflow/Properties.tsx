import { useRef } from 'react'
import { Trash2, Plus } from 'lucide-react'
import { useSettings, useSkills } from '../state'
import { useServers } from '../mcp'
import { type Step, type Flow, useFlows } from './api'
import { palette } from './templates'

const tools = {
  list_text_files: '列出工作区文件',
  read_text_file: '读取文本',
  edit_text_file: '建议修改文本',
  retrieve_knowledge: '检索知识库',
  draft_email: '起草邮件',
  propose_reminder: '拟定提醒',
  mcp: '会话中已授权的 MCP 工具',
}
const labels = {
  end: '返回模板',
  llm: '节点提示词',
  prompt: '模板内容',
  variable: '变量内容',
  condition: '判断内容',
  knowledge: '检索词',
  skill: '任务',
  merge: '合并模板',
  confirm: '确认内容',
  subflow: '子流程输入',
}
const hints = {
  start: '接收本轮问题及附件，使用 {{ start.input }} 引用。',
  end: '留空时返回上一步的文本。',
  llm: '需要模型自主使用工具时，请连接「条件判断 → 是否调用工具」。',
  condition: '右侧为是，下方为否。判断对象为上一步输出。',
  loop: '右侧连接循环体，循环体末尾接回当前节点。达到次数后从下方退出。',
  tools: '从工具判断的「是」分支进入，执行后可连回模型。只在本轮授权范围内调用。',
  parallel: '连接 2 到 4 个独立的大模型节点，再连入同一个合并节点。',
  merge: '指定分支变量或留空，默认按连线顺序合并。',
  mcp: '需先在 MCP 服务中授权，并在当前会话选中服务。每次调用均需确认。',
  confirm: '等待用户确认，拒绝或超时会终止整个流程。',
  prompt: '模板输出会加入上下文。其他节点也能通过变量引用它。',
  variable: '留空时记录上一步输出。通过「插入变量」引用快照。赋值不会改变当前输入或会话历史。',
  knowledge: '留空则使用上一步输出检索。',
  skill: '读取已启用的 Skill，交给后续模型处理。',
  subflow: '传递文本并共享本轮工具权限，禁止循环嵌套。',
}

type Props = {
  node: Step
  flow: Flow
  flowId?: string
  update: (changes: Partial<Step>) => void
  remove: () => void
}
export default function Properties({ node: n, flow, flowId, update, remove }: Props) {
  const settings = useSettings(),
    skills = useSkills(),
    servers = useServers(),
    flows = useFlows()
  const input = useRef<HTMLTextAreaElement>(null)
  const kind = n.kind
  const mode = n.mode || 'calls'
  const promptLabel =
    kind === 'condition' && ['calls', 'nonempty'].includes(mode)
      ? ''
      : labels[kind as keyof typeof labels]
  const allowed = n.allowed ?? Object.keys(tools)
  const choices =
    kind === 'skill'
      ? skills.data?.filter((s) => s.enabled).map((s) => ({ id: s.name, name: s.name }))
      : kind === 'subflow'
        ? flows.data?.items.filter((v) => v.id !== flowId)
        : servers.data?.flatMap((s) =>
            s.tools
              .filter((t) => s.allowed.includes(t.name))
              .map((t) => ({ id: t.alias, name: s.name + ' / ' + t.name })),
          )
  const mcpTool = servers.data?.flatMap((s) => s.tools).find((t) => t.alias === n.ref)
  const args = Object.keys(
    (mcpTool?.schema as { properties?: object })?.properties || n.arguments || {},
  )
  const variables = [
    { name: '本轮输入', key: 'start.input' },
    ...flow.nodes
      .filter((i) => i.id !== n.id && i.kind !== 'end' && i.kind !== 'start')
      .map((i) => ({ name: i.label, key: i.id + '.output' })),
  ]
  const Icon = palette[kind][1]
  function insert(key: string) {
    const el = input.current!
    const value = '{{ ' + key + ' }}'
    const cursor = el.selectionStart + value.length
    update({
      prompt: el.value.slice(0, el.selectionStart) + value + el.value.slice(el.selectionEnd),
    })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(cursor, cursor)
    })
  }
  return (
    <>
      <div className="row">
        <Icon className={'wf-' + palette[kind][2]} />
        <strong>{palette[kind][0]}</strong>
        <div className="spacer" />
        <button className="danger" title="删除节点" onClick={remove}>
          <Trash2 size={16} />
        </button>
      </div>
      <label>
        节点名称
        <input maxLength={64} value={n.label} onChange={(e) => update({ label: e.target.value })} />
      </label>
      {kind === 'llm' && (
        <>
          <label>
            模型
            <select value={n.model || ''} onChange={(e) => update({ model: e.target.value })}>
              <option value="">跟随当前会话</option>
              {n.model && !settings.data?.llm.enabled_models.includes(n.model) && (
                <option value={n.model}>{n.model}（未启用）</option>
              )}
              {settings.data?.llm.enabled_models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            温度系数
            <select
              value={n.temperature == null ? 'default' : 'custom'}
              onChange={(e) =>
                update({
                  temperature: e.target.value === 'default' ? undefined : 0.7,
                })
              }
            >
              <option value="default">默认（跟随模型配置）</option>
              <option value="custom">自定义</option>
            </select>
          </label>
          {n.temperature != null && (
            <>
              <label>
                <span className="row">
                  温度值
                  <span className="spacer" />
                  <strong>{n.temperature}</strong>
                </span>
                <input
                  aria-label="自定义温度值"
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={n.temperature}
                  onChange={(e) => update({ temperature: Number(e.target.value) })}
                />
              </label>
              <small>数值越低，回答通常越稳定。部分模型只支持默认值。</small>
            </>
          )}
          <label className="wf-check">
            <input
              type="checkbox"
              checked={n.history !== false}
              onChange={(e) => update({ history: e.target.checked })}
            />
            包含会话历史及中间步骤
          </label>
        </>
      )}
      {kind === 'condition' && (
        <label>
          判断方式
          <select value={mode} onChange={(e) => update({ mode: e.target.value as Step['mode'] })}>
            <option value="calls">是否调用工具</option>
            <option value="contains">包含文本</option>
            <option value="equals">等于文本</option>
            <option value="nonempty">文本非空</option>
          </select>
        </label>
      )}
      {kind === 'loop' && (
        <label>
          循环次数
          <input
            type="number"
            min={1}
            max={20}
            value={n.limit ?? 2}
            onChange={(e) => update({ limit: +e.target.value })}
          />
        </label>
      )}
      {kind === 'tools' && (
        <div className="stack">
          <strong>允许模型使用</strong>
          {Object.entries(tools).map(([key, label]) => (
            <label className="wf-check" key={key}>
              <input
                type="checkbox"
                checked={allowed.includes(key)}
                onChange={(e) =>
                  update({
                    allowed: e.target.checked
                      ? [...allowed, key]
                      : allowed.filter((k) => k !== key),
                  })
                }
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {['subflow', 'skill', 'mcp'].includes(kind) && (
        <label>
          选择{palette[kind][0]}
          <select
            value={n.ref || ''}
            onChange={(e) => update({ ref: e.target.value, arguments: {} })}
          >
            <option value="">请选择…</option>
            {n.ref && !choices?.some((v) => v.id === n.ref) && (
              <option value={n.ref}>目标不可用</option>
            )}
            {choices?.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === 'mcp' &&
        args.map((k) => (
          <label key={k}>
            {k}
            <input
              value={n.arguments?.[k] || ''}
              placeholder="文本或 {{ start.input }}"
              onChange={(e) => {
                const obj = { ...n.arguments }
                if (e.target.value) obj[k] = e.target.value
                else delete obj[k]
                update({ arguments: obj })
              }}
            />
          </label>
        ))}
      {promptLabel && (
        <>
          <label>
            {promptLabel}
            <textarea
              ref={input}
              rows={5}
              maxLength={8000}
              value={n.prompt || ''}
              placeholder={
                kind === 'llm' ? '例如：请检查上一步结果是否完整。' : '输入文本或插入变量'
              }
              onChange={(e) => update({ prompt: e.target.value })}
            />
          </label>
          <div className="row wf-insert">
            <Plus size={15} />
            <select aria-label="插入变量" value="" onChange={(e) => insert(e.target.value)}>
              <option value="" disabled>
                插入变量
              </option>
              {variables.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.name} · {v.key}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <small>{hints[kind]}</small>
      <small>节点 ID · {n.id}</small>
    </>
  )
}
