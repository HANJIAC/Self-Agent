import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, Settings, Cable } from 'lucide-react'
import { mcp, useServers } from './mcp'
import { useUI } from './state'
import { ErrorLine, Busy } from './ui'

export function MCPMenu({
  selected,
  change,
  close,
}: {
  selected: string[]
  change: (ids: string[]) => void
  close: () => void
}) {
  const servers = useServers()
  const show = useUI((s) => s.show)
  return (
    <div className="popup picker mcp-menu">
      <strong>当前会话的 MCP 服务</strong>
      <ErrorLine error={servers.error} />
      {servers.isPending && <Busy />}
      {servers.data?.map((s) => {
        const checked = selected.includes(s.id)
        return (
          <button
            key={s.id}
            aria-pressed={checked}
            disabled={!checked && (!s.connected || !s.allowed.length)}
            onClick={() =>
              change(checked ? selected.filter((id) => id !== s.id) : [...selected, s.id])
            }
          >
            <Check className={checked ? '' : 'invisible'} size={16} />
            <span>{s.name}</span>
            <small>
              {!s.connected
                ? '未连接'
                : !s.allowed.length
                  ? '未授权'
                  : s.allowed.length + ' 个工具'}
            </small>
          </button>
        )
      })}
      {servers.data?.length === 0 && <small>暂无服务，先添加并授权工具。</small>}
      <hr />
      <button
        onClick={() => {
          close()
          show({ type: 'mcp' })
        }}
      >
        <Settings size={16} />
        管理 MCP 服务
      </button>
    </div>
  )
}

export function MCPApproval({ id }: { id: string }) {
  const queue = useQuery({
    queryKey: ['mcp-approval', id],
    queryFn: () => mcp.pending(id),
    refetchInterval: 800,
    gcTime: 0,
  })
  const call = queue.data?.[0]
  const decision = useMutation({
    mutationFn: ({ key, approved }: { key: string; approved: boolean }) =>
      mcp.decide(key, id, approved),
    onSettled: async () => {
      await queue.refetch()
    },
  })
  if (!call) return <ErrorLine error={queue.error} />
  return (
    <section className="mcp-approval">
      <div className="row">
        <Cable size={17} />
        <strong>
          请求调用 {call.server} / {call.tool}
        </strong>
        <div className="spacer" />
        <button
          disabled={decision.isPending}
          className="standard"
          onClick={() => decision.mutate({ key: call.id, approved: false })}
        >
          拒绝
        </button>
        <button
          disabled={decision.isPending}
          className="primary"
          onClick={() => decision.mutate({ key: call.id, approved: true })}
        >
          允许本次
        </button>
      </div>
      <pre>{JSON.stringify(call.arguments, null, 2)}</pre>
      <small>批准后会向服务发送以上参数，工具可能修改数据。两分钟内未确认将自动拒绝。</small>
      <ErrorLine error={decision.error || queue.error} />
    </section>
  )
}
