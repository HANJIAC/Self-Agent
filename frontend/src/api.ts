export type Conversation = { id: string; title: string; updated_at: string }
export type Edit = { name: string; version: string; old_text: string; new_text: string }
export type Mail = { recipient: string; subject: string; body: string }
export type Message = {
  id: number
  role: 'assistant' | 'user'
  content: string
  created_at: string
  file_edit: Edit | null
  edit_applied: boolean
  sources: string[]
  email_drafts: Mail[]
}
export type Reply = { user: Message; assistant: Message; pending_reminders: Reminder[] }
export type Reminder = {
  id: string
  task: string
  time: string
  scheduled_at: string
  recipient: string
  status: 'scheduled' | 'pending' | 'cancelled' | 'triggered'
  delivery: 'none' | 'skipped' | 'sending' | 'sent' | 'failed' | 'unknown'
  read_at: string | null
  conversation_id: string | null
}
type Endpoint = { model: string; base_url: string; api_key_set: boolean }
export type Settings = {
  llm: Endpoint & {
    provider: string
    embedding: Endpoint
    embedding_configured: boolean
    enabled_models: string[]
  }
  email: {
    smtp_server: string
    smtp_port: number
    username: string
    default_recipient: string
    password_set: boolean
  }
  kb: { chunk_size: number; chunk_overlap: number }
}
export type FileInfo = { name: string; size: number }
export type TextFile = FileInfo & { content: string; version: string }
export type DocumentInfo = { source: string; chunks: number }
export type Attachment = { source: string; text: string; truncated: boolean }
export type ChatUpload = { notice: string; attachments: Attachment[] }
export type Hit = { source: string; page: number | null; content: string }

const base = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8000/api/v1'
export class ApiError extends Error {
  status: number
  constructor(status: number, text: string) {
    super(text)
    this.status = status
  }
}

export async function request<T>(
  path: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const multipart = data instanceof FormData
  const response = await fetch(base + path, {
    method,
    signal,
    headers: data === undefined || multipart ? {} : { 'Content-Type': 'application/json' },
    body: multipart ? data : JSON.stringify(data),
  }).catch(() => {
    throw new ApiError(0, '无法连接后端，请检查服务是否已启动。')
  })
  if (response.status === 204) return undefined as T
  const body = await response.json().catch(() => null)
  if (!response.ok || body === null) {
    const detail = body?.detail
    const message = Array.isArray(detail)
      ? detail.map((e) => e.loc.slice(1).join('.') + ' ' + e.msg).join('；')
      : detail
    throw new ApiError(response.status, message || '服务请求失败（' + response.status + '）')
  }
  return body
}

function upload<T>(path: string, field: string, files: File[]) {
  const form = new FormData()
  files.forEach((file) => form.append(field, file))
  return request<T>(path, 'POST', form)
}

const conversations = '/conversations'
const files = '/files'
const documents = '/knowledge/documents'
const reminders = '/reminders'
const filePath = (name: string) => files + '/' + encodeURIComponent(name)
const messagePath = (id: string) => conversations + '/' + id + '/messages'

export type Skill = { name: string; description: string; enabled: boolean; paths: string[] }
const skillPath = (name: string) => '/skills/' + encodeURIComponent(name)
export const api = {
  skills: () => request<Skill[]>('/skills'),
  skill: (name: string) => request<Skill & { files: Record<string, string> }>(skillPath(name)),
  importSkill: (files: FormData, name?: string) =>
    request<Skill>(name ? skillPath(name) : '/skills', name ? 'PUT' : 'POST', files),
  enableSkill: (name: string, enabled: boolean) =>
    request<Skill>(skillPath(name), 'PATCH', { enabled }),
  deleteSkill: (name: string) => request<void>(skillPath(name), 'DELETE'),
  health: () => request<{ status: string }>('/health'),
  settings: () => request<Settings>('/settings'),
  configure: (patch: object) => request<Settings>('/settings', 'PATCH', patch),
  models: (data: { provider: string; base_url: string; api_key?: string }, signal: AbortSignal) =>
    request<string[]>('/settings/models', 'POST', data, signal),
  email: (mail: Mail) => request<{ recipient: string }>('/emails', 'POST', mail),
  conversations: () => request<Conversation[]>(conversations),
  create: (title: string) => request<Conversation>(conversations, 'POST', { title }),
  rename: (id: string, title: string) =>
    request<Conversation>(conversations + '/' + id, 'PATCH', { title }),
  deleteChat: (id: string) => request<void>(conversations + '/' + id, 'DELETE'),
  history: async (id: string, signal: AbortSignal) => {
    let rows: Message[] = []
    // 逆向翻页后合并，确保会话内搜索和导出覆盖完整历史。
    for (;;) {
      const before = rows.length ? '&before=' + rows[0].id : ''
      signal.throwIfAborted()
      const page = await request<Message[]>(
        messagePath(id) + '?limit=200' + before,
        'GET',
        undefined,
        signal,
      )
      rows = page.concat(rows)
      if (page.length < 200) return rows
    }
  },
  send: (
    id: string,
    content: string,
    editable_file?: string,
    model?: string,
    attachments?: Attachment[],
    mcp_servers?: string[],
    workflow_id?: string,
    run_id?: string,
  ) =>
    request<Reply>(messagePath(id), 'POST', {
      content,
      editable_file,
      model,
      attachments,
      mcp_servers,
      workflow_id,
      run_id,
    }),
  files: () => request<FileInfo[]>(files),
  read: (name: string) => request<TextFile>(filePath(name)),
  newFile: (name: string, content: string) => request<TextFile>(files, 'POST', { name, content }),
  upload: (file: File) => upload<TextFile>(files + '/upload', 'file', [file]),
  save: (file: TextFile) =>
    request<TextFile>(filePath(file.name), 'PUT', { version: file.version, content: file.content }),
  apply: (edit: Edit) => request<TextFile>(files + '/apply', 'POST', edit),
  documents: () => request<DocumentInfo[]>(documents),
  documentsUpload: (files: File[], contextOnly: boolean) =>
    upload<DocumentInfo[] | ChatUpload>(
      documents + (contextOnly ? '?context_only=true' : ''),
      'files',
      files,
    ),
  remove: (source: string) =>
    request<void>(documents + '?source=' + encodeURIComponent(source), 'DELETE'),
  clear: () => request<void>('/knowledge?confirm=true', 'DELETE'),
  search: (query: string) => request<Hit[]>('/knowledge/search', 'POST', { query }),
  summary: (source: string) =>
    request<{ source: string; summary: string }>('/knowledge/summary', 'POST', { source }),
  reminders: () => request<Reminder[]>(reminders),
  propose: (task: string, time: string, recipient: string) =>
    request<Reminder>(reminders, 'POST', { task, time, recipient }),
  action: (id: string, action: 'read' | 'confirm' | 'cancel') => {
    const path = reminders + '/' + id
    return action === 'cancel'
      ? request<Reminder>(path, 'DELETE')
      : request<Reminder>(path + '/' + action, 'POST')
  },
}
