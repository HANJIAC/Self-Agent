import { create } from 'zustand'
import { api, type ChatUpload, type Attachment } from './api'

// 临时附件只放在页面内存中，空 ID 对应尚未创建的新会话。
type Contexts = Record<string, ChatUpload>
export const useAttachments = create<Contexts>(() => ({}))

export async function uploadDocuments(id: string, files: File[], contextOnly: boolean) {
  const result = await api.documentsUpload(files, contextOnly)
  if (Array.isArray(result)) return 'indexed'
  const previous = useAttachments.getState()[id]?.attachments || []
  const items = new Map(previous.map((item) => [item.source, item]))
  for (const item of result.attachments) items.set(item.source, item)
  if (items.size > 10) throw new Error('当前对话最多保留 10 个附件，请先移除部分文件再上传。')
  useAttachments.setState({ [id]: { notice: result.notice, attachments: [...items.values()] } })
  return 'attached'
}

export function removeAttachment(id: string, source?: string) {
  const current = useAttachments.getState()[id]
  if (!current) return
  const attachments = source ? current.attachments.filter((item) => item.source !== source) : []
  if (attachments.length) {
    useAttachments.setState({ [id]: { ...current, attachments } })
    return
  }
  const next = { ...useAttachments.getState() }
  delete next[id]
  useAttachments.setState(next, true)
}

export function moveNewAttachments(id: string) {
  const pending = useAttachments.getState()['']
  if (!pending) return
  useAttachments.setState({ [id]: pending })
  removeAttachment('')
}

// 短文件优先完整保留，剩余字符平均分配给长文件。移除附件后可恢复其他文件的额度。
export function fitContext(items: Attachment[]) {
  let remaining = 32000
  const sorted = items.map((item) => ({ ...item })).sort((a, b) => a.text.length - b.text.length)
  for (const [index, item] of sorted.entries()) {
    const limit = Math.floor(remaining / (sorted.length - index))
    const chars = Array.from(item.text)
    if (chars.length > limit) {
      item.text = chars.slice(0, limit).join('')
      item.truncated = true
    }
    remaining -= Math.min(chars.length, limit)
  }
  return sorted
}
