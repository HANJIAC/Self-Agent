import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, LoaderCircle } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { errorText, useUI } from './state'

export function RichText({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: (props) => (
            <a href={props.href} target="_blank" rel="noreferrer">
              {props.children}
            </a>
          ),
          img: (props) => <span>{props.alt || '图片'}</span>,
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}

export function Busy({ label = '加载中' }: { label?: string }) {
  return (
    <span className="busy">
      <LoaderCircle className="spin" />
      {label}
    </span>
  )
}

export function ErrorLine({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="error">
      {errorText(error)}
    </p>
  ) : null
}

export function Modal({
  title,
  children,
  wide = false,
  close,
}: {
  title: string
  children: ReactNode
  wide?: boolean
  close?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const show = useUI((s) => s.show)
  const dismiss = close || (() => show(null))
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={wide ? 'wide' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) dismiss()
      }}
    >
      <div className="panel">
        <header className="panel-header">
          <strong>{title}</strong>
          <button title="关闭" onClick={dismiss}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Menu({
  label,
  icon,
  children,
  align = 'right',
}: {
  label: string
  icon: ReactNode
  children: ReactNode
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const [above, setAbove] = useState(false)
  useEffect(() => {
    if (!open) return
    function outside(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div className="menu" ref={ref}>
      <button
        title={label}
        aria-expanded={open}
        onClick={() => {
          setAbove(ref.current!.getBoundingClientRect().bottom > innerHeight - 180)
          setOpen(!open)
        }}
      >
        {icon}
      </button>
      {open && (
        <div className={'popup ' + align + (above ? ' above' : '')} onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  )
}
