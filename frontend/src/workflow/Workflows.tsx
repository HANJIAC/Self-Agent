import { useRef, useState, useEffect } from 'react'
import {
  ArrowLeft,
  Plus,
  Upload,
  Download,
  Copy,
  Pencil,
  Trash2,
  Workflow,
  Search,
  Star,
} from 'lucide-react'
import { useUI, refresh, errorText, stamp } from '../state'
import { Busy, ErrorLine } from '../ui'
import { useFlows, workflows, type Flow } from './api'
import { blank, templates, uniqueName, palette } from './templates'
import Editor from './Editor'
import '@xyflow/react/dist/style.css'
import './workflow.css'

function Preview({ flow }: { flow: Flow }) {
  const left = Math.min(...flow.nodes.map((n) => n.x)),
    right = Math.max(...flow.nodes.map((n) => n.x))
  const dots = flow.nodes.map((n) => ({
    ...n,
    x: 18 + (154 * n.y) / Math.max(...flow.nodes.map((m) => m.y)),
    y: 43 - (n.x - (left + right) / 2) * 0.14,
  }))
  return (
    <svg viewBox="0 0 190 86" aria-hidden="true" className="wf-preview">
      {flow.edges.map((e) => {
        const a = dots.find((n) => n.id === e.source)!,
          b = dots.find((n) => n.id === e.target)!
        return (
          <path
            key={a.id + b.id}
            stroke="#92aabd"
            fill="none"
            d={'M' + a.x + ' ' + a.y + ' H' + (a.x + b.x) / 2 + ' V' + b.y + ' H' + b.x}
          />
        )
      })}
      {dots.map((n) => (
        <g key={n.id} className={'wf-' + palette[n.kind][2]}>
          <rect
            x={n.x - 10}
            y={n.y - 8}
            rx="4"
            width="20"
            height="16"
            fill="white"
            stroke="currentColor"
          />
          <circle cx={n.x} cy={n.y} r="3" fill="currentColor" />
        </g>
      ))}
    </svg>
  )
}

export default function Workflows() {
  const dialog = useRef<HTMLDialogElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const show = useUI((s) => s.show)
  const { data, error, isPending } = useFlows()
  const [editing, edit] = useState<{ flow: Flow; id?: string }>()
  const [problem, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [filter, search] = useState('')
  const items = data?.items || []
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  function create(flow: Flow) {
    edit({
      flow: {
        ...flow,
        name: uniqueName(
          flow.name,
          items.map((i) => i.name),
        ),
      },
    })
    fail('')
  }
  async function run(task: () => Promise<void>) {
    fail('')
    setBusy(true)
    try {
      await task()
    } catch (e) {
      fail(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  async function exportFlow(id: string) {
    const flow = await workflows.read(id)
    const a = document.createElement('a')
    a.download = flow.name + '.json'
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(flow, null, 2)], { type: 'application/json' }),
    )
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  const back = () => show({ type: 'settings', tab: 'advanced' })
  return (
    <dialog
      className="workflow-window"
      ref={dialog}
      aria-label="工作流管理"
      onCancel={(e) => {
        e.preventDefault()
        if (!editing) back()
      }}
    >
      {editing ? (
        <Editor
          initial={editing.flow}
          initialId={editing.id}
          back={() => {
            edit(undefined)
            search('')
          }}
        />
      ) : (
        <>
          <header className="toolbar">
            <button onClick={back} title="返回高级设置">
              <ArrowLeft />
              高级设置
            </button>
            <i className="divider" />
            <h1>工作流</h1>
            <div className="spacer" />
            <button className="standard" disabled={busy} onClick={() => file.current?.click()}>
              <Upload size={16} />
              导入 JSON
            </button>
            <input
              type="file"
              ref={file}
              hidden
              accept=".json,application/json"
              onChange={(e) => {
                const picked = e.target.files?.[0]
                e.target.value = ''
                if (picked)
                  void run(async () => {
                    if (picked.size > 2_000_000) throw Error('文件超过 2 MB')
                    let flow: Flow
                    try {
                      flow = JSON.parse(await picked.text())
                    } catch {
                      throw Error('文件不是有效的 JSON')
                    }
                    await workflows.validate(flow)
                    create({
                      ...flow,
                      max_steps: flow.max_steps ?? 32,
                      nodes: flow.nodes.map((n) => ({ ...n, x: n.x ?? 0, y: n.y ?? 0 })),
                      edges: flow.edges.map((e) => ({ ...e, port: e.port ?? 'next' })),
                    })
                  })
              }}
            />
            <button className="primary" onClick={() => create(blank)}>
              <Plus size={17} />
              新建工作流
            </button>
          </header>
          <div className="wf-library">
            <div>
              <h2>创建工作流</h2>
              <div className="wf-templates">
                <button className="wf-new" onClick={() => create(blank)}>
                  <div className="wf-preview">
                    <Plus size={34} />
                  </div>
                  <strong>空白画布</strong>
                  <small>仅预放开始和结束节点</small>
                </button>
                {templates.map(({ flow, detail }) => (
                  <button key={flow.name} onClick={() => create(flow)}>
                    <Preview flow={flow} />
                    <strong>{flow.name}</strong>
                    <small>{detail}</small>
                  </button>
                ))}
              </div>
              <div className="row">
                <h2>我的工作流</h2>
                <small>{items.length} 个</small>
                <div className="spacer" />
                <Search size={17} />
                <input
                  type="search"
                  placeholder="搜索工作流"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              <ErrorLine error={error || problem} />
              {(busy || isPending) && <Busy />}
              <div className="wf-list">
                {items
                  .filter((row) => row.name.toLowerCase().includes(filter.toLowerCase()))
                  .map((row) => {
                    const current = row.id === data?.default_id
                    const open = () =>
                      run(async () => edit({ flow: await workflows.read(row.id), id: row.id }))
                    return (
                      <div className="row" key={row.id}>
                        <button className="wf-open" onClick={open}>
                          <Workflow className="blue" />
                          <strong>{row.name}</strong>
                        </button>
                        {current && <span className="wf-tag">全局默认</span>}
                        <div className="spacer" />
                        <small>{row.count} 个节点</small>
                        <time>{stamp(row.updated_at)}</time>
                        <button
                          title={current ? '恢复原生 ReAct' : '设为全局默认'}
                          onClick={() =>
                            run(async () => {
                              await workflows.activate(current ? null : row.id)
                              await refresh('workflows')
                            })
                          }
                        >
                          <Star fill={current ? '#ffbb39' : 'none'} />
                        </button>
                        <button title="编辑工作流" onClick={open}>
                          <Pencil />
                        </button>
                        <button
                          title="复制工作流"
                          onClick={() => run(async () => create(await workflows.read(row.id)))}
                        >
                          <Copy />
                        </button>
                        <button title="导出 JSON" onClick={() => run(() => exportFlow(row.id))}>
                          <Download />
                        </button>
                        <button
                          title="删除工作流"
                          className="danger"
                          onClick={() => {
                            if (confirm('删除「' + row.name + '」？此操作无法撤销。'))
                              void run(async () => {
                                await workflows.remove(row.id)
                                await refresh('workflows')
                              })
                          }}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    )
                  })}
                {!items.length && (
                  <div className="wf-empty">
                    <Workflow size={32} />
                    <p>还没有自定义工作流</p>
                    <small>从空白画布开始，或选择上方模板。</small>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </dialog>
  )
}
