import { useState } from 'react'
import {
  SquarePlus,
  Search,
  FolderClosed,
  Library,
  Blocks,
  Cable,
  Bell,
  Settings,
  ChevronDown,
  MessageSquareText,
  Ellipsis,
  Pencil,
  Trash2,
} from 'lucide-react'
import type { Conversation } from './api'
import { useUI } from './state'
import { Menu, ErrorLine } from './ui'

type Props = {
  chats: Conversation[]
  active: string
  openChat: (id: string) => void
  unread: number
  error: Error | null
}

function day(iso: string) {
  const today = new Date()
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const time = new Date(iso)
  if (time >= start) return '今天'
  start.setDate(start.getDate() - 1)
  return time >= start ? '昨天' : '更早'
}

export default function Sidebar({ chats, active, openChat, unread, error }: Props) {
  const show = useUI((s) => s.show)
  const [hidden, hide] = useState<Record<string, boolean>>({})
  return (
    <aside>
      <header className="sidebar-brand">
        <img src="/favicon.svg" alt="" />
        Self-Agent
      </header>
      <nav>
        <button aria-label="新建对话" onClick={() => openChat('')}>
          <SquarePlus />
          新建对话<kbd>Ctrl+N</kbd>
        </button>
        <button aria-label="搜索对话" onClick={() => show({ type: 'search' })}>
          <Search />
          搜索对话<kbd>Ctrl+K</kbd>
        </button>
        <hr />
        <button onClick={() => show({ type: 'files' })}>
          <FolderClosed className="blue" />
          文件工作区
        </button>
        <button onClick={() => show({ type: 'knowledge' })}>
          <Library />
          知识库
        </button>
        <button onClick={() => show({ type: 'skills' })}>
          <Blocks />
          Skill 管理
        </button>
        <button onClick={() => show({ type: 'mcp' })}>
          <Cable />
          MCP 服务
        </button>
        <button onClick={() => show({ type: 'reminders' })}>
          <Bell />
          提醒{unread > 0 && <b className="badge">{unread}</b>}
        </button>
        <hr />
      </nav>
      <div className="history">
        <ErrorLine error={error} />
        {!error && !chats.length && <div className="empty-list">暂无历史对话</div>}
        {['今天', '昨天', '更早'].map((label) => {
          const group = chats.filter((chat) => day(chat.updated_at) === label)
          if (!group.length) return null
          return (
            <section key={label}>
              <button
                className="group"
                aria-expanded={!hidden[label]}
                onClick={() => hide({ ...hidden, [label]: !hidden[label] })}
              >
                {label}
                <ChevronDown className={hidden[label] ? 'folded' : ''} size={16} />
              </button>
              {!hidden[label] &&
                group.map((chat) => (
                  <div className={'chat-row ' + (active === chat.id ? 'active' : '')} key={chat.id}>
                    <button onClick={() => openChat(chat.id)} title={chat.title}>
                      <MessageSquareText size={17} />
                      <span>{chat.title}</span>
                    </button>
                    <Menu label={'管理 ' + chat.title} icon={<Ellipsis size={17} />}>
                      <button onClick={() => show({ type: 'rename', chat })}>
                        <Pencil />
                        重命名
                      </button>
                      <button className="danger" onClick={() => show({ type: 'delete', chat })}>
                        <Trash2 />
                        删除对话
                      </button>
                    </Menu>
                  </div>
                ))}
            </section>
          )
        })}
      </div>
      <div className="side-footer">
        <button onClick={() => show({ type: 'settings' })}>
          <Settings />
          设置
        </button>
      </div>
    </aside>
  )
}
