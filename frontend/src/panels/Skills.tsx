import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Blocks, FolderUp, Trash2, ArrowLeft, Play } from 'lucide-react'
import { api } from '../api'
import { useSkills, refresh, insertSkill, useUI } from '../state'
import { Modal, Busy, ErrorLine } from '../ui'

function folder(files: File[]) {
  const data = new FormData()
  const paths: string[] = []
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1).join('/')
    if (
      path !== 'SKILL.md' &&
      (!/^(references|assets)\/.+\.(md|txt)$/i.test(path) ||
        path.split('/').some((p) => p.startsWith('.')))
    )
      continue
    paths.push(path)
    data.append('files', file, path)
  }
  if (!paths.includes('SKILL.md')) throw new Error('请选择直接包含 SKILL.md 的文件夹')
  if (
    paths.length > 64 ||
    data.getAll('files').reduce<number>((sum, file) => sum + (file as File).size, 0) >
      128005 + 64 * 3
  )
    throw new Error('Skill 过大，请限制在 64 个文件、32000 字符以内')
  return { data, paths, skipped: files.length - paths.length }
}

export default function Skills({ id }: { id: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState('')
  const [target, setTarget] = useState('')
  const [path, setPath] = useState('SKILL.md')
  const notify = useUI((s) => s.notify)
  const skills = useSkills()
  const detail = useQuery({
    queryKey: ['skills', target],
    queryFn: () => api.skill(target),
    enabled: !!target,
    staleTime: 0,
  })
  const action = useMutation({
    mutationFn: async (fn: () => Promise<void>) => {
      await fn()
      await refresh('skills')
    },
    gcTime: 0,
  })
  const busy = action.isPending
  const items = skills.data?.filter((s) =>
    (s.name + ' ' + s.description).toLowerCase().includes(search.trim().toLowerCase()),
  )
  function open(name: string) {
    setTarget(name)
    setPath('SKILL.md')
    action.reset()
  }
  function upload(files: File[]) {
    action.mutate(async () => {
      const { data, paths, skipped } = folder(files)
      if (
        !window.confirm(
          (target ? '更新并替换 ' + target : '导入 Skill') +
            '？已忽略 ' +
            skipped +
            ' 个其他文件。调用时以下文件会发送给聊天模型，请仅导入可信内容。\n\n' +
            paths.join('\n'),
        )
      )
        return
      const result = await api.importSkill(data, target || undefined)
      setPath('SKILL.md')
      setSearch('')
      setTarget(result.name)
      notify(target ? 'Skill 已更新' : 'Skill 已导入')
    })
  }
  return (
    <Modal title="Skill 管理" wide>
      <div className="panel-body skills">
        <div className="row">
          {target ? (
            <>
              <button className="standard" disabled={busy} onClick={() => open('')}>
                <ArrowLeft size={16} />
                返回列表
              </button>
              <strong>{target}</strong>
              <div className="spacer" />
            </>
          ) : (
            <input
              type="search"
              aria-label="搜索 Skill"
              placeholder="搜索名称或描述"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          <input
            hidden
            type="file"
            multiple
            ref={input}
            {...{ webkitdirectory: '' }}
            onChange={(e) => {
              const files = Array.from(e.target.files || [])
              e.target.value = ''
              if (files.length) upload(files)
            }}
          />
          <button className="primary" disabled={busy} onClick={() => input.current?.click()}>
            <FolderUp size={17} />
            {target ? '更新文件夹' : '导入文件夹'}
          </button>
        </div>
        <small>
          选择含 SKILL.md 的文件夹。调用时会将指令和 references、assets 下的 MD / TXT
          文本发送给聊天模型。不会执行脚本。
        </small>
        <ErrorLine error={action.error || skills.error || (target && detail.error)} />
        {(busy || skills.isPending || (target && detail.isPending)) && <Busy />}
        {target ? (
          detail.data && (
            <>
              <div className="row">
                <select
                  aria-label="查看 Skill 文件"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                >
                  {detail.data.paths.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
                <div className="spacer" />
                <button
                  className="standard"
                  disabled={busy || !detail.data.enabled}
                  onClick={() => insertSkill(id, target)}
                >
                  <Play size={15} />
                  在聊天中使用
                </button>
              </div>
              <pre className="skill-preview">{detail.data.files[path]}</pre>
            </>
          )
        ) : (
          <>
            {items?.length === 0 && (
              <small>
                {search
                  ? '没有匹配的 Skill'
                  : '暂无 Skill，导入后可在聊天中使用 /skill 名称 任务。'}
              </small>
            )}
            {items?.map((skill) => (
              <div key={skill.name} className="list-item">
                <button className="skill-info" disabled={busy} onClick={() => open(skill.name)}>
                  <Blocks />
                  <span>
                    <strong>{skill.name}</strong>
                    <small>{skill.description}</small>
                  </span>
                </button>
                <button
                  className="link"
                  disabled={busy || !skill.enabled}
                  onClick={() => insertSkill(id, skill.name)}
                >
                  使用
                </button>
                <button
                  className="standard"
                  disabled={busy}
                  onClick={() =>
                    action.mutate(async () => {
                      await api.enableSkill(skill.name, !skill.enabled)
                    })
                  }
                >
                  {skill.enabled ? '停用' : '启用'}
                </button>
                <button
                  className="danger"
                  title={'删除 Skill ' + skill.name}
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm('确认删除 Skill「' + skill.name + '」？原始文件夹会保留。'))
                      action.mutate(() => api.deleteSkill(skill.name))
                  }}
                >
                  <Trash2 size={17} />
                </button>
              </div>
            ))}
          </>
        )}
      </div>
    </Modal>
  )
}
