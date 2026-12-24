'use client'

import { ClipboardEvent, useEffect, useRef, useState } from 'react'
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  RemoveFormatting,
  Strikethrough,
  Underline,
} from 'lucide-react'
import { isRichTextBlank, sanitizeRichText, toRichHtml } from '@/lib/richText'

// Typography shared by the editor and the card view, so the card shows what was typed.
const RICH_TEXT_BASE =
  '[&_p]:my-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_strong]:font-semibold [&_em]:italic [&_u]:underline [&_s]:line-through [&_a]:underline [&_a]:text-[var(--ws-accent,#375b4b)]'

const TOOLS = [
  { label: 'Bold', icon: Bold, command: 'bold' },
  { label: 'Italic', icon: Italic, command: 'italic' },
  { label: 'Underline', icon: Underline, command: 'underline' },
  { label: 'Strikethrough', icon: Strikethrough, command: 'strikeThrough' },
  { label: 'Bulleted list', icon: List, command: 'insertUnorderedList' },
  { label: 'Numbered list', icon: ListOrdered, command: 'insertOrderedList' },
  {
    label: 'Clear formatting',
    icon: RemoveFormatting,
    command: 'removeFormat',
  },
] as const

type RichTextViewProps = {
  value: string | null | undefined
  className?: string
}

// Read-only formatted text. Renders nothing for an empty value.
export function RichTextView({ value, className = '' }: RichTextViewProps) {
  const html = toRichHtml(value)
  if (!html || isRichTextBlank(html)) return null
  return (
    <div
      className={`${RICH_TEXT_BASE} ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

type RichTextEditorProps = {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  labelledBy?: string
}

// Contenteditable editor with a small formatting toolbar. Its output is always
// sanitized HTML, and pasted HTML (GPT, Word, web pages) is sanitized before it
// is inserted, so bullets and bold survive the paste.
export function RichTextEditor({
  value,
  onChange,
  placeholder,
  labelledBy,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null)
  // The last value this editor reported. An incoming value equal to it is the
  // editor's own echo, so the DOM is left alone and the caret stays put.
  const reported = useRef<string | null>(null)
  const [empty, setEmpty] = useState(!value)

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || value === reported.current) return
    editor.innerHTML = toRichHtml(value)
    reported.current = value
    setEmpty(!value)
  }, [value])

  function report() {
    const editor = editorRef.current
    if (!editor) return
    const html = sanitizeRichText(editor.innerHTML)
    const next = isRichTextBlank(html) ? '' : html
    reported.current = next
    setEmpty(next === '')
    onChange(next)
  }

  function format(command: string) {
    document.execCommand(command, false)
    report()
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const html = event.clipboardData.getData('text/html')
    if (!html) return // plain text: the browser's default paste is fine
    const clean = sanitizeRichText(html)
    if (isRichTextBlank(clean)) return
    event.preventDefault()
    document.execCommand('insertHTML', false, clean)
    report()
  }

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-line bg-surface transition focus-within:border-sage focus-within:ring-4 focus-within:ring-sage/15">
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b border-line bg-slate-50/60 px-1.5 py-1"
      >
        {TOOLS.map(tool => (
          <button
            key={tool.command}
            type="button"
            title={tool.label}
            aria-label={tool.label}
            // Keep the text selection in the editor while the button is pressed.
            onMouseDown={event => event.preventDefault()}
            onClick={() => format(tool.command)}
            className="rounded-md p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
          >
            <tool.icon size={14} />
          </button>
        ))}
      </div>
      <div className="relative">
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-labelledby={labelledBy}
          contentEditable
          suppressContentEditableWarning
          onInput={report}
          onPaste={handlePaste}
          className={`${RICH_TEXT_BASE} min-h-[4.5rem] max-h-64 overflow-y-auto px-3 py-2.5 text-sm text-ink outline-none`}
        />
        {empty && placeholder && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-2.5 text-sm text-muted/60"
          >
            {placeholder}
          </span>
        )}
      </div>
    </div>
  )
}
