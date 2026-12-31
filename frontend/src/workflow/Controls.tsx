import { useMutation } from '@tanstack/react-query'
import { Check, Workflow } from 'lucide-react'
import { refresh, useUI } from '../state'
import { Busy, ErrorLine } from '../ui'
import { type Catalog, type Progress, useFlows, useProgress, workflows } from './api'

export function Advanced() {
  const { data, error, isPending } = useFlows()
  const show = useUI((s) => s.show)
  const update = useMutation({
    mutationFn: (v: boolean | string) =>
      typeof v === 'boolean' ? workflows.enable(v) : workflows.activate(v || null),
    onSuccess: () => refresh('workflows'),
  })
  return (
    <div className="panel-body">
      {isPending && <Busy />}
      <ErrorLine error={error || update.error} />
      {data && (
        <>
          <label style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <input
              style={{ width: 'auto' }}
              type="checkbox"
              disabled={update.isPending}
              checked={data.enabled}
              onChange={(e) => update.mutate(e.target.checked)}
            />
            <strong>启用自定义工作流</strong>
          </label>
          <small>
            开启后可编辑节点并在聊天框中切换流程。关闭后所有会话使用原生 ReAct，保留已有流程和选择。
          </small>
          {data.enabled && (
            <>
              <label>
                默认工作流
                <select
                  disabled={update.isPending}
                  value={data.default_id || ''}
                  onChange={(e) => update.mutate(e.target.value)}
                >
                  <option value="">原生 ReAct</option>
                  {data.items.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="row">
                <button className="primary" onClick={() => show({ type: 'workflows' })}>
                  <Workflow />
                  管理工作流
                </button>
                <small>共 {data.items.length} 个自定义流程</small>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

export function WorkflowMenu({
  data,
  value,
  change,
}: {
  data: Catalog
  value: string
  change: (value: string) => void
}) {
  const name = data.items.find((i) => i.id === data.default_id)?.name || '原生 ReAct'
  return (
    <div className="popup picker">
      <strong>当前会话的工作流</strong>
      {[
        { id: '', name: '跟随全局 · ' + name },
        { id: 'react', name: '原生 ReAct' },
        ...data.items,
      ].map((item) => (
        <button key={item.id} aria-pressed={item.id === value} onClick={() => change(item.id)}>
          <Check size={16} className={item.id === value ? '' : 'invisible'} />
          {item.name}
        </button>
      ))}
    </div>
  )
}

export function Confirmation({
  run,
  question,
}: {
  run: string
  question: NonNullable<Progress['question']>
}) {
  const decision = useMutation({
    mutationFn: (approved: boolean) => workflows.decide(run, question.key, approved),
  })
  return (
    <section className="mcp-approval">
      <strong>工作流请求确认</strong>
      <pre>{question.text}</pre>
      <div className="row">
        <small>2 分钟后自动停止</small>
        <div className="spacer" />
        <button
          className="standard"
          disabled={decision.isPending}
          onClick={() => decision.mutate(false)}
        >
          停止
        </button>
        <button
          className="primary"
          disabled={decision.isPending}
          onClick={() => decision.mutate(true)}
        >
          继续
        </button>
      </div>
      <ErrorLine error={decision.error} />
    </section>
  )
}

export function ChatProgress({ run }: { run: string }) {
  const { data, error } = useProgress(run)
  if (error) return <ErrorLine error={error} />
  if (data?.question) return <Confirmation run={run} question={data.question} />
  const current = data?.events.at(-1)
  return current ? (
    <small className="row" style={{ padding: '0 1rem' }}>
      <Workflow size={15} />
      {current.flow} · {current.label}
    </small>
  ) : null
}
