import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  Blocks,
  Cable,
  Check,
  ChevronDown,
  FileText,
  FolderClosed,
  LoaderCircle,
  Paperclip,
  Sparkle,
  Workflow,
  Settings,
  X,
} from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import { api } from './api'
import { mcpKey, useServers } from './mcp'
import { MCPMenu } from './MCPChat'
import { workflowKey, useFlows } from './workflow/api'
import { WorkflowMenu } from './workflow/Controls'
import { fitContext, removeAttachment, uploadDocuments, useAttachments } from './attachments'
import { modelKey, refresh, useFiles, useSettings, useUI, type Draft } from './state'
import { ErrorLine } from './ui'
import { useSkills, insertSkill } from './state'

type Props = {
  id: string
  busy: boolean
  send: (draft: Draft, model?: string, servers?: string[], workflow?: string) => Promise<void>
}
export default function Composer({ id, busy, send }: Props) {
  const current = useUI((s) => s.drafts[id])
  const draft = useUI((s) => s.draft)
  const show = useUI((s) => s.show)
  const input = useRef<HTMLTextAreaElement>(null)
  const chooser = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const text = current?.text || ''
  const editable = current?.editable
  const { data: settings } = useSettings()
  const contextOnly = !settings?.llm.embedding_configured
  const context = useAttachments((s) => s[id])
  const attachments = useMemo(() => fitContext(context?.attachments || []), [context])
  const { data: files = [], error } = useFiles()
  const [picker, setPicker] = useState<
    'mention' | 'access' | 'model' | 'skill' | 'mcp' | 'workflow' | null
  >(null)
  const servers = useServers()
  const flows = useFlows()
  const [choice, setChoice] = useState(() =>
    id ? localStorage.getItem(workflowKey(id)) || '' : '',
  )
  const waitingForFlow = flows.isPending || (!!choice && !flows.data)
  const flowName =
    choice === 'react'
      ? '原生 ReAct'
      : flows.data?.items.find((i) => i.id === (choice || flows.data?.default_id))?.name ||
        (choice ? '流程已删除' : '工作流')
  const [selected, setSelected] = useState<string[]>(() =>
    id ? JSON.parse(localStorage.getItem(mcpKey(id)) || '[]') : [],
  )
  const activeServers = selected.filter((key) =>
    servers.data?.some((s) => s.id === key && s.connected && s.allowed.length),
  )
  const skills = useSkills()
  const [cursor, setCursor] = useState(0)
  const [highlight, choose] = useState(0)
  const [selectedModel, setModel] = useState(() => (id ? localStorage.getItem(modelKey(id)) : null))
  const models = settings?.llm.enabled_models || []
  const override = selectedModel && models.includes(selectedModel) ? selectedModel : undefined
  const model = override || settings?.llm.model || '模型设置'
  const fragment = text.slice(0, cursor).match(/@([^@\s]*)$/)?.[1]
  const options = files.filter(
    (f) => picker !== 'mention' || f.name.toLowerCase().includes((fragment || '').toLowerCase()),
  )
  useEffect(() => {
    if (input.current) {
      input.current.style.height = 'auto'
      input.current.style.height = input.current.scrollHeight + 'px'
    }
  }, [text])
  useEffect(() => {
    if (!busy && !useUI.getState().panel && document.activeElement === document.body)
      input.current?.focus()
  }, [busy])
  useEffect(() => {
    function away(e: PointerEvent) {
      if (!container.current?.contains(e.target as Node)) setPicker(null)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [])

  function mention(name: string, at = text.length, count = 0) {
    const before = text.slice(0, at - count)
    const inserted = before + (before && !/\s$/.test(before) ? ' ' : '') + '@' + name + ' '
    draft(id, { text: inserted + text.slice(at), editable })
    setPicker(null)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(inserted.length, inserted.length)
    })
  }
  function selectFile(name: string) {
    if (picker === 'mention') {
      mention(name, cursor, (fragment?.length || 0) + 1)
    } else {
      setPicker(null)
      if (name && !text.includes(name)) draft(id, { text: '@' + name + ' ' + text, editable: name })
      else draft(id, { text, editable: name || undefined })
      input.current?.focus()
    }
  }
  const upload = useMutation({
    mutationFn: async (batch: File[]) => {
      if (contextOnly) {
        await uploadDocuments(id, batch, true)
        return
      }
      const file = await api.upload(batch[0])
      void refresh('files')
      mention(file.name)
    },
  })
  function submit() {
    if (busy || !text.trim() || upload.isPending || waitingForFlow) return
    setPicker(null)
    upload.reset()
    void send({ text, editable }, override, activeServers, flows.data?.enabled ? choice : undefined)
  }
  return (
    <div
      className="compose-shell"
      ref={container}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setPicker(null)
      }}
    >
      <ErrorLine error={upload.error} />
      {flows.error && (
        <div className="row">
          <ErrorLine error={flows.error} />
          <button className="link" onClick={() => void flows.refetch()}>
            重新加载工作流
          </button>
        </div>
      )}
      {picker === 'workflow' && flows.data?.enabled ? (
        <WorkflowMenu
          data={flows.data}
          value={choice}
          change={(value) => {
            if (id) localStorage.setItem(workflowKey(id), value)
            setChoice(value)
            setPicker(null)
          }}
        />
      ) : picker === 'mcp' ? (
        <MCPMenu
          selected={activeServers}
          change={(next) => {
            setSelected(next)
            if (id) localStorage.setItem(mcpKey(id), JSON.stringify(next))
          }}
          close={() => setPicker(null)}
        />
      ) : picker === 'skill' ? (
        <div className="popup picker skill-menu">
          <strong>本轮使用 Skill</strong>
          <ErrorLine error={skills.error} />
          {skills.data
            ?.filter((item) => item.enabled)
            .map((item) => (
              <button
                key={item.name}
                onClick={() => {
                  insertSkill(id, item.name)
                  setPicker(null)
                }}
              >
                <Blocks size={16} />
                <span>
                  {item.name}
                  <small>{item.description}</small>
                </span>
              </button>
            ))}
          {skills.data && !skills.data.some((item) => item.enabled) && (
            <small>暂无已启用的 Skill</small>
          )}
          <hr />
          <button
            onClick={() => {
              setPicker(null)
              show({ type: 'skills' })
            }}
          >
            <Settings size={16} />
            管理 Skill
          </button>
        </div>
      ) : picker === 'model' ? (
        <div className="popup picker model-menu">
          <strong>当前对话模型</strong>
          {models.map((name) => (
            <button
              key={name}
              aria-pressed={model === name}
              className={model === name ? 'chosen' : ''}
              onClick={() => {
                setModel(name)
                if (id) localStorage.setItem(modelKey(id), name)
                setPicker(null)
                input.current?.focus()
              }}
            >
              <Check size={16} className={name === model ? '' : 'invisible'} />
              <span>{name}</span>
              {name === settings?.llm.model && <small>默认</small>}
            </button>
          ))}
          <hr />
          <button
            onClick={() => {
              setPicker(null)
              show({ type: 'settings', tab: 'llm' })
            }}
          >
            <Settings size={16} />
            管理可用模型
          </button>
        </div>
      ) : (
        picker && (
          <div className="popup picker">
            <strong>{picker === 'mention' ? '引用工作区文件' : '本轮文件权限'}</strong>
            {picker === 'access' && (
              <button onClick={() => selectFile('')}>
                <Check className={editable ? 'invisible' : ''} />
                修改前需要确认
              </button>
            )}
            {picker === 'access' && <small>选择一个文件，允许本轮直接修改</small>}
            {options.map((f, i) => (
              <button
                key={f.name}
                className={
                  (picker === 'access' ? f.name === editable : i === highlight) ? 'chosen' : ''
                }
                onClick={() => selectFile(f.name)}
              >
                <FileText />
                {f.name}
              </button>
            ))}
            {!options.length && <small>{error?.message || '没有匹配的文本文件'}</small>}
            <hr />
            <button
              onClick={() => {
                setPicker(null)
                show({ type: 'files' })
              }}
            >
              <FolderClosed />
              打开文件工作区
            </button>
          </div>
        )
      )}
      <div className="composer">
        {context && (
          <div className="context-attachments">
            <div className="row">
              {attachments.map((item) => (
                <button
                  key={item.source}
                  className="standard"
                  title={'移除附件 ' + item.source}
                  onClick={() => removeAttachment(id, item.source)}
                >
                  <FileText size={15} />
                  <span>{item.source}</span>
                  {item.truncated && <small>仅前 {Array.from(item.text).length} 字</small>}
                  <X size={14} />
                </button>
              ))}
            </div>
            <small role="status">{context.notice}发送消息时附带，刷新后清空。</small>
          </div>
        )}
        {editable && (
          <button className="permission" onClick={() => draft(id, { text })}>
            本轮允许修改 {editable}
            <X size={14} />
          </button>
        )}
        <textarea
          onFocus={() => setPicker(null)}
          id="prompt"
          ref={input}
          autoFocus
          disabled={busy || upload.isPending}
          rows={1}
          maxLength={32000}
          aria-label="消息"
          value={text}
          placeholder={busy ? '正在等待回答…' : '输入消息，或用 @ 引用文件'}
          onChange={(e) => {
            const { value, selectionStart } = e.target
            draft(id, { text: value, editable })
            setCursor(selectionStart)
            choose(0)
            const mentions = /(^|\s)@[^\s@]*$/.test(value.slice(0, selectionStart))
            if (mentions && !picker) void refresh('files')
            setPicker(mentions ? 'mention' : /^\/(skill\s*)?$/.test(value) ? 'skill' : null)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Escape') {
              setPicker(null)
              return
            }
            if (picker === 'mention' && options.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                const index =
                  (highlight + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
                choose(index)
                requestAnimationFrame(() =>
                  container.current?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' }),
                )
                return
              }
              if (e.key === 'Tab' || e.key === 'Enter') {
                e.preventDefault()
                selectFile(options[highlight].name)
                return
              }
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="compose-actions">
          <input
            ref={chooser}
            type="file"
            hidden
            accept={contextOnly ? '.txt,.md,.pdf' : '.txt,.md'}
            multiple={contextOnly}
            onChange={(e) => {
              const batch = Array.from(e.target.files || [])
              if (batch.length) upload.mutate(batch)
              e.target.value = ''
            }}
          />
          <button
            title={
              contextOnly ? '上传聊天附件（仅用于当前对话，不写入向量库）' : '上传文本文件并引用'
            }
            disabled={busy || upload.isPending}
            onClick={() => chooser.current?.click()}
          >
            {upload.isPending ? <LoaderCircle className="spin" /> : <Paperclip />}
          </button>
          <button
            title="工作区与本轮写入权限"
            disabled={busy}
            onClick={() => setPicker(picker === 'access' ? null : 'access')}
          >
            <FolderClosed />
            <span>工作区</span>
            <ChevronDown size={15} />
          </button>
          <button
            disabled={busy}
            title="调用 Skill"
            aria-expanded={picker === 'skill'}
            onClick={() => setPicker(picker === 'skill' ? null : 'skill')}
          >
            <Blocks />
            <span>Skill</span>
            <ChevronDown size={15} />
          </button>
          <button
            disabled={busy}
            title="选择 MCP 服务"
            aria-expanded={picker === 'mcp'}
            onClick={() => setPicker(picker === 'mcp' ? null : 'mcp')}
          >
            <Cable />
            <span>MCP{activeServers.length ? ' · ' + activeServers.length : ''}</span>
            <ChevronDown size={15} />
          </button>
          {flows.data?.enabled && (
            <button
              disabled={busy}
              className="flow-choice"
              title="选择工作流"
              aria-expanded={picker === 'workflow'}
              onClick={() => setPicker(picker === 'workflow' ? null : 'workflow')}
            >
              <Workflow />
              <span>{flowName}</span>
              <ChevronDown size={15} />
            </button>
          )}
          <i className="divider" />
          <button
            title="切换对话模型"
            aria-expanded={picker === 'model'}
            className="model"
            disabled={busy}
            onClick={() => setPicker(picker === 'model' ? null : 'model')}
          >
            <Sparkle />
            <span>{model === 'qwen-max' ? 'Qwen Max' : model}</span>
            <ChevronDown size={15} />
          </button>
          <div className="spacer" />
          <button
            className="send primary"
            title="发送消息 (Enter)"
            disabled={busy || !text.trim() || upload.isPending || waitingForFlow}
            onClick={submit}
          >
            {busy ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        </div>
      </div>
    </div>
  )
}
