import { QueryClient, useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { api, type Conversation, type Mail, type Message } from './api'

// 仅迁移本应用的会话、模型偏好和确认记录，保留新版已写入的值。
for (const key of Object.keys(localStorage)) {
  if (!/^cyberhjc\.(active$|decisions$|model\.)/.test(key)) continue
  const next = key.replace(/^cyberhjc\./, 'self-agent.')
  const value = localStorage.getItem(key)
  if (value !== null && localStorage.getItem(next) === null) localStorage.setItem(next, value)
  localStorage.removeItem(key)
}

export const cache = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 10_000, refetchOnWindowFocus: false } },
})
export const refresh = (key: string) => cache.invalidateQueries({ queryKey: [key] })
export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: api.settings })
export const useSkills = () => useQuery({ queryKey: ['skills'], queryFn: api.skills })
export function insertSkill(id: string, name: string) {
  const state = useUI.getState()
  const old = state.drafts[id]
  const text = (old?.text || '').replace(/^\/(?:skill(?:\s+\S+)?\s*|$)/, '')
  state.draft(id, { ...old, text: '/skill ' + name + ' ' + text })
  state.show(null)
  requestAnimationFrame(() => document.getElementById('prompt')?.focus())
}
export const useFiles = () => useQuery({ queryKey: ['files'], queryFn: api.files, staleTime: 0 })
export const useReminders = () =>
  useQuery({ queryKey: ['reminders'], queryFn: api.reminders, refetchInterval: 10_000 })
export const useHistory = (id: string) =>
  useQuery({
    queryKey: ['messages', id],
    queryFn: ({ signal }) => api.history(id, signal),
    enabled: !!id,
  })

export type Panel =
  | { type: 'settings'; tab?: 'llm' | 'email' | 'kb' | 'advanced' }
  | { type: 'workflows' }
  | { type: 'files'; name?: string; sources?: string[] }
  | { type: 'knowledge'; source?: string }
  | { type: 'skills' }
  | { type: 'mcp' }
  | { type: 'reminders' }
  | { type: 'rename' | 'delete'; chat: Conversation }
  | { type: 'mail'; mail: Mail; token: string }
  | { type: 'diff'; message: Message }
  | { type: 'search' }
export type Draft = { text: string; editable?: string }
export const modelKey = (id: string) => 'self-agent.model.' + id
type State = {
  panel: Panel | null
  show: (panel: Panel | null) => void
  toast: string
  notify: (text: string) => void
  drafts: Record<string, Draft>
  draft: (id: string, value: Draft) => void
  decisions: Record<string, string>
  decide: (key: string, value: string) => void
}

let timer: number
export const useUI = create<State>((set) => ({
  panel: null,
  show: (panel) => set({ panel }),
  toast: '',
  notify: (text) => {
    window.clearTimeout(timer)
    set({ toast: text })
    timer = window.setTimeout(() => set({ toast: '' }), 3500)
  },
  drafts: {},
  draft: (id, value) => set((state) => ({ drafts: { ...state.drafts, [id]: value } })),
  decisions: JSON.parse(localStorage.getItem('self-agent.decisions') || '{}'),
  decide: (key, value) =>
    set((state) => {
      const decisions = { ...state.decisions, [key]: value }
      localStorage.setItem('self-agent.decisions', JSON.stringify(decisions))
      return { decisions }
    }),
}))

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试'
}

export const clock = (iso: string) => iso.slice(11, 16)
export const stamp = (iso: string) => iso.slice(0, 10) + ' ' + clock(iso)
