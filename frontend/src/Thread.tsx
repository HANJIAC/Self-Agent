import { useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  FolderClosed,
  Library,
  Mail,
  Settings,
} from 'lucide-react'
import { type Message, type Reminder } from './api'
import { useUI, clock, useSettings } from './state'
import Diff from './Diff'
import { Busy, ErrorLine, RichText } from './ui'
import { ReminderRow } from './panels/Reminders'

function Welcome() {
  const show = useUI((s) => s.show)
  const { data } = useSettings()
  return (
    <div className="welcome">
      <img src="/favicon.svg" alt="" />
      <h2>有什么可以帮你？</h2>
      <div className="actions">
        <button className="standard" onClick={() => show({ type: 'files' })}>
          <FolderClosed className="blue" />
          打开文件工作区
        </button>
        <button className="standard" onClick={() => show({ type: 'knowledge' })}>
          <Library />
          查看知识库
        </button>
      </div>
      {data && !data.llm.api_key_set && (
        <button className="link" onClick={() => show({ type: 'settings' })}>
          <Settings size={15} />
          配置模型后即可对话
        </button>
      )}
    </div>
  )
}

function Assistant({ message: m }: { message: Message }) {
  const show = useUI((s) => s.show)
  const notify = useUI((s) => s.notify)
  const [copied, copy] = useState(false)
  const decisions = useUI((s) => s.decisions)
  const otherSources = m.sources.filter((source) => source !== m.file_edit?.name)
  return (
    <article className="assistant">
      <img className="logo" src="/favicon.svg" alt="" />
      <div>
        <header>
          <strong>Self-Agent</strong>
          <time title={m.created_at}>{clock(m.created_at)}</time>
        </header>
        {otherSources.length > 0 && (
          <button className="activity" onClick={() => show({ type: 'files', sources: m.sources })}>
            <FileText size={17} />
            <i className="divider" />
            <Check className="added" size={16} />
            <span>已读取　{otherSources.join('、')}</span>
            <ChevronDown size={16} />
          </button>
        )}
        <RichText text={m.content} />
        {m.file_edit && <Diff message={m} />}
        {m.email_drafts.map((mail, i) => {
          const token = 'mail:' + m.created_at + ':' + m.id + ':' + i
          return (
            <button
              key={token}
              className="standard draft"
              disabled={!!decisions[token]}
              onClick={() => show({ type: 'mail', mail, token })}
            >
              <Mail />
              {decisions[token] || '核对邮件'} · {mail.subject}
            </button>
          )
        })}
        <button
          title="复制回答"
          className="copy"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(m.content)
              copy(true)
              setTimeout(() => copy(false), 1500)
            } catch {
              notify('无法访问剪贴板，请手动复制')
            }
          }}
        >
          {copied ? <Check size={17} /> : <Copy size={17} />}
        </button>
      </div>
    </article>
  )
}

type Props = {
  messages: Message[]
  filter: string
  sending?: string
  pending: Reminder[]
  error: Error | null
}
export default function Thread({ messages, filter, sending, pending, error }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const filtered = messages.filter((m) => m.content.toLowerCase().includes(filter.toLowerCase()))
  useLayoutEffect(() => {
    const el = container.current!
    el.scrollTop = filter ? 0 : el.scrollHeight
  }, [messages.length, sending, filter, pending.length])
  return (
    <div className="thread" ref={container}>
      <div className="flow">
        <ErrorLine error={error} />
        {!messages.length && !sending && !error && !filter && <Welcome />}
        {filter && <small>找到 {filtered.length} 条消息</small>}
        {filtered.map((m) =>
          m.role === 'user' ? (
            <div className="user" key={m.id}>
              {m.content}
            </div>
          ) : (
            <Assistant message={m} key={m.id} />
          ),
        )}
        {sending && (
          <>
            <div className="user">{sending}</div>
            <Busy label="正在思考…" />
          </>
        )}
        {!filter && pending.map((row) => <ReminderRow key={row.id} item={row} />)}
      </div>
    </div>
  )
}
