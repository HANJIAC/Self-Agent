import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, FileText, Maximize2 } from 'lucide-react'
import { api, type Edit, type Message } from './api'
import { cache, refresh, useUI } from './state'
import { ErrorLine } from './ui'

// 只在基线版本匹配时，补充建议两侧的原文和真实行号。
function lines(edit: Edit, content?: string) {
  let before = edit.old_text.replace(/\r\n/g, '\n')
  let after = edit.new_text.replace(/\r\n/g, '\n')
  let line: number | undefined
  if (content !== undefined) {
    const text = content.replace(/\r\n/g, '\n')
    const pos = text.indexOf(before)
    if (pos >= 0) {
      const left = text.slice(0, pos)
      const prefix = left.slice(left.lastIndexOf('\n') + 1)
      const suffix = text.slice(pos + before.length).split('\n')[0]
      line = left.split('\n').length
      before = prefix + before + suffix
      after = prefix + after + suffix
    }
  }
  let start = 0,
    end = 0
  const max = Math.min(before.length, after.length)
  while (start < max && before[start] === after[start]) start++
  while (end < max - start && before.at(-end - 1) === after.at(-end - 1)) end++
  return { before, after, line, start, end }
}

export default function Diff({ message, large = false }: { message: Message; large?: boolean }) {
  const edit = message.file_edit!
  const key = 'edit:' + message.created_at + ':' + message.id
  const show = useUI((s) => s.show)
  const decide = useUI((s) => s.decide)
  const status = useUI((s) => s.decisions[key]) || (message.edit_applied ? '已自动应用' : '')
  const file = useQuery({
    queryKey: ['baseline', edit.name, edit.version],
    queryFn: () => api.read(edit.name),
    enabled: !status,
    staleTime: Infinity,
  })
  const { before, after, line, start, end } = lines(
    edit,
    file.data?.version === edit.version ? file.data.content : undefined,
  )
  const apply = useMutation({
    mutationFn: () => api.apply(edit),
    onSuccess: () => {
      decide(key, '已应用修改')
      void refresh('files')
      cache.removeQueries({ queryKey: ['file', edit.name] })
    },
  })
  function row(text: string, added: boolean) {
    let offset = 0
    return text.split('\n').map((part, i) => {
      const left = Math.max(0, start - offset)
      const right = Math.max(left, text.length - end - offset)
      offset += part.length + 1
      return (
        <div className={added ? 'diff-line plus' : 'diff-line minus'} key={i}>
          <span>{line ? line + i : ''}</span>
          <b>{added ? '+' : '−'}</b>
          <code>
            {part.slice(0, left)}
            <mark>{part.slice(left, right)}</mark>
            {part.slice(right)}
          </code>
        </div>
      )
    })
  }
  return (
    <section className={'diff' + (large ? ' enlarged' : '')}>
      <header>
        <FileText className="blue" />
        <strong>{edit.name}</strong>
        <div className="spacer" />
        <span className="added">+{after.split('\n').length}</span>
        <span className="removed">−{before.split('\n').length}</span>
        {!large && (
          <button title="展开修改" onClick={() => show({ type: 'diff', message })}>
            <Maximize2 size={16} />
          </button>
        )}
      </header>
      <div className="diff-body">
        {row(before, false)}
        {row(after, true)}
      </div>
      <ErrorLine error={apply.error} />
      <footer>
        <span>1 处修改</span>
        <div className="spacer" />
        {status ? (
          <span>{status}</span>
        ) : (
          <>
            <button
              className="standard"
              disabled={apply.isPending}
              onClick={() => decide(key, '已放弃')}
            >
              放弃
            </button>
            <button className="primary" disabled={apply.isPending} onClick={() => apply.mutate()}>
              <Check size={16} />
              应用修改
            </button>
          </>
        )}
      </footer>
    </section>
  )
}
