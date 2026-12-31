import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Bell, Check, ChevronDown, Plus } from 'lucide-react'
import { api, type Reminder } from '../api'
import { useReminders, refresh, stamp } from '../state'
import { Busy, Modal, ErrorLine } from '../ui'

const labels = { pending: '待确认', scheduled: '已排程', triggered: '已触发', cancelled: '已取消' }
const delivery = {
  sent: '邮件已发送',
  failed: '邮件发送失败',
  skipped: '未配置邮件',
  sending: '发送中',
  unknown: '邮件状态未知',
  none: '',
}

export function ReminderRow({ item }: { item: Reminder }) {
  const action = useMutation({
    mutationFn: (op: 'confirm' | 'read' | 'cancel') => api.action(item.id, op),
    onSuccess: () => refresh('reminders'),
  })
  return (
    <div className="reminder">
      <div className="row">
        <Bell className="blue" />
        <strong>{item.task}</strong>
        <div className="spacer" />
        <small>{labels[item.status]}</small>
      </div>
      <small>
        {stamp(item.scheduled_at)} · {item.recipient || '默认收件人'} {delivery[item.delivery]}
      </small>
      <ErrorLine error={action.error} />
      <div className="actions">
        {(item.status === 'pending' || item.status === 'scheduled') && (
          <button
            className="standard"
            disabled={action.isPending}
            onClick={() => {
              if (item.status === 'pending' || window.confirm('取消这条已排程的提醒？'))
                action.mutate('cancel')
            }}
          >
            取消提醒
          </button>
        )}
        {item.status === 'pending' && (
          <button
            className="primary"
            disabled={action.isPending}
            onClick={() => action.mutate('confirm')}
          >
            <Check />
            确认提醒
          </button>
        )}
        {item.status === 'triggered' && !item.read_at && (
          <button
            className="standard"
            disabled={action.isPending}
            onClick={() => action.mutate('read')}
          >
            标为已读
          </button>
        )}
      </div>
    </div>
  )
}

export default function Reminders() {
  const { data = [], isPending, error } = useReminders()
  const [creating, create] = useState(false)
  const [filter, setFilter] = useState('')
  const add = useMutation({
    mutationFn: (data: FormData) =>
      api.propose(
        String(data.get('task')),
        String(data.get('time')),
        String(data.get('recipient')),
      ),
    onSuccess: async () => {
      await refresh('reminders')
      create(false)
      setFilter('pending')
    },
  })
  const rows = data.filter((r) => !filter || r.status === filter)
  return (
    <Modal title="提醒">
      <div className="panel-body">
        <div className="row reminder-toolbar">
          <div className="reminder-filter">
            <select
              aria-label="提醒状态"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">全部提醒</option>
              {Object.entries(labels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </div>
          <div className="spacer" />
          <button className="standard" onClick={() => create(!creating)}>
            {creating ? (
              '收起'
            ) : (
              <>
                <Plus />
                新建提醒
              </>
            )}
          </button>
        </div>
        {creating && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              add.mutate(new FormData(e.currentTarget))
            }}
          >
            <input
              required
              name="task"
              aria-label="提醒内容"
              placeholder="提醒内容"
              maxLength={200}
            />
            <input
              required
              name="time"
              aria-label="提醒时间"
              placeholder="明天下午3点 或 2030-01-02 15:30"
            />
            <input
              type="email"
              name="recipient"
              aria-label="通知邮箱"
              placeholder="通知邮箱（可留空）"
            />
            <button className="primary" disabled={add.isPending}>
              创建待确认提醒
            </button>
            <ErrorLine error={add.error} />
          </form>
        )}
        <ErrorLine error={error} />
        {isPending ? <Busy /> : !rows.length && <small>暂无提醒</small>}
        {rows.map((item) => (
          <ReminderRow key={item.id} item={item} />
        ))}
      </div>
    </Modal>
  )
}
