import { useState } from 'react'
import { differs } from '../shared/ui/leave.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { FieldNote } from './FieldNote.tsx'
import { NAME_TAKEN_NOTE } from './notes.ts'

/**
 * Поле переименования: сохраняет по уходу фокуса и по Enter (Р-59).
 *
 * Пустое или то же самое — возвращает прежнее название, а не сохраняет
 * пустоту. `onCommit` может отказаться — вернуть false, когда человек не
 * подтвердил слияние: набранное остаётся в поле с замечанием (Р-126), иначе
 * оно пропало бы, а выглядело бы записанным.
 *
 * Название, пришедшее снаружи, поле само не подхватывает: ставьте ключ
 * по названию, чтобы переименование с другого устройства сбросило поле.
 */
export function RenameField({
  value,
  label,
  onCommit,
}: {
  value: string
  label: string
  onCommit: (name: string) => boolean | undefined
}) {
  const [text, setText] = useState(value)
  /** Что не записали: замечание видно, пока в поле стоит именно оно. */
  const [refused, setRefused] = useState<string | null>(null)
  useUnsaved(differs(value, text))

  function commit() {
    const clean = text.trim()
    if (!clean || clean === value) setText(value)
    else if (onCommit(clean) === false) setRefused(text)
  }

  return (
    <>
      <input
        value={text}
        aria-label={label}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      <FieldNote text={refused === text && NAME_TAKEN_NOTE} />
    </>
  )
}
