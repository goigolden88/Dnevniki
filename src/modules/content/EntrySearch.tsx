import { useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { UnsavedInside } from '../../shared/ui/useUnsaved.ts'
import { SearchPanel, type SearchOver } from '../../ui/SearchOver.tsx'
import { placedEntries, searchEntries } from './content.ts'
import { EntryCard } from './EntryCard.tsx'
import { foundText } from './labels.ts'
import type { ClosedList } from './useClosedHere.ts'
import type { Content } from './useContent.ts'
import type { ContentEntry } from '../../app/model.ts'

/** Набранное и записи, какими они были, когда это набрали. */
type Asked = { query: string; was: ReadonlyMap<string, ContentEntry> }

const NOTHING: Asked = { query: '', was: new Map() }

/**
 * Поиск по всем записям из шапки «Контента» (Р-133): карточки те же, что
 * в «Записях».
 *
 * Ищет и расставляет по записям на момент набора: поправил название, нажал
 * «Посмотрел» или «Начал» — карточка стоит, где стояла, пока не набрали другое.
 * Показывает карточка запись нынешнюю.
 */
export function EntrySearch({
  search,
  content,
  closedHere,
  onClosed,
}: {
  search: SearchOver
  content: Content
  closedHere: ClosedList
  /** Запись закрыта здесь: «Досмотрел», «Посмотрел» или «Бросил». */
  onClosed: (entry: ContentEntry) => void
}) {
  const [asked, setAsked] = useState(NOTHING)
  const [typed, setTyped] = useState<ReadonlySet<string>>(new Set())
  const { entries, placed } = content

  // Все нынешние; `placed` — ради удалённой, у которой открыта «Правка» (Р-128).
  const now = useMemo(
    () => new Map([...placed, ...entries].map((entry) => [entry.id, entry] as const)),
    [placed, entries],
  )
  const list = placedEntries([...now.values()], asked.was)
  const found = searchEntries(list, asked.query)
  // Набрали другое, а в карточке начата правка: она остаётся, под найденным.
  const begun = list.filter((entry) => typed.has(entry.id) && !found.includes(entry))

  const onTyped = useCallback((id: string, on: boolean) => {
    setTyped((all) => new Set(on ? [...all, id] : [...all].filter((each) => each !== id)))
  }, [])

  return (
    <SearchPanel
      search={search}
      label="Поиск по всем записям"
      placeholder="Название"
      value={asked.query}
      onChange={(query) => setAsked({ query, was: now })}
    >
      <p className="muted search-over__status" role="status">
        {foundText(asked.query, found.length)}
      </p>
      <ul className="cycles">
        {[...found, ...begun].map((entry) => (
          <TypedInside key={entry.id} id={entry.id} onTyped={onTyped}>
            <EntryCard
              entry={entry}
              content={content}
              mixed
              closed={closedHere.closedAt('search', entry.id)}
              onClose={(each, place) => {
                closedHere.hold(each, place, 'search')
                onClosed(each)
              }}
              onRate={(each, score) => closedHere.holdScore(each.id, score)}
            />
          </TypedInside>
        ))}
      </ul>
    </SearchPanel>
  )
}

/** Говорит, начато ли в этой карточке то, что ещё не записано, — и передаёт наружу. */
function TypedInside({
  id,
  onTyped,
  children,
}: {
  id: string
  onTyped: (id: string, on: boolean) => void
  children: ReactNode
}) {
  const outer = useContext(UnsavedInside)
  const hold = useCallback(() => {
    const free = outer?.()
    onTyped(id, true)
    return () => {
      onTyped(id, false)
      free?.()
    }
  }, [outer, id, onTyped])
  return <UnsavedInside value={hold}>{children}</UnsavedInside>
}
