import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { BookOpen, FileText, Search, Trash2, Upload, Info } from 'lucide-react'
import { api, type Hit } from '../api'
import { uploadDocuments } from '../attachments'
import { refresh, useSettings, useUI } from '../state'
import { Modal, ErrorLine, Busy, RichText } from '../ui'

export default function Knowledge({ id, source }: { id: string; source?: string }) {
  const { data: settings } = useSettings()
  const configured = !!settings?.llm.embedding_configured
  const show = useUI((s) => s.show)
  const input = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [summary, setSummary] = useState<{ source: string; summary: string } | null>(null)
  const docs = useQuery({ queryKey: ['knowledge'], queryFn: api.documents, staleTime: 0 })
  const operation = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => {
      await action()
    },
  })
  function change(action: () => Promise<unknown>) {
    operation.mutate(async () => {
      await action()
      setSummary(null)
      setHits(null)
      await refresh('knowledge')
    })
  }
  const busy = operation.isPending
  return (
    <Modal title="知识库" wide>
      <div className="panel-body">
        {settings && !configured && (
          <div className="context-info" role="status">
            <Info size={17} />
            <span>未配置嵌入模型，上传的文件仅用于当前对话，不会写入向量库。</span>
            <button className="link" onClick={() => show({ type: 'settings', tab: 'llm' })}>
              配置模型
            </button>
          </div>
        )}
        <div className="row">
          <input
            ref={input}
            type="file"
            accept=".md,.txt,.pdf"
            hidden
            multiple
            onChange={(e) => {
              const batch = Array.from(e.target.files || [])
              if (batch.length)
                operation.mutate(async () => {
                  const result = await uploadDocuments(id, batch, !configured)
                  if (result === 'attached') {
                    if (useUI.getState().panel?.type === 'knowledge') show(null)
                    return
                  }
                  setSummary(null)
                  setHits(null)
                  await refresh('knowledge')
                })
              e.target.value = ''
            }}
          />
          <button className="primary" disabled={busy} onClick={() => input.current?.click()}>
            <Upload />
            {configured ? '上传并索引' : '上传到当前对话'}
          </button>
          <small>TXT / MD / PDF · 最多 10 个，共 20 MiB</small>
          <div className="spacer" />
          <button
            className="danger"
            disabled={busy || !docs.data?.length}
            onClick={() => {
              if (window.confirm('确认清空全部知识库索引？工作区文件会保留。')) change(api.clear)
            }}
          >
            清空知识库
          </button>
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && q.trim())
              operation.mutate(async () => {
                setHits(await api.search(q.trim()))
                setSummary(null)
              })
          }}
        >
          <input
            placeholder="按内容检索文档"
            aria-label="检索文档"
            disabled={!configured}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="standard" disabled={!configured || busy || !q.trim()}>
            <Search />
            检索
          </button>
        </form>
        {busy && <Busy label="正在处理…" />}
        <ErrorLine error={operation.error || docs.error} />
        {(summary || hits) && (
          <div className="results">
            <button
              className="link"
              onClick={() => {
                setSummary(null)
                setHits(null)
              }}
            >
              收起结果
            </button>
            {summary && (
              <>
                <h3>{summary.source} · 文档总结</h3>
                <RichText text={summary.summary} />
              </>
            )}
            {hits && !hits.length && <p>没有匹配的内容</p>}
            {hits?.map((hit, i) => (
              <article key={i}>
                <strong>
                  {hit.source}
                  {hit.page === null ? '' : ' · 第 ' + (hit.page + 1) + ' 页'}
                </strong>
                <p>{hit.content}</p>
              </article>
            ))}
          </div>
        )}
        <h3>已索引文档</h3>
        {docs.isPending ? <Busy /> : !docs.data?.length && <small>暂无文档</small>}
        {source && docs.data && !docs.data.some((d) => d.source === source) && (
          <small>未找到 {source}，来源可能已被移除。</small>
        )}
        {docs.data?.map((doc) => (
          <div key={doc.source} className={'list-item ' + (source === doc.source ? 'chosen' : '')}>
            <FileText />
            <span>{doc.source}</span>
            <small>{doc.chunks} 块</small>
            <button
              disabled={busy}
              onClick={() =>
                operation.mutate(async () => {
                  setSummary(await api.summary(doc.source))
                  setHits(null)
                })
              }
            >
              <BookOpen />
              总结
            </button>
            <button
              className="danger"
              title={'移除 ' + doc.source}
              disabled={busy}
              onClick={() => {
                if (window.confirm('移除 ' + doc.source + ' 的索引？'))
                  change(() => api.remove(doc.source))
              }}
            >
              <Trash2 />
            </button>
          </div>
        ))}
      </div>
    </Modal>
  )
}
