import { useMemo, useState } from 'react'
import { SearchPanel, type SearchOver } from '../../ui/SearchOver.tsx'
import { CardList, type Cards } from './CycleList.tsx'
import { searchCycles, type CycleState } from './cycles.ts'
import { foundText } from './labels.ts'
import type { Cycles } from './useCycles.ts'

const NOTHING_SHOWN = () => {}

/**
 * Поиск по циклам из шапки «Сейчас» (Р-134): карточки те же, что в блоках,
 * и среди них отложенные и архивные.
 *
 * Тронутая здесь — отметили, сняли отметку, вернули отложенную — стоит, где
 * стояла, пока поиск открыт: `places` помнит, какой она была. Закрыли поиск —
 * забыто; в блоках под ним отмеченную держит `hold`.
 */
export function CycleSearch({
  search,
  cycles,
  hold,
}: {
  search: SearchOver
  cycles: Cycles
  /** Чтобы и в блоке отмеченная осталась на месте (Р-114). */
  hold: (state: CycleState) => void
}) {
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<ReadonlyMap<string, CycleState>>(new Map())
  const { items, stateOf } = cycles

  const states = useMemo(
    () => items.map((item) => stateOf(item.id)).filter((state) => state !== null),
    [items, stateOf],
  )
  const found = searchCycles(states, query, places)

  const keep = (state: CycleState) =>
    setPlaces((all) => (all.has(state.item.id) ? all : new Map(all).set(state.item.id, state)))

  const cards: Cards = {
    now: new Map(states.map((state) => [state.item.id, state])),
    onMark: (state) => {
      keep(state)
      hold(state)
      return cycles.mark(state.item)
    },
    onReturn: (state) => {
      keep(state)
      return cycles.patchItem(state.item.id, { pausedUntil: null })
    },
    added: null,
    onShown: NOTHING_SHOWN,
  }

  return (
    <SearchPanel
      search={search}
      label="Поиск по циклам"
      placeholder="Поиск по циклам"
      value={query}
      onChange={setQuery}
    >
      <p className="muted search-over__status" role="status">
        {foundText(query, found.length)}
      </p>
      <CardList states={found} cards={cards} />
    </SearchPanel>
  )
}
