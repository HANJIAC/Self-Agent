import { useRef, useState } from 'react'
import { FilePlus2, FileText, Upload, ArrowLeft, AtSign, Save } from 'lucide-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, type TextFile } from '../api'
import { refresh, useUI, useFiles, cache } from '../state'
import { Modal, ErrorLine, Busy } from '../ui'

type Props = { id: string; name?: string; sources?: string[] }
export default function Files({ id, name, sources }: Props) {
  const [target, setTarget] = useState<string | null>(name ?? null)
  const [text, setText] = useState<string | null>(null)
  const [filename, rename] = useState('')
  const show = useUI((s) => s.show)
  const notify = useUI((s) => s.notify)
  const input = useRef<HTMLInputElement>(null)
  const files = useFiles()
  const file = useQuery({
    queryKey: ['file', target],
    queryFn: () => api.read(target!),
    enabled: !!target,
    staleTime: 0,
  })
  const upload = useMutation({ mutationFn: api.upload, onSuccess: saved })
  const save = useMutation({
    mutationFn: async () => {
      if (!target) return api.newFile(filename, text || '')
      const data = file.data!
      const content = text ?? data.content
      const crlf =
        data.content.includes('\r\n') && !data.content.replaceAll('\r\n', '').includes('\n')
      return api.save({ ...data, content: crlf ? content.replace(/\r?\n/g, '\r\n') : content })
    },
    onSuccess: saved,
  })
  function saved(item: TextFile) {
    cache.setQueryData(['file', item.name], item)
    void refresh('files')
    setTarget(item.name)
    setText(null)
    notify('已保存 ' + item.name)
  }
  function leave() {
    return (
      !save.isPending &&
      (text === null || text === file.data?.content || window.confirm('放弃未保存的修改？'))
    )
  }
  function back() {
    if (!leave()) return
    setText(null)
    rename('')
    setTarget(null)
    save.reset()
    upload.reset()
  }
  function reference() {
    if (!target || !leave()) return
    const state = useUI.getState()
    const prev = state.drafts[id]
    state.draft(id, { ...prev, text: (prev?.text ? prev.text + ' ' : '') + '@' + target + ' ' })
    show(null)
    requestAnimationFrame(() => document.getElementById('prompt')?.focus())
  }
  const list = files.data || []
  const referenced = sources?.filter((s) => !list.some((f) => f.name === s)) || []
  return (
    <Modal
      wide
      title={target === null ? (sources ? '会话文件' : '文件工作区') : target || '创建文本文件'}
      close={() => {
        if (leave()) show(null)
      }}
    >
      {target === null ? (
        <div className="panel-body">
          <div className="row">
            <button className="standard" onClick={() => setTarget('')}>
              <FilePlus2 />
              新建文件
            </button>
            <button
              className="standard"
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
            >
              <Upload />
              上传文件
            </button>
            <input
              hidden
              ref={input}
              type="file"
              accept=".txt,.md"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) upload.mutate(f)
                e.target.value = ''
              }}
            />
          </div>
          <small>工作区支持 UTF-8 编码的 TXT 和 Markdown，每个文件最大 256 KiB。</small>
          <ErrorLine error={files.error || upload.error} />
          {files.isPending || upload.isPending ? (
            <Busy />
          ) : (
            <>
              {sources && <h3>本次对话引用</h3>}
              {sources && !sources.length && <small>暂无引用</small>}
              {sources &&
                list
                  .filter((f) => sources.includes(f.name))
                  .map((f) => (
                    <button className="list-item" key={f.name} onClick={() => setTarget(f.name)}>
                      <FileText />
                      {f.name}
                    </button>
                  ))}
              {referenced.map((source) => (
                <button
                  className="list-item"
                  key={source}
                  onClick={() => show({ type: 'knowledge', source })}
                >
                  <FileText />
                  {source}
                  <small>查看知识库</small>
                </button>
              ))}
              <h3>本地工作区</h3>
              {!list.length && <small>还没有文件，点击上方新建或上传。</small>}
              {list.map((f) => (
                <button className="list-item" key={f.name} onClick={() => setTarget(f.name)}>
                  <FileText />
                  {f.name}
                  <small>{f.size} B</small>
                </button>
              ))}
            </>
          )}
        </div>
      ) : (
        <>
          <div className="panel-body">
            <div className="row">
              <button className="standard" onClick={back}>
                <ArrowLeft />
                返回列表
              </button>
              {target && (
                <button className="standard" onClick={reference}>
                  <AtSign />
                  在对话中引用
                </button>
              )}
            </div>
            {target === '' && (
              <input
                aria-label="文件名"
                value={filename}
                placeholder="文件名，例如 计划.txt"
                onChange={(e) => rename(e.target.value)}
              />
            )}
            {target && file.isPending ? (
              <Busy />
            ) : (
              <textarea
                className="editor"
                aria-label="文本内容"
                spellCheck={false}
                disabled={(!!target && !file.data) || save.isPending}
                value={text ?? file.data?.content ?? ''}
                onChange={(e) => setText(e.target.value)}
              />
            )}
            <ErrorLine error={save.error || file.error} />
          </div>
          <footer className="panel-footer">
            {save.isSuccess && text === null && <small>已保存</small>}
            {target && (
              <button
                className="standard"
                onClick={() => {
                  if (leave()) {
                    setText(null)
                    save.reset()
                    void file.refetch()
                  }
                }}
              >
                重新读取
              </button>
            )}
            <button
              className="primary"
              onClick={() => save.mutate()}
              disabled={save.isPending || (target ? text === null || !file.data : !filename.trim())}
            >
              <Save />
              保存
            </button>
          </footer>
        </>
      )}
    </Modal>
  )
}
