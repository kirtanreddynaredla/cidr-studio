import { useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

interface Props {
  value: string
  /** Return an error message to keep editing, or null once accepted. */
  onCommit: (v: string) => string | null
  multiline?: boolean
  mono?: boolean
  list?: string
  placeholder?: string
  type?: 'text' | 'number'
  'aria-label'?: string
  'data-testid'?: string
}

/** Text input that commits on blur / Enter (one undo step per edit) and shows an inline validation error. */
export function CommitInput({ value, onCommit, multiline, mono, list, placeholder, type = 'text', ...rest }: Props) {
  const [text, setText] = useState(value)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setText(value)
    setError(null)
  }, [value])
  const commit = () => {
    if (text === value) return
    const err = onCommit(text)
    setError(err)
    if (!err) return
  }
  const common = {
    value: text,
    placeholder,
    'aria-invalid': error ? true : undefined,
    'aria-label': rest['aria-label'],
    'data-testid': rest['data-testid'],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(e.target.value),
    onBlur: commit,
    className: cn(mono && 'font-mono text-[13px]'),
  }
  return (
    <>
      {multiline ? (
        <Textarea {...common} rows={2} onKeyDown={(e) => { if (e.key === 'Escape') { setText(value); setError(null) } }} />
      ) : (
        <Input
          {...common}
          type={type}
          list={list}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') { setText(value); setError(null) }
          }}
        />
      )}
      {error ? <span role="alert" className="text-[11px] font-normal leading-snug text-destructive">{error}</span> : null}
    </>
  )
}
