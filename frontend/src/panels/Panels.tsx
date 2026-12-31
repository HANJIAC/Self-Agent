import { lazy, Suspense, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { MessageSquareText, Send } from 'lucide-react'
import { api, type Conversation, type Mail } from '../api'
import { removeAttachment } from '../attachments'
import { modelKey, useUI, refresh, stamp, useSettings } from '../state'
import { Modal, ErrorLine } from '../ui'
import Files from './Files'
import Knowledge from './Knowledge'
import Skills from './Skills'
import MCPPanel from './MCPPanel'
import { mcpKey } from '../mcp'
import Reminders from './Reminders'
import Diff from '../Diff'

type Props = { chats: Conversation[]; active: string; openChat: (id: string) => void }

function SearchPanel({ chats, openChat }: Props) {
  const [query, setQuery] = useState('')
  const results = chats.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <Modal title="搜索对话">
      <div className="panel-body">
        <input
          placeholder="输入对话标题"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results[0]) openChat(results[0].id)
          }}
        />
        {results.length === 0 && <small>没有匹配的对话</small>}
        {results.map((c) => (
          <button className="list-item" key={c.id} onClick={() => openChat(c.id)}>
            <MessageSquareText />
            {c.title}
            <small>{stamp(c.updated_at)}</small>
          </button>
        ))}
      </div>
    </Modal>
  )
}

function Manage({
  chat,
  remove,
  active,
  openChat,
}: Props & { chat: Conversation; remove: boolean }) {
  const show = useUI((s) => s.show)
  const [title, setTitle] = useState(chat.title)
  const update = useMutation({
    mutationFn: async () => {
      if (remove) await api.deleteChat(chat.id)
      else await api.rename(chat.id, title.trim())
    },
    onSuccess: async () => {
      if (remove) {
        localStorage.removeItem(modelKey(chat.id))
        localStorage.removeItem(mcpKey(chat.id))
        removeAttachment(chat.id)
      }
      if (remove && active === chat.id) openChat('')
      else show(null)
      await Promise.all([refresh('conversations'), refresh('reminders')])
    },
  })
  return (
    <Modal title={remove ? '删除对话' : '重命名会话'}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          update.mutate()
        }}
      >
        <div className="panel-body">
          {remove ? (
            <p>删除「{chat.title}」的对话记录和待确认提醒？已排程的提醒会保留。此操作无法撤销。</p>
          ) : (
            <input
              autoFocus
              aria-label="会话标题"
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
          <ErrorLine error={update.error} />
        </div>
        <footer className="panel-footer">
          <button type="button" className="standard" onClick={() => show(null)}>
            取消
          </button>
          <button
            className={remove ? 'danger standard' : 'primary'}
            disabled={update.isPending || !title.trim()}
          >
            {remove ? '确认删除' : '保存'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function MailPanel({ mail, token }: { mail: Mail; token: string }) {
  const { data } = useSettings()
  const [draft, set] = useState({
    ...mail,
    recipient: mail.recipient || data?.email.default_recipient || '',
  })
  const show = useUI((s) => s.show)
  const notify = useUI((s) => s.notify)
  const decide = useUI((s) => s.decide)
  const send = useMutation({
    mutationFn: api.email,
    onSuccess: ({ recipient }) => {
      decide(token, '已发送')
      show(null)
      notify('邮件已发送至 ' + recipient)
    },
  })
  return (
    <Modal
      title="核对邮件"
      close={() => {
        if (!send.isPending) show(null)
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (window.confirm('立即发送至 ' + draft.recipient + '？')) send.mutate(draft)
        }}
      >
        <div className="panel-body">
          <label>
            收件人
            <input
              required
              type="email"
              value={draft.recipient}
              onChange={(e) => set({ ...draft, recipient: e.target.value })}
            />
          </label>
          <label>
            主题
            <input
              required
              value={draft.subject}
              onChange={(e) => set({ ...draft, subject: e.target.value })}
            />
          </label>
          <label>
            正文
            <textarea
              required
              rows={9}
              value={draft.body}
              onChange={(e) => set({ ...draft, body: e.target.value })}
            />
          </label>
          <ErrorLine error={send.error} />
        </div>
        <footer className="panel-footer">
          <button className="primary" disabled={send.isPending}>
            <Send />
            确认发送
          </button>
        </footer>
      </form>
    </Modal>
  )
}

const SettingsPanel = lazy(() => import('./Settings'))
const Workflows = lazy(() => import('../workflow/Workflows'))

export default function Panels(props: Props) {
  const panel = useUI((s) => s.panel)
  if (!panel) return null
  switch (panel.type) {
    case 'workflows':
      return (
        <Suspense fallback={<div className="toast">打开工作流…</div>}>
          <Workflows />
        </Suspense>
      )
    case 'mcp':
      return <MCPPanel />
    case 'skills':
      return <Skills id={props.active} />
    case 'search':
      return <SearchPanel {...props} />
    case 'rename':
    case 'delete':
      return <Manage {...props} remove={panel.type === 'delete'} chat={panel.chat} />
    case 'settings':
      return (
        <Suspense fallback={<div className="toast">打开设置…</div>}>
          <SettingsPanel initial={panel.tab} />
        </Suspense>
      )
    case 'knowledge':
      return <Knowledge id={props.active} source={panel.source} />
    case 'files':
      return <Files id={props.active} name={panel.name} sources={panel.sources} />
    case 'reminders':
      return <Reminders />
    case 'mail':
      return <MailPanel mail={panel.mail} token={panel.token} />
    case 'diff':
      return (
        <Modal wide title="修改详情">
          <Diff message={panel.message} large />
        </Modal>
      )
  }
}
