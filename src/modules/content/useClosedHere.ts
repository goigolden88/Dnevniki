/**
 * Что закрыто на этом экране и ещё стоит с «Отменить» (Р-104).
 *
 * Помнит экран, а не база: ушёл с экрана или свернул приложение — строк
 * больше нет, запись осталась просмотренной. По времени они не исчезают:
 * список прыгнул бы под пальцем ещё раз.
 */

import { useCallback, useEffect, useState } from 'react'
import type { ContentEntry } from '../../app/model.ts'
import type { BeforeTap } from './content.ts'

export type ClosedHere = BeforeTap & {
  /** Высота строки до тапа, пиксели: ниже она не станет, и соседи не сдвинутся. */
  height: number
}

const NOTHING: ReadonlyMap<string, ClosedHere> = new Map()

/** Приложение свернули — то же, что уйти с экрана. `forget` не меняется между отрисовками. */
export function useForgetOnHide(forget: () => void): void {
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') forget()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [forget])
}

export function useClosedHere(entries: readonly ContentEntry[]): {
  closed: ReadonlyMap<string, ClosedHere>
  /** Запомнить запись, какой она была до тапа, и место, которое она занимала. */
  hold: (entry: ContentEntry, place: HTMLElement | null) => void
  /** Запомнить оценку из ряда этой строки: её вернёт «Отменить» (Р-107). */
  holdScore: (id: string, score: ContentEntry['score']) => void
} {
  const [closed, setClosed] = useState(NOTHING)

  const hold = useCallback((entry: ContentEntry, place: HTMLElement | null) => {
    const height = place?.getBoundingClientRect().height ?? 0
    setClosed((all) => new Map(all).set(entry.id, { end: entry.end, score: entry.score, height }))
  }, [])

  const holdScore = useCallback((id: string, score: ContentEntry['score']) => {
    setClosed((all) => {
      const held = all.get(id)
      return held === undefined ? all : new Map(all).set(id, { ...held, rated: score })
    })
  }, [])

  // Запись снова «смотрю» — отменили, вернули правкой или с другого
  // устройства. Помнить о ней больше нечего: закроют её где-то ещё —
  // «Отменить» здесь вернуло бы старую дату.
  useEffect(() => {
    const active = new Set(entries.filter((entry) => entry.status === 'active').map((entry) => entry.id))
    setClosed((all) =>
      [...all.keys()].some((id) => active.has(id))
        ? new Map([...all].filter(([id]) => !active.has(id)))
        : all,
    )
  }, [entries])

  useForgetOnHide(useCallback(() => setClosed(NOTHING), []))

  return { closed, hold, holdScore }
}
