import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronUp,
  X,
  Search,
  FileText,
  Ellipsis,
  PanelLeft,
  Pencil,
  Trash2,
  Download,
  Bell,
} from 'lucide-react'
import { api, type Conversation, type Message } from './api'
import { fitContext, moveNewAttachments, useAttachments } from './attachments'
import {
  useUI,
  useHistory,
  useReminders,
  refresh,
  errorText,
  cache,
  modelKey,
  type Draft,
} from './state'
import { Menu, Busy, ErrorLine } from './ui'
import Sidebar from './Sidebar'
import Composer from './Composer'
import Thread from './Thread'
import Panels from './panels/Panels'

function download(chat: Conversation, messages: Message[]) {
  const text = messages
    .map((m) => '## ' + (m.role === 'assistant' ? 'CyberHjc' : '我') + '\n\n' + m.content)
    .join('\n\n')
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  anchor.download = chat.title + '.md'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 5000)
}

export default function App() {
  const [selected, select] = useState<string | null>(() => localStorage.getItem('cyberhjc.active'))
  const [sidebar, toggle] = useState(() => innerWidth > 760)
  const [filter, search] = useState<string | null>(null)
  const [tasks, setTasks] = useState<Record<string, { text?: string; error?: string }>>({})
  const [creating, setCreating] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const show = useUI((s) => s.show)
  const toast = useUI((s) => s.toast)
  const draft = useUI((s) => s.draft)
  const health = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 8000 })
  const { data: chats = [], error: chatError } = useQuery({
    queryKey: ['conversations'],
    queryFn: api.conversations,
  })
  const { data: reminders = [] } = useReminders()
  const unread = reminders.filter((r) => r.status === 'triggered' && !r.read_at).length
  const current = selected === '' ? undefined : chats.find((c) => c.id === selected) || chats[0]
  const id = current?.id || ''
  const history = useHistory(id)
  const rows = history.data || []
  const task = tasks[id]
  const online = health.isSuccess
  const wasOffline = useRef(false)
  useEffect(() => {
    const view = window.matchMedia('(max-width: 760px)')
    function resize() {
      toggle(!view.matches)
    }
    view.addEventListener('change', resize)
    return () => view.removeEventListener('change', resize)
  }, [])
  useEffect(() => {
    if (online && wasOffline.current)
      void cache.invalidateQueries({ predicate: (q) => q.state.status === 'error' })
    wasOffline.current = health.isError
  }, [online, health.isError])

  const openChat = useCallback(
    (next: string) => {
      select(next)
      localStorage.setItem('cyberhjc.active', next)
      setMinimized(false)
      search(null)
      show(null)
      if (innerWidth <= 760) toggle(false)
      requestAnimationFrame(() => document.getElementById('prompt')?.focus())
    },
    [show],
  )

  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (useUI.getState().panel || !(event.ctrlKey || event.metaKey)) return
      switch (event.key.toLowerCase()) {
        case 'k':
          event.preventDefault()
          show({ type: 'search' })
          break
        case 'n':
          event.preventDefault()
          openChat('')
          break
        case 'f':
          if (id) {
            event.preventDefault()
            search('')
          }
          break
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [id, show, openChat])

  async function send(value: Draft, model?: string) {
    const text = value.text.trim()
    if (!text || task?.text || creating) return
    search(null)
    let target = id
    if (target) select(target)
    try {
      if (!target) {
        setCreating(true)
        const chat = await api.create(Array.from(text.replace(/\s+/g, ' ')).slice(0, 28).join(''))
        cache.setQueryData<Conversation[]>(['conversations'], (prev = []) => [chat, ...prev])
        cache.setQueryData(['messages', chat.id], [])
        target = chat.id
        moveNewAttachments(target)
        if (model) localStorage.setItem(modelKey(target), model)
        openChat(target)
        setCreating(false)
      }
      draft(id, { text: '' })
      setTasks((prev) => ({ ...prev, [target]: { text } }))
      const context = useAttachments.getState()[target]
      const result = await api.send(
        target,
        text,
        value.editable,
        model,
        context && fitContext(context.attachments),
      )
      await cache.cancelQueries({ queryKey: ['messages', target] })
      cache.setQueryData<Message[]>(['messages', target], (prev = []) => [
        ...prev.filter((m) => m.id < result.user.id),
        result.user,
        result.assistant,
      ])
      setTasks((prev) => ({ ...prev, [target]: {} }))
      void refresh('reminders')
      void refresh('conversations')
      if (result.assistant.edit_applied) void refresh('files')
    } catch (e) {
      setCreating(false)
      draft(target, { text: value.text })
      setTasks((prev) => ({ ...prev, [target]: { error: errorText(e) } }))
    }
  }

  return (
    <div className={'app' + (sidebar ? ' side-visible' : '') + (minimized ? ' minimized' : '')}>
      <header className="window">
        <img src="/favicon.svg" alt="" />
        <span>CyberHjc</span>
        <div className="actions">
          <button
            title={minimized ? '展开窗口' : '收起窗口'}
            onClick={() => setMinimized(!minimized)}
          >
            {minimized ? <ChevronUp /> : <ChevronDown />}
          </button>
          <button
            title="切换全屏"
            onClick={() => {
              void (
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen()
              ).catch(() => useUI.getState().notify('浏览器未允许全屏'))
            }}
          >
            <ChevronUp />
          </button>
          <button title="关闭当前会话视图" onClick={() => openChat('')}>
            <X />
          </button>
        </div>
      </header>
      {minimized && (
        <button className="restore" onClick={() => setMinimized(false)}>
          展开 CyberHjc
        </button>
      )}
      <div className="layout">
        {sidebar && (
          <>
            <button className="scrim" aria-label="关闭侧边栏" onClick={() => toggle(false)} />
            <Sidebar
              chats={chats}
              active={id}
              openChat={openChat}
              unread={unread}
              error={chatError}
            />
          </>
        )}
        <main>
          <header className="toolbar">
            <button title="切换侧边栏" onClick={() => toggle(!sidebar)}>
              <PanelLeft />
            </button>
            <i className="divider" />
            <h1>{current?.title || '新对话'}</h1>
            {current && (
              <button title="重命名会话" onClick={() => show({ type: 'rename', chat: current })}>
                <Pencil size={16} />
              </button>
            )}
            <div className="spacer" />
            <button
              title="搜索当前对话"
              disabled={!id}
              onClick={() => search(filter === null ? '' : null)}
            >
              <Search />
            </button>
            <button
              title="会话文件"
              onClick={() =>
                show({ type: 'files', sources: [...new Set(rows.flatMap((m) => m.sources))] })
              }
            >
              <FileText />
            </button>
            <Menu label="更多会话操作" icon={<Ellipsis />}>
              <button onClick={() => show({ type: 'reminders' })}>
                <Bell />
                提醒管理
              </button>
              <button
                disabled={!current || !rows.length}
                onClick={() => current && download(current, rows)}
              >
                <Download />
                导出为 Markdown
              </button>
              <button
                className="danger"
                disabled={!current || !!task?.text}
                onClick={() => current && show({ type: 'delete', chat: current })}
              >
                <Trash2 />
                删除对话
              </button>
            </Menu>
          </header>
          {filter !== null && (
            <div className="find">
              <Search />
              <input
                autoFocus
                placeholder="查找当前对话"
                value={filter}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') search(null)
                }}
              />
              <button title="退出搜索" onClick={() => search(null)}>
                <X />
              </button>
            </div>
          )}
          {id && history.isPending ? (
            <div className="center">
              <Busy />
            </div>
          ) : (
            <Thread
              key={'thread-' + id}
              messages={rows}
              filter={filter || ''}
              sending={task?.text}
              pending={reminders.filter((r) => r.status === 'pending' && r.conversation_id === id)}
              error={history.error}
            />
          )}
          {task?.error && (
            <div className="send-error">
              <ErrorLine error={task.error} />
              <button className="link" onClick={() => show({ type: 'settings' })}>
                检查设置
              </button>
              <button
                title="关闭错误提示"
                onClick={() => setTasks((prev) => ({ ...prev, [id]: {} }))}
              >
                <X size={16} />
              </button>
            </div>
          )}
          <Composer
            key={'composer-' + id}
            id={id}
            busy={!!task?.text || creating || (!!id && history.isPending)}
            send={send}
          />
        </main>
      </div>
      <footer className="status">
        <button onClick={() => void cache.invalidateQueries()} title="刷新数据">
          <i className={online ? 'online' : health.isPending ? 'waiting' : 'offline'} />
          {online ? '服务已连接' : health.isPending ? '连接中' : '服务未连接 · 重试'}
        </button>
        <div className="spacer" />
        <button onClick={() => show({ type: 'files' })}>本地工作区</button>
      </footer>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      <Panels chats={chats} active={id} openChat={openChat} />
    </div>
  )
}
