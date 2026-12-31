import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  Cable,
  Plus,
  ArrowLeft,
  Trash2,
  FileJson,
  Plug,
  Unplug,
  FlaskConical,
  Pencil,
} from 'lucide-react'
import { mcp, useServers, type Server } from '../mcp'
import { refresh, useUI } from '../state'
import { Modal, Busy, ErrorLine } from '../ui'

type Run = (operation: () => Promise<string>) => void
type ActionProps = { run: Run; busy: boolean }
function parse(text: string) {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('JSON 格式错误，请检查引号、逗号和路径转义。')
  }
}
function Editor({ row, run, busy }: { row?: Server } & ActionProps) {
  const [transport, set] = useState(row?.transport || 'http')
  const local = transport === 'stdio'
  const keys = local ? row?.env_keys : row?.header_keys
  return (
    <form
      className="mcp-form"
      onSubmit={(e) => {
        e.preventDefault()
        const fields = new FormData(e.currentTarget)
        const get = (key: string) => String(fields.get(key) || '').trim()
        run(async () => {
          const values = get('values') ? parse(get('values')) : {}
          if (
            !values ||
            Array.isArray(values) ||
            typeof values !== 'object' ||
            Object.values(values).some((v) => typeof v !== 'string')
          )
            throw new Error('请求头和环境变量需使用 JSON 字符串键值对。')
          const token = get('token')
          if (token) values.Authorization = 'Bearer ' + token
          const secrets = get('values') || token ? values : undefined
          const options = local
            ? {
                command: get('command'),
                args: get('args') ? parse(get('args')) : [],
                cwd: get('cwd'),
                env: secrets,
              }
            : { url: get('url'), headers: secrets }
          await mcp.save({ name: get('name'), transport, ...options }, row?.id)
          return '已保存，连接后请选择工具'
        })
      }}
    >
      <div className="mcp-fields">
        <label>
          服务名称
          <input
            name="name"
            required
            maxLength={80}
            defaultValue={row?.name}
            placeholder="例如 文档检索"
          />
        </label>
        <label>
          连接方式
          <select value={transport} onChange={(e) => set(e.target.value as Server['transport'])}>
            <option value="http">Streamable HTTP</option>
            <option value="stdio">本地进程 · stdio</option>
          </select>
        </label>
      </div>
      {local ? (
        <>
          <label>
            启动程序
            <input
              name="command"
              required
              defaultValue={row?.command}
              placeholder="程序绝对路径或 python"
            />
          </label>
          <label>
            启动参数（JSON 数组）
            <input
              name="args"
              defaultValue={JSON.stringify(row?.args || [])}
              placeholder='["D:/example/server.py"]'
            />
          </label>
          <label>
            工作目录
            <input name="cwd" defaultValue={row?.cwd} placeholder="默认使用项目根目录" />
          </label>
          <small>
            本地程序拥有当前用户权限。仅运行可信程序，勿在参数中填写密钥。npx、uvx
            等可能自动下载依赖。
          </small>
        </>
      ) : (
        <>
          <label>
            服务地址
            <input
              name="url"
              type="url"
              required
              defaultValue={row?.url}
              placeholder="https://example.com/mcp"
            />
          </label>
          <label>
            Bearer Token（可选）
            <input
              name="token"
              type="password"
              autoComplete="new-password"
              placeholder="仅填令牌，自动添加 Bearer 前缀"
            />
          </label>
        </>
      )}
      <label>
        {local ? '环境变量' : '自定义请求头'}（可选 JSON 对象）
        <textarea
          key={transport}
          autoComplete="off"
          name="values"
          rows={3}
          placeholder={local ? '{"API_KEY":"…"}' : '{"X-API-Key":"…"}'}
        />
      </label>
      <small>
        凭据明文保存在本地 SQLite 中。{keys?.length ? '已配置 ' + keys.join('、') + '。' : ''}
        留空沿用同一目标的凭据，填写将整体替换，输入 <code>{'{}'}</code>{' '}
        清除。修改服务将重置工具授权。
      </small>
      <div className="row">
        <div className="spacer" />
        <button className="primary" disabled={busy}>
          保存服务
        </button>
      </div>
    </form>
  )
}

function ImportForm({ run, busy }: ActionProps) {
  return (
    <form
      className="mcp-form"
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        run(async () => {
          const rows = await mcp.importJSON(parse(String(data.get('json'))))
          return '已导入 ' + rows.length + ' 个服务，尚未连接'
        })
      }}
    >
      <label>
        粘贴 MCP 配置
        <textarea
          name="json"
          rows={10}
          required
          spellCheck={false}
          placeholder={
            '{\n  "mcpServers": {\n    "docs": { "url": "https://example.com/mcp" }\n  }\n}'
          }
        />
      </label>
      <small>
        支持 stdio 和 Streamable HTTP。导入不会启动程序或连接网络。凭据明文存储，仅在 env 或 headers
        中填写，不要放入命令行参数。
      </small>
      <div className="row">
        <div className="spacer" />
        <button disabled={busy} className="primary">
          确认导入
        </button>
      </div>
    </form>
  )
}

function Tools({ row, run, busy }: { row: Server } & ActionProps) {
  const [names, select] = useState(row.allowed)
  const [filter, setFilter] = useState('')
  return (
    <>
      <div className="row">
        <input
          type="search"
          placeholder="搜索工具"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <small>
          已选 {names.length} / {row.tools.length}
        </small>
        <button disabled={busy} className="standard" onClick={() => select([])}>
          清空选择
        </button>
        <button
          disabled={busy}
          className="primary"
          onClick={() =>
            run(async () => {
              await mcp.authorize(row.id, names)
              return '已保存工具授权'
            })
          }
        >
          保存授权
        </button>
      </div>
      <small>授权后还需在聊天中选择该服务。每次调用前会单独确认参数。</small>
      {row.tools
        .filter((t) => (t.name + ' ' + t.description).toLowerCase().includes(filter.toLowerCase()))
        .map((tool) => (
          <div key={tool.name} className="mcp-tool">
            <label>
              <input
                type="checkbox"
                aria-label={tool.name}
                checked={names.includes(tool.name)}
                onChange={(e) =>
                  select(
                    e.target.checked ? [...names, tool.name] : names.filter((n) => n !== tool.name),
                  )
                }
              />
              <strong>{tool.name}</strong>
            </label>
            <small>{tool.description}</small>
            <details>
              <summary>输入参数</summary>
              <pre>{JSON.stringify(tool.schema, null, 2)}</pre>
            </details>
          </div>
        ))}
      {!row.tools.length && <small>服务未提供工具。</small>}
    </>
  )
}

type Page = 'list' | 'add' | 'edit' | 'import' | 'tools' | 'logs'
const titles = {
  list: 'MCP 服务',
  add: '添加服务',
  edit: '编辑服务',
  import: '导入 JSON',
  tools: '工具授权',
  logs: '运行日志',
}
export default function MCPPanel() {
  const servers = useServers()
  const [page, setPage] = useState<Page>('list')
  const [key, choose] = useState('')
  const [filter, setFilter] = useState('')
  const [message, setMessage] = useState('')
  const rows = servers.data || []
  const selected = rows.find((r) => r.id === key)
  const show = useUI((s) => s.show)
  const operation = useMutation({
    mutationFn: (fn: () => Promise<string>) => fn(),
    gcTime: 0,
    onSuccess: (msg) => {
      setMessage(msg)
      setPage('list')
      setFilter('')
    },
    onSettled: () => refresh('mcp'),
  })
  const busy = operation.isPending
  function open(next: Page, id = '') {
    operation.reset()
    setMessage('')
    setPage(next)
    choose(id)
  }
  const run: Run = (fn) => {
    setMessage('')
    operation.mutate(fn)
  }
  function start(row: Server, test: boolean) {
    const target =
      row.transport === 'stdio'
        ? '将以当前用户权限运行本地程序，可能下载依赖。仅继续运行可信程序。\n程序：' +
          row.command +
          '\n参数：' +
          JSON.stringify(row.args) +
          '\n目录：' +
          (row.cwd || '项目根目录') +
          '\n环境变量：' +
          row.env_keys.join('、')
        : '将连接 ' + row.url + '\n请求头：' + row.header_keys.join('、')
    if (!window.confirm((test ? '测试连接' : '连接服务') + ' · ' + row.name + '\n\n' + target))
      return
    run(async () => {
      const result = await mcp.start(row, test)
      return (
        (test ? '测试通过，已关闭测试连接' : '已连接 ' + row.name) +
        ' · 发现 ' +
        result.count +
        ' 个工具'
      )
    })
  }
  return (
    <Modal
      title={titles[page] + (page !== 'list' && selected ? ' · ' + selected.name : '')}
      wide
      close={() => {
        if (!busy) show(null)
      }}
    >
      <div className="panel-body mcp-body">
        {page !== 'list' && (
          <div className="row">
            <button className="standard" disabled={busy} onClick={() => open('list')}>
              <ArrowLeft size={15} />
              返回列表
            </button>
          </div>
        )}
        {message && (
          <div role="status" className="context-info">
            {message}
          </div>
        )}
        {busy && <Busy label="正在处理…" />}
        <ErrorLine error={servers.error || operation.error} />
        {page === 'list' && (
          <>
            <div className="row">
              <input
                type="search"
                aria-label="搜索 MCP 服务"
                placeholder="搜索服务"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <button className="standard" disabled={busy} onClick={() => open('import')}>
                <FileJson size={16} />
                导入 JSON
              </button>
              <button className="primary" disabled={busy} onClick={() => open('add')}>
                <Plus size={16} />
                添加服务
              </button>
            </div>
            <small>
              {rows.length} 个服务 · {rows.filter((r) => r.connected).length} 个已连接 ·
              重启后需手动连接
            </small>
            {servers.isPending ? (
              <Busy />
            ) : (
              !rows.length && (
                <div className="mcp-empty">
                  <Cable size={32} />
                  <strong>还没有 MCP 服务</strong>
                  <small>添加本地程序或 HTTP 地址，连接后勾选允许使用的工具。</small>
                </div>
              )
            )}
            {rows
              .filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()))
              .map((row) => (
                <section className="stack" key={row.id}>
                  <div className="row">
                    <Cable size={18} />
                    <strong>{row.name}</strong>
                    <small>{row.transport === 'stdio' ? 'stdio' : 'Streamable HTTP'}</small>
                    <div className="spacer" />
                    <small className={row.connected ? 'added' : ''}>
                      {row.connected
                        ? '● 已连接 · 已授权 ' + row.allowed.length + ' / ' + row.tools.length
                        : '○ 未连接'}
                    </small>
                  </div>
                  <small>{row.url || row.command}</small>
                  <div className="row">
                    {row.connected ? (
                      <>
                        <button
                          className="standard"
                          disabled={busy}
                          onClick={() => open('tools', row.id)}
                        >
                          工具授权
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await mcp.stop(row.id)
                              return '已断开连接'
                            })
                          }
                        >
                          <Unplug size={16} />
                          断开
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="standard"
                          disabled={busy}
                          onClick={() => start(row, false)}
                        >
                          <Plug size={16} />
                          连接
                        </button>
                        <button disabled={busy} onClick={() => start(row, true)}>
                          <FlaskConical size={16} />
                          测试连接
                        </button>
                        <button disabled={busy} onClick={() => open('edit', row.id)}>
                          <Pencil size={15} />
                          编辑
                        </button>
                      </>
                    )}
                    <button disabled={busy} onClick={() => open('logs', row.id)}>
                      日志
                    </button>
                    <div className="spacer" />
                    <button
                      className="danger"
                      title={'删除服务 ' + row.name}
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm('断开并删除服务「' + row.name + '」及其配置？'))
                          run(async () => {
                            await mcp.remove(row.id)
                            return '服务已删除'
                          })
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </section>
              ))}
          </>
        )}
        {(page === 'add' || page === 'edit') && <Editor row={selected} run={run} busy={busy} />}
        {page === 'import' && <ImportForm run={run} busy={busy} />}
        {page === 'tools' && selected && <Tools row={selected} run={run} busy={busy} />}
        {page === 'logs' && selected && (
          <>
            <small>仅保留本次运行最近 40 条事件，不记录参数与返回内容。</small>
            {selected.logs.map((l, i) => (
              <div className="row" key={i}>
                <time>{l.time.replace('T', ' ')}</time>
                {l.event}
              </div>
            ))}
          </>
        )}
      </div>
    </Modal>
  )
}
