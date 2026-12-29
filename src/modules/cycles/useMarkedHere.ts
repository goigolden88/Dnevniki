/**
 * Что отмечено на этом экране тапом «Отметить» (Р-114): карточка стоит на
 * месте с «Отмечено», пока не ушли с экрана, не свернули приложение или не
 * сменился день, — иначе она уезжала бы в свёрнутый блок вместе с
 * единственной отменой.
 *
 * Помнит экран, а не база. Отмеченное быстрой кнопкой сюда не попадает:
 * отмена там — тап по самой кнопке.
 */

import { useCallback, useEffect, useState } from 'react'
import { isMarkedToday, type CycleState } from './cycles.ts'
import { useForgetOnHide } from '../../ui/useForgetOnHide.ts'

const NOTHING: ReadonlyMap<string, CycleState> = new Map()

export type MarkedHere = {
  /** Какими позиции были до отметки: по ним — место карточки. */
  held: ReadonlyMap<string, CycleState>
  hold: (state: CycleState) => void
}

export function useMarkedHere(states: readonly CycleState[]): MarkedHere {
  const [held, setHeld] = useState(NOTHING)

  const hold = useCallback((state: CycleState) => {
    // Место — то, что было до отметки: повторный тап его не меняет.
    setHeld((all) => (all.has(state.item.id) ? all : new Map(all).set(state.item.id, state)))
  }, [])

  // Сегодняшней отметки у позиции нет — сняли, не записалась, настал новый
  // день. Помнить больше нечего: отметят быстрой кнопкой — карточка уйдёт.
  useEffect(() => {
    const marked = new Set(states.filter(isMarkedToday).map((state) => state.item.id))
    setHeld((all) =>
      [...all.keys()].every((id) => marked.has(id))
        ? all
        : new Map([...all].filter(([id]) => marked.has(id))),
    )
  }, [states])

  useForgetOnHide(useCallback(() => setHeld(NOTHING), []))

  return { held, hold }
}
