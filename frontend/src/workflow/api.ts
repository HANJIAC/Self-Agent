import { useQuery } from '@tanstack/react-query'
import { request } from '../api'

export type Kind =
  | 'start'
  | 'end'
  | 'llm'
  | 'prompt'
  | 'variable'
  | 'tools'
  | 'condition'
  | 'loop'
  | 'knowledge'
  | 'skill'
  | 'mcp'
  | 'confirm'
  | 'parallel'
  | 'merge'
  | 'subflow'
export type Step = {
  id: string
  kind: Kind
  label: string
  x: number
  y: number
  prompt?: string
  model?: string
  temperature?: number
  history?: boolean
  mode?: 'calls' | 'contains' | 'equals' | 'nonempty'
  limit?: number
  ref?: string
  allowed?: string[]
  arguments?: Record<string, string>
}
export type Link = { source: string; target: string; port: 'next' | 'yes' | 'no' }
export type Flow = { version: 1; name: string; max_steps: number; nodes: Step[]; edges: Link[] }
export type Catalog = {
  enabled: boolean
  default_id: string | null
  items: { id: string; name: string; updated_at: string; count: number }[]
}
export type Progress = {
  events: {
    flow: string
    id: string
    label: string
    state: 'running' | 'done' | 'failed'
    ms?: number
  }[]
  tokens: number
  question: { key: string; text: string } | null
}
const base = '/workflows'
const keyParam = (key?: string) => (key ? '?key=' + encodeURIComponent(key) : '')
export const workflowKey = (id: string) => 'self-agent.workflow.' + id
export const workflows = {
  list: () => request<Catalog>(base),
  enable: (enabled: boolean) => request<void>(base + '/enabled', 'PUT', { enabled }),
  activate: (workflow_id: string | null) =>
    request<void>(base + '/default', 'PUT', { workflow_id }),
  read: (id: string) => request<Flow>(base + '/' + id),
  save: (flow: Flow, id?: string, activate = false) =>
    request<{ id: string }>(
      base + (id ? '/' + id : '') + '?activate=' + activate,
      id ? 'PUT' : 'POST',
      flow,
    ),
  remove: (id: string) => request<void>(base + '/' + id, 'DELETE'),
  validate: (flow: Flow, id?: string) =>
    request<void>(base + '/validate' + keyParam(id), 'POST', flow),
  debug: (definition: Flow, content: string, run_id: string, id?: string) =>
    request<Progress & { answer: string }>(base + '/debug' + keyParam(id), 'POST', {
      definition,
      content,
      run_id,
    }),
  progress: (id: string) => request<Progress>(base + '/runs/' + id),
  decide: (id: string, key: string, approved: boolean) =>
    request<void>(base + '/runs/' + id + '/decision', 'POST', { key, approved }),
}
export const useFlows = () => useQuery({ queryKey: ['workflows'], queryFn: workflows.list })
export const useProgress = (id: string) =>
  useQuery({
    queryKey: ['wf-run', id],
    enabled: !!id,
    queryFn: () => workflows.progress(id),
    refetchInterval: 450,
    gcTime: 0,
  })
