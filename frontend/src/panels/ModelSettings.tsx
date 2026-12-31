import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ChevronRight, Plus, RefreshCw, Star } from 'lucide-react'
import { api, type Settings } from '../api'
import { cache, errorText, useUI } from '../state'
import { ErrorLine } from '../ui'

type Connection = { provider: string; base_url: string; api_key?: string }
type Catalog = { ids: string[]; message?: string; busy?: boolean }
type Credentials = { api_key?: string }

// 密钥只随请求体传递，不写入查询键、浏览器存储或 URL。
function useCatalog(
  { provider, base_url, api_key }: Connection,
  canFetch: boolean,
  revision: number,
): Catalog {
  const [result, setResult] = useState<Catalog & { revision: number }>({ ids: [], revision: -1 })
  useEffect(() => {
    if (!canFetch) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const ids = await api.models({ provider, base_url, api_key }, controller.signal)
        if (!controller.signal.aborted)
          setResult({
            revision,
            ids,
            message: ids.length ? undefined : '服务没有返回模型，可手动添加。',
          })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ revision, ids: [], message: errorText(error) })
      }
    }, 600)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [provider, base_url, api_key, canFetch, revision])
  if (!canFetch) return { ids: [] }
  return result.revision === revision ? result : { ids: [], busy: true }
}

function KeyField({
  label,
  present,
  value,
  change,
}: {
  label: string
  present: boolean
  value?: string
  change: (v: string | undefined) => void
}) {
  const clearing = value === '' && present
  return (
    <div className="full">
      <label>
        {label}
        <span className="secret">
          <input
            type="password"
            aria-label={label}
            autoComplete="new-password"
            disabled={clearing}
            value={value || ''}
            onChange={(e) => change(e.target.value || undefined)}
            placeholder={
              clearing ? '保存后清除' : present ? '已设置 · 留空保持原值' : '请输入 API Key'
            }
          />
          {present && (
            <button
              type="button"
              className="standard"
              onClick={() => change(clearing ? undefined : '')}
            >
              {clearing ? '撤销' : '清除'}
            </button>
          )}
        </span>
      </label>
    </div>
  )
}

export default function ModelSettings({ llm }: { llm: Settings['llm'] }) {
  const show = useUI((s) => s.show)
  const notify = useUI((s) => s.notify)
  const [provider, setProvider] = useState(llm.provider)
  const [address, setAddress] = useState(llm.base_url)
  const [key, setKey] = useState<string>()
  const [embedding, setEmbedding] = useState<Settings['llm']['embedding'] & Credentials>(
    llm.embedding,
  )
  const savedIds = llm.enabled_models || [llm.model]
  // 保留本次编辑中的手动项，取消勾选后仍能重新选回。
  const [localIds, setLocalIds] = useState(savedIds)
  const [enabled, setEnabled] = useState(savedIds)
  const [defaultId, setDefault] = useState(llm.model)
  const [search, setSearch] = useState('')
  const [revision, setRevision] = useState(0)
  const [useDefaultAddress, setUseDefaultAddress] = useState(false)
  const base_url = address.trim().replace(/\/+$/, '')
  const sameEndpoint = base_url === llm.base_url && (!!base_url || provider === llm.provider)
  const reuse = llm.api_key_set && sameEndpoint
  const hasKey = !!key?.trim() || (key === undefined && reuse)
  const validAddress = base_url
    ? /^https?:\/\/[^\s/]+/i.test(base_url)
    : ['qwen', 'deepseek'].includes(provider)
  const canFetch = hasKey && validAddress
  const connection = { provider: provider.trim(), base_url, api_key: key?.trim() }
  // 用户还没填地址时，先等其确认要使用内置的服务地址再发送新密钥。
  const confirmDefault = canFetch && !base_url && !!key && !useDefaultAddress
  const catalog = useCatalog(connection, canFetch && !confirmDefault, revision)
  const modelIds = [...new Set([...catalog.ids, ...localIds, ...enabled])]
  const query = search.trim().toLowerCase()
  const visible = modelIds.filter((name) => name.toLowerCase().includes(query))
  function catalogStatus() {
    if (confirmDefault)
      return `点击“刷新列表”使用 ${provider} 默认地址，或填写服务地址后重新输入密钥。`
    if (!canFetch) return '填好服务地址和 API Key 后自动获取。qwen 和 deepseek 可使用默认地址。'
    if (catalog.busy) return '正在查询服务商…'
    if (catalog.message) return catalog.message
    if (!catalog.ids.length) return '等待获取模型列表…'
    return `获取到 ${catalog.ids.length} 个模型，请勾选支持聊天和工具调用的模型。`
  }
  const save = useMutation({
    mutationFn: api.configure,
    gcTime: 0,
    onSuccess: (updated) => {
      cache.setQueryData(['settings'], updated)
      notify('模型设置已保存')
      show(null)
    },
  })
  function toggle(name: string) {
    const next = enabled.includes(name) ? enabled.filter((id) => id !== name) : [...enabled, name]
    setEnabled(next)
    if (!next.includes(defaultId)) setDefault(next[0] || '')
  }
  function add() {
    const name = search.trim()
    if (name && !enabled.includes(name)) {
      if (!modelIds.includes(name)) setLocalIds([...localIds, name])
      toggle(name)
    }
    setSearch('')
  }
  function switchEndpoint(nextProvider: string, nextAddress: string) {
    const normalized = nextAddress.trim().replace(/\/+$/, '')
    setRevision(revision + 1)
    setUseDefaultAddress(false)
    if (normalized !== base_url || (!normalized && nextProvider !== provider)) {
      setKey(undefined)
      const restore = normalized === llm.base_url && (!!normalized || nextProvider === llm.provider)
      if (!embedding.base_url)
        setEmbedding({
          ...embedding,
          model: restore ? llm.embedding.model : '',
          api_key: undefined,
        })
      setLocalIds(restore ? savedIds : [])
      setEnabled(restore ? savedIds : [])
      setDefault(restore ? llm.model : '')
      setSearch('')
    }
    setProvider(nextProvider)
    setAddress(nextAddress)
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!enabled.length || save.isPending) return
        save.mutate({
          llm: {
            ...connection,
            model: defaultId,
            enabled_models: enabled,
            embedding: {
              model: embedding.model,
              base_url: embedding.base_url,
              api_key: embedding.api_key?.trim(),
            },
          },
        })
      }}
    >
      <div className="panel-body model-settings">
        <div className="model-endpoint">
          <label>
            服务商
            <input
              list="providers"
              required
              value={provider}
              onChange={(e) => switchEndpoint(e.target.value, address)}
            />
          </label>
          <datalist id="providers">
            <option value="qwen" />
            <option value="deepseek" />
            <option value="custom" />
          </datalist>
          <label>
            服务地址
            <input
              type="url"
              placeholder="https://服务域名/v1"
              value={address}
              onChange={(e) => switchEndpoint(provider, e.target.value)}
              required={!['qwen', 'deepseek'].includes(provider)}
            />
          </label>
        </div>
        <KeyField
          label="API Key"
          present={reuse}
          value={key}
          change={(v) => {
            setRevision(revision + 1)
            setUseDefaultAddress(false)
            setKey(v)
          }}
        />
        <section className="catalog">
          <div className="row">
            <h3>聊天可用模型</h3>
            <small>已选 {enabled.length} 项</small>
            <div className="spacer" />
            <button
              type="button"
              className="standard"
              disabled={!canFetch || catalog.busy}
              onClick={() => {
                setUseDefaultAddress(true)
                setRevision(revision + 1)
              }}
            >
              <RefreshCw size={15} className={catalog.busy ? 'spin' : ''} />
              {catalog.busy ? '获取中' : '刷新列表'}
            </button>
          </div>
          <div className="row">
            <input
              type="search"
              aria-label="搜索或添加模型"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  add()
                }
              }}
              placeholder="搜索模型，或输入完整 ID 手动添加"
            />
            <button
              className="standard"
              type="button"
              onClick={add}
              disabled={!search.trim() || enabled.includes(search.trim())}
            >
              <Plus size={16} />
              添加
            </button>
          </div>
          <small role="status">{catalogStatus()}</small>
          <div className="model-list">
            {visible.map((name) => (
              <div key={name} className="model-row">
                <label>
                  <input
                    type="checkbox"
                    checked={enabled.includes(name)}
                    onChange={() => toggle(name)}
                  />
                  <span title={name}>{name}</span>
                </label>
                {enabled.includes(name) && (
                  <button
                    type="button"
                    title={'设为默认模型 ' + name}
                    className={defaultId === name ? 'default-model' : ''}
                    aria-pressed={defaultId === name}
                    onClick={() => setDefault(name)}
                  >
                    <Star size={14} fill={defaultId === name ? 'currentColor' : 'none'} />
                    {defaultId === name ? '默认' : '设为默认'}
                  </button>
                )}
              </div>
            ))}
            {!visible.length && (
              <small>{search ? '未找到匹配项' : '暂无模型，请获取或手动添加'}</small>
            )}
          </div>
          {!enabled.length && <small>请至少勾选一个聊天模型。</small>}
        </section>
        <details className="embedding">
          <summary>
            <ChevronRight size={16} />
            嵌入模型 <small>{embedding.model.trim() || '未配置 · 仅使用聊天上下文'}</small>
          </summary>
          <label>
            嵌入模型名称（可选）
            <input
              list="embedding-options"
              placeholder="留空时上传的文件不会写入向量库"
              value={embedding.model}
              onChange={(e) => setEmbedding({ ...embedding, model: e.target.value })}
            />
          </label>
          <datalist id="embedding-options">
            {catalog.ids.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <label>
            嵌入服务地址
            <input
              type="url"
              value={embedding.base_url}
              placeholder="默认沿用对话模型地址"
              onChange={(e) =>
                setEmbedding({ ...embedding, base_url: e.target.value, api_key: undefined })
              }
            />
          </label>
          <KeyField
            label="嵌入 API Key（同地址可留空）"
            present={
              llm.embedding.api_key_set &&
              embedding.base_url === llm.embedding.base_url &&
              (!!embedding.base_url || sameEndpoint)
            }
            value={embedding.api_key}
            change={(value) => setEmbedding({ ...embedding, api_key: value })}
          />
        </details>
        <small>凭据以明文保存在本地，更换服务地址后需重新填写。</small>
        <ErrorLine error={save.error} />
      </div>
      <footer className="panel-footer">
        <button type="button" className="standard" onClick={() => show(null)}>
          取消
        </button>
        <button className="primary" disabled={!enabled.length || save.isPending}>
          保存模型设置
        </button>
      </footer>
    </form>
  )
}
