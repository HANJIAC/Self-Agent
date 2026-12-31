import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  ArrowLeft,
  Undo2,
  Redo2,
  Play,
  Save,
  Trash2,
  CheckCheck,
  X,
  CheckCircle2,
  LoaderCircle,
  MousePointer2,
} from 'lucide-react'
import { refresh } from '../state'
import { ErrorLine } from '../ui'
import { type Flow, useProgress, workflows, useFlows } from './api'
import Canvas from './Canvas'
import Properties from './Properties'
import { Confirmation } from './Controls'

type Props = { initial: Flow; initialId?: string; back: () => void }
export default function Editor({ initial, initialId, back }: Props) {
  const [id, setId] = useState(initialId)
  const [saved, markSaved] = useState(initialId ? initial : undefined)
  const [states, setStates] = useState([initial])
  const [index, goto] = useState(0)
  const flow = states[index]
  const dirty = flow !== (saved ?? initial)
  const [selected, setSelected] = useState(flow.nodes.find((n) => n.kind === 'llm')?.id || '')
  const [wire, setWire] = useState(-1)
  const node = flow.nodes.find((n) => n.id === selected)
  const link = flow.edges[wire]
  const [note, setNote] = useState('')
  const [debug, inspect] = useState(false)
  const [text, input] = useState('')
  const [run, start] = useState('')
  const catalog = useFlows()
  const current = !!id && id === catalog.data?.default_id
  const trace = useProgress(run)
  const action = useMutation({
    mutationFn: async (kind: 'validate' | 'save' | 'activate' | 'debug') => {
      setNote('')
      if (kind === 'validate') {
        await workflows.validate(flow, id)
        setNote('校验通过')
        return
      }
      if (kind === 'debug') {
        const runId = crypto.randomUUID()
        start(runId)
        try {
          return await workflows.debug(flow, text, runId, id)
        } finally {
          start('')
        }
      }
      const result = await workflows.save(flow, id, kind === 'activate')
      setId(result.id)
      markSaved(flow)
      await refresh('workflows')
      setNote(kind === 'activate' ? '已保存并设为全局默认' : '已保存')
    },
  })
  const busy = action.isPending
  const progress = action.data || trace.data
  function change(next: Flow) {
    if (busy) return
    const list = [...states.slice(0, index + 1), next].slice(-80)
    setStates(list)
    goto(list.length - 1)
    setNote('')
    action.reset()
  }
  function select(next: string) {
    setSelected(next)
    setWire(-1)
    if (!busy) inspect(false)
  }
  function remove() {
    if (node)
      change({
        ...flow,
        nodes: flow.nodes.filter((n) => n.id !== selected),
        edges: flow.edges.filter((e) => e.source !== selected && e.target !== selected),
      })
    else if (link) change({ ...flow, edges: flow.edges.filter((_, i) => i !== wire) })
    select('')
  }
  function move(offset: number) {
    const next = index + offset
    if (!busy && states[next]) {
      goto(next)
      setWire(-1)
      setNote('')
      action.reset()
    }
  }
  function leave() {
    if (!busy && (!dirty || confirm('放弃未保存的更改并返回工作流列表？'))) back()
  }
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  return (
    <div
      className="wf-editor"
      onKeyDown={(e) => {
        if (busy) return
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          action.mutate('save')
          return
        }
        if ((e.target as HTMLElement).closest('input,textarea,select')) return
        if (e.key === 'Delete' && !debug) remove()
        if (e.ctrlKey && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          move(e.shiftKey ? 1 : -1)
        }
      }}
    >
      <header className="toolbar">
        <button title="返回工作流列表" disabled={busy} onClick={leave}>
          <ArrowLeft />
          工作流
        </button>
        <i className="divider" />
        <input
          className="wf-title"
          aria-label="工作流名称"
          value={flow.name}
          maxLength={80}
          disabled={busy}
          onChange={(e) => change({ ...flow, name: e.target.value })}
        />
        {dirty && <small>未保存</small>}
        {current && <span className="wf-tag">全局默认</span>}
        <div className="spacer" />
        <button title="撤销" disabled={!index || busy} onClick={() => move(-1)}>
          <Undo2 />
        </button>
        <button title="重做" disabled={index === states.length - 1 || busy} onClick={() => move(1)}>
          <Redo2 />
        </button>
        <i className="divider" />
        <button disabled={busy} onClick={() => action.mutate('validate')}>
          <CheckCheck size={17} />
          校验
        </button>
        <button className={debug ? 'chosen' : ''} disabled={busy} onClick={() => inspect(!debug)}>
          <Play size={16} />
          调试
        </button>
        <button className="standard" disabled={busy} onClick={() => action.mutate('save')}>
          <Save size={16} />
          保存
        </button>
        {!current && (
          <button
            className="primary"
            disabled={busy}
            title="保存并设为全局默认工作流"
            onClick={() => action.mutate('activate')}
          >
            保存并启用
          </button>
        )}
      </header>
      <div className="wf-content">
        <Canvas
          flow={flow}
          selected={selected}
          select={select}
          wire={wire}
          setWire={(i) => {
            select('')
            setWire(i)
          }}
          change={change}
          locked={busy}
          progress={progress || undefined}
        />
        <div className="wf-properties">
          {debug ? (
            <>
              <div className="row">
                <h3>调试工作流</h3>
                <div className="spacer" />
                <button title="退出调试" disabled={busy} onClick={() => inspect(false)}>
                  <X size={16} />
                </button>
              </div>
              <small>
                实际调用配置的模型，使用全局默认模型作为会话模型。不会写入会话、文件或提醒，调试时不连接
                MCP。
              </small>
              <label>
                测试输入
                <textarea
                  rows={4}
                  placeholder="输入一条测试消息"
                  value={text}
                  disabled={busy}
                  onChange={(e) => input(e.target.value)}
                />
              </label>
              <button
                className="primary"
                disabled={!text.trim() || busy}
                onClick={() => action.mutate('debug')}
              >
                {busy ? <LoaderCircle className="spin" /> : <Play size={16} />}运行调试
              </button>
              {progress?.question && <Confirmation run={run} question={progress.question} />}
              {progress && (
                <>
                  <h3>执行记录</h3>
                  {progress.events.map((event, i) => (
                    <div key={i} className="row wf-event">
                      {event.state === 'running' ? (
                        <LoaderCircle size={16} className="spin" />
                      ) : (
                        <CheckCircle2 size={16} className="added" />
                      )}
                      {event.label}
                      <div className="spacer" />
                      <small>{event.ms !== undefined ? event.ms + ' ms' : '执行中'}</small>
                    </div>
                  ))}
                  {!!progress.tokens && <small>已报告 {progress.tokens} tokens</small>}
                </>
              )}
              {action.data && (
                <>
                  <strong>最终输出</strong>
                  <pre>{action.data.answer}</pre>
                </>
              )}
            </>
          ) : node ? (
            <Properties
              key={node.id}
              node={node}
              flow={flow}
              flowId={id}
              update={(patch) =>
                change({
                  ...flow,
                  nodes: flow.nodes.map((n) => (n.id === node.id ? { ...n, ...patch } : n)),
                })
              }
              remove={remove}
            />
          ) : link ? (
            <>
              <h3>连线属性</h3>
              <p>
                {flow.nodes.find((v) => v.id === link.source)?.label} →{' '}
                {flow.nodes.find((v) => v.id === link.target)?.label}
              </p>
              <button className="standard danger" onClick={remove}>
                <Trash2 />
                删除连线
              </button>
            </>
          ) : (
            <>
              <h3>工作流属性</h3>
              <label>
                最大执行步数
                <input
                  type="number"
                  value={flow.max_steps}
                  min={2}
                  max={100}
                  onChange={(e) => change({ ...flow, max_steps: +e.target.value })}
                />
              </label>
              <small>包含开始、结束和子流程节点。达到上限后停止运行。</small>
              <hr />
              <h3>画布操作</h3>
              <small>
                单击节点库或拖到画布添加节点。拖动实心端口连接空心端口。重新连接同一出口会替换原连线，并行节点除外。
              </small>
              <small>选中节点或连线后按 Delete 删除。按 Ctrl+S 保存。</small>
            </>
          )}
        </div>
      </div>
      <ErrorLine error={action.error || trace.error} />
      <footer className="status">
        <MousePointer2 size={15} />
        <small>
          {flow.nodes.length} 个节点 · {flow.edges.length} 条连线
        </small>
        {note && <strong className="added">{note}</strong>}
        <div className="spacer" />
        <small>
          {current ? '保存后更新全局默认流程' : '选择节点编辑属性 · 单击画布空白处设置步数'}
        </small>
      </footer>
    </div>
  )
}
