/**
 * Что закрыто на этом экране и ещё стоит с «Отменить» (Р-104).
 *
 * Помнит экран, а не база: ушёл с экрана или свернул приложение — строк
 * больше нет, запись осталась просмотренной. По времени они не исчезают:
 * список прыгнул бы под пальцем ещё раз.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ContentEntry } from '../../app/model.ts'
import { useForgetOnHide } from '../../ui/useForgetOnHide.ts'
import type { BeforeTap } from './content.ts'

/**
 * Список, в котором закрыли. Фильм из «к просмотру» бывает на экране в
 * нескольких разом: ряд оценок встаёт только там, где нажали, — раскройся
 * он и выше, карточка уехала бы из-под пальца (Р-131).
 */
export type ClosedAt = 'watching' | 'offers' | 'random' | 'archive' | 'search'

export type ClosedHere = BeforeTap & {
  /** Высота строки до тапа, пиксели: ниже она не станет, и соседи не сдвинутся. */
  height: number
  at: ClosedAt
  /** Запись целиком, какой она была до тапа. */
  was: ContentEntry
}

export type ClosedList = {
  closed: ReadonlyMap<string, ClosedHere>
  /** Закрытые из «к просмотру», какими они были: по ним карточка стоит на месте (Р-131). */
  wishes: ReadonlyMap<string, ContentEntry>
  /** Закрытое в этом списке. Нет — не закрыто или закрыто в другом. */
  closedAt: (at: ClosedAt, id: string) => ClosedHere | undefined
  /** Запомнить запись, какой она была до тапа, и место, которое она занимала. */
  hold: (entry: ContentEntry, place: HTMLElement | null, at?: ClosedAt) => void
  /** Запомнить оценку из ряда этой строки: её вернёт «Отменить» (Р-107). */
  holdScore: (id: string, score: ContentEntry['score']) => void
}

const NOTHING: ReadonlyMap<string, ClosedHere> = new Map()

/**
 * `placed` — записи для списков, `entries` — какие они сейчас. У закрытой из
 * «к просмотру» с открытой «Правкой» они расходятся: в списке она прежняя.
 */
export function useClosedHere(
  placed: readonly ContentEntry[],
  entries: readonly ContentEntry[] = placed,
): ClosedList {
  const [closed, setClosed] = useState(NOTHING)

  const hold = useCallback((entry: ContentEntry, place: HTMLElement | null, at: ClosedAt = 'watching') => {
    const height = place?.getBoundingClientRect().height ?? 0
    const { status, start, end, score } = entry
    setClosed((all) => new Map(all).set(entry.id, { status, start, end, score, height, at, was: entry }))
  }, [])

  const holdScore = useCallback((id: string, score: ContentEntry['score']) => {
    setClosed((all) => {
      const held = all.get(id)
      return held === undefined ? all : new Map(all).set(id, { ...held, rated: score })
    })
  }, [])

  // Запись снова «смотрю», а закрытая из «к просмотру» — снова там: отменили,
  // вернули правкой или с другого устройства. Помнить о ней больше нечего:
  // закроют её где-то ещё — «Отменить» здесь вернуло бы старую дату.
  useEffect(() => {
    const active = new Set(placed.filter((entry) => entry.status === 'active').map((entry) => entry.id))
    const planned = new Set(entries.filter((entry) => entry.status === 'planned').map((entry) => entry.id))
    const isBack = ([id, held]: [string, ClosedHere]) =>
      active.has(id) || (held.status === 'planned' && planned.has(id))
    setClosed((all) => ([...all].some(isBack) ? new Map([...all].filter((each) => !isBack(each))) : all))
  }, [placed, entries])

  useForgetOnHide(useCallback(() => setClosed(NOTHING), []))

  const wishes = useMemo(
    () => new Map([...closed].flatMap(([id, { was }]) => (was.status === 'planned' ? [[id, was] as const] : []))),
    [closed],
  )
  const closedAt = useCallback(
    (at: ClosedAt, id: string) => {
      const held = closed.get(id)
      return held?.at === at ? held : undefined
    },
    [closed],
  )

  return { closed, wishes, closedAt, hold, holdScore }
}
