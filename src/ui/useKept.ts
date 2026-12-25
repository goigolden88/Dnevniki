import { useRef, useState } from 'react'

/**
 * Запись экрана с формой правки (Р-128). Удалили её в другом окне — экран
 * показал бы «не найдено», и набранное пропало бы без слова. Поэтому, пока
 * в форме набрано, экран стоит на последней виденной записи; об удалённой
 * скажет ответ на «Сохранить».
 *
 * `live` — запись сейчас, null — её нет. `onDirty` — форме: набрано ли в ней.
 */
export function useKept<T>(id: string, live: T | null) {
  const [dirty, onDirty] = useState(false)
  const last = useRef<{ id: string; value: T } | null>(null)
  if (live !== null) last.current = { id, value: live }

  const kept = dirty && last.current?.id === id ? last.current.value : null
  return { shown: live ?? kept, gone: live === null, onDirty }
}
