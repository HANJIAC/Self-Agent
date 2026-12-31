import { useState, useRef } from 'react'
import { useMutation } from '@tanstack/react-query'
import { api, type Settings } from '../api'
import { useUI, useSettings, cache } from '../state'
import { Modal, ErrorLine, Busy } from '../ui'
import ModelSettings from './ModelSettings'
import { Advanced } from '../workflow/Controls'

type Tab = 'llm' | 'email' | 'kb' | 'advanced'
const tabs = { llm: '模型', email: '邮件', kb: '知识库', advanced: '高级' }

function Secret({ name, label, present }: { name: string; label: string; present: boolean }) {
  const [clear, setClear] = useState(false)
  return (
    <label>
      {label}
      <span className="secret">
        <input
          type="password"
          name={name}
          autoComplete="new-password"
          disabled={clear}
          placeholder={clear ? '保存后清除' : present ? '已设置 · 留空保持原值' : '未设置'}
        />
        {clear && <input type="hidden" name={name} value="" />}
        {present && (
          <button className="standard" type="button" onClick={() => setClear(!clear)}>
            {clear ? '撤销' : '清除'}
          </button>
        )}
      </span>
    </label>
  )
}

function SettingsForm({ data, tab }: { data: Settings; tab: 'email' | 'kb' }) {
  const { email, kb } = data
  const show = useUI((s) => s.show)
  const notify = useUI((s) => s.notify)
  const form = useRef<HTMLFormElement>(null)
  const save = useMutation({
    mutationFn: api.configure,
    onSuccess: (updated) => {
      cache.setQueryData(['settings'], updated)
      notify('设置已保存')
      show(null)
    },
  })
  function submit() {
    const fields = new FormData(form.current!)
    const section: Record<string, unknown> = {}
    // 不提交未更改的值，特别是后端不回显的凭据。
    for (const field of form.current!.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      'input,select',
    )) {
      const value = fields.get(field.name)
      if (typeof value !== 'string') continue
      const key = field.name
      if (key === 'password') {
        if (!value && field.type !== 'hidden') continue
      } else if (String(Reflect.get(data[tab], key)) === value) continue
      section[key] = field.type === 'number' ? Number(value) : value
    }
    save.mutate({ [tab]: section })
  }
  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="panel-body settings-grid">
        {tab === 'email' && (
          <>
            <label>
              SMTP 服务器
              <input name="smtp_server" defaultValue={email.smtp_server} />
            </label>
            <label>
              端口
              <input
                name="smtp_port"
                type="number"
                min="1"
                max="65535"
                required
                defaultValue={email.smtp_port}
              />
            </label>
            <label className="full">
              发件账号
              <input name="username" defaultValue={email.username} />
            </label>
            <Secret name="password" label="SMTP 授权码" present={email.password_set} />
            <label className="full">
              默认收件人
              <input type="email" name="default_recipient" defaultValue={email.default_recipient} />
            </label>
          </>
        )}
        {tab === 'kb' ? (
          <>
            <label>
              切块长度
              <input
                name="chunk_size"
                type="number"
                min="1"
                max="16000"
                required
                defaultValue={kb.chunk_size}
              />
            </label>
            <label>
              重叠长度
              <input
                name="chunk_overlap"
                type="number"
                min="0"
                required
                defaultValue={kb.chunk_overlap}
              />
            </label>
            <small className="full">重叠长度须小于切块长度。调整仅影响新上传的文档。</small>
          </>
        ) : (
          <small className="full">凭据以明文保存在本地。更换服务地址时请重新填写对应凭据。</small>
        )}
        <ErrorLine error={save.error} />
      </div>
      <footer className="panel-footer">
        <button type="button" className="standard" onClick={() => show(null)}>
          取消
        </button>
        <button className="primary" disabled={save.isPending}>
          保存{tabs[tab]}设置
        </button>
      </footer>
    </form>
  )
}

export default function SettingsPanel({ initial }: { initial?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial || 'llm')
  const { data, error, isPending } = useSettings()
  return (
    <Modal title="全局设置">
      <div className="tabs">
        {(Object.keys(tabs) as Tab[]).map((k) => (
          <button key={k} className={k === tab ? 'chosen' : ''} onClick={() => setTab(k)}>
            {tabs[k]}
          </button>
        ))}
      </div>
      {tab === 'advanced' ? (
        <Advanced />
      ) : isPending ? (
        <Busy />
      ) : data ? (
        tab === 'llm' ? (
          <ModelSettings llm={data.llm} />
        ) : (
          <SettingsForm data={data} tab={tab} key={tab} />
        )
      ) : (
        <ErrorLine error={error} />
      )}
    </Modal>
  )
}
