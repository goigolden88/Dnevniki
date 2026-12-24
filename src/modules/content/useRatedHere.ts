/**
 * Что оценено на этом экране в «Без оценки» (Р-107): карточка стоит на
 * месте, пока не ушли с экрана или не свернули приложение, — иначе список
 * прыгал бы под пальцем после каждой оценки.
 *
 * Помнит экран, а не база, как и закрытое здесь (`useClosedHere`).
 */

import { useCallback, useState } from 'react'
import type { ContentEntry } from '../../app/model.ts'
import { useForgetOnHide } from '../../ui/useForgetOnHide.ts'

const NOTHING: ReadonlyMap<string, ContentEntry> = new Map()

export function useRatedHere(): {
  /** Какими записи были до первой оценки здесь. */
  rated: ReadonlyMap<string, ContentEntry>
  keep: (entry: ContentEntry) => void
} {
  const [rated, setRated] = useState(NOTHING)

  const keep = useCallback((entry: ContentEntry) => {
    // Место — по первой оценке: вторая его уже не меняет.
    setRated((all) => (all.has(entry.id) ? all : new Map(all).set(entry.id, entry)))
  }, [])

  useForgetOnHide(useCallback(() => setRated(NOTHING), []))

  return { rated, keep }
}
