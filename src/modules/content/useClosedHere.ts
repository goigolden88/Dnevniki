/**
 * Что закрыто на этом экране и ещё стоит с «Отменить» (Р-104).
 *
 * Помнит экран, а не база: ушёл с экрана или свернул приложение — строк
 * больше нет, запись осталась просмотренной. По времени они не исчезают:
 * список прыгнул бы под пальцем ещё раз.
 */

import { useCallback, useEffect, useState } from 'react'
import type { ContentEntry } from '../../app/model.ts'

export type ClosedHere = {
  /** Окончание до тапа — его возвращает «Отменить». */
  end: ContentEntry['end']
  /** Высота строки до тапа, пиксели: ниже она не станет, и соседи не сдвинутся. */
  height: number
}

const NOTHING: ReadonlyMap<string, ClosedHere> = new Map()

export function useClosedHere(entries: readonly ContentEntry[]): {
  closed: ReadonlyMap<string, ClosedHere>
  /** Запомнить запись, какой она была до тапа, и место, которое она занимала. */
  hold: (entry: ContentEntry, place: HTMLElement | null) => void
} {
  const [closed, setClosed] = useState(NOTHING)

  const hold = useCallback((entry: ContentEntry, place: HTMLElement | null) => {
    const height = place?.getBoundingClientRect().height ?? 0
    setClosed((all) => new Map(all).set(entry.id, { end: entry.end, height }))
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

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') setClosed(NOTHING)
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  return { closed, hold }
}
