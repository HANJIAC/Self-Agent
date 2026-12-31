import { useQuery } from '@tanstack/react-query'
import { request } from './api'

export type Server = {
  id: string
  name: string
  transport: 'stdio' | 'http'
  revision: string
  url: string
  command: string
  args: string[]
  cwd: string
  header_keys: string[]
  env_keys: string[]
  connected: boolean
  allowed: string[]
  tools: { name: string; description: string; schema: object; alias: string }[]
  logs: { event: string; time: string }[]
}
export type Pending = { id: string; server: string; tool: string; arguments: object }
const base = '/mcp/servers'
export const mcpKey = (id: string) => 'self-agent.mcp.' + id
export const mcp = {
  list: () => request<Server[]>(base),
  save: (body: object, id?: string) =>
    request<Server>(id ? base + '/' + id : base, id ? 'PATCH' : 'POST', body),
  importJSON: (body: object) => request<Server[]>('/mcp/import', 'POST', body),
  start: (row: Server, test: boolean) =>
    request<{ count: number }>(base + '/' + row.id + (test ? '/test' : '/connect'), 'POST', {
      confirmed: true,
      revision: row.revision,
    }),
  stop: (id: string) => request<void>(base + '/' + id + '/disconnect', 'POST', {}),
  remove: (id: string) => request<void>(base + '/' + id, 'DELETE'),
  authorize: (id: string, allowed: string[]) =>
    request<Server>(base + '/' + id + '/tools', 'PATCH', { allowed }),
  pending: (id: string) => request<Pending[]>('/mcp/pending/' + id),
  decide: (key: string, id: string, approved: boolean) =>
    request<void>('/mcp/decisions/' + key, 'POST', { conversation_id: id, approved }),
}
export const useServers = () => useQuery({ queryKey: ['mcp'], queryFn: mcp.list, staleTime: 0 })
