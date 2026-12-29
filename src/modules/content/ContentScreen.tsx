import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Fold } from '../../shared/ui/Fold.tsx'
import { placedEntries, unrated, unratedWith, watching, watchingWith } from './content.ts'
import { Archive, type MonthJump } from './Archive.tsx'
import { ContentStats } from './ContentStats.tsx'
import { EntryCard } from './EntryCard.tsx'
import { EntryForm } from './EntryForm.tsx'
import { EntrySearch } from './EntrySearch.tsx'
import { Suggest } from './Suggest.tsx'
import { Triage } from './Triage.tsx'
import { useClosedHere } from './useClosedHere.ts'
import { currentMonth, useContent, type Content, type EntryDraft } from './useContent.ts'
import { useOpenEntry } from './useOpenEntry.ts'
import { useRatedHere } from './useRatedHere.ts'
import { SearchButton, useSearchOver } from '../../ui/SearchOver.tsx'

/**
 * Экран контента: что смотрю, что посмотрел, что собираюсь.
 *
 * Порядок блоков тот же, что в здоровье, и по той же причине: сверху то,
 * с чем работают каждый день. Здесь это «смотрю сейчас» — досмотрел
 * и поставил оценку, единственное регулярное действие модуля.
 *
 * Всё остальное — просмотренное, брошенное и намерения — живёт одним
 * списком с переключателем статуса. Три отдельных блока разъехались бы
 * по экрану, а вопросы у них однотипные: что это было и когда.
 *
 * Отдельного экрана записи нет: карточка разворачивается на месте.
 * Записей под сотню, и уход на свой маршрут ради двух строк комментария
 * стоил бы дороже, чем даёт.
 */
export function ContentScreen() {
  const content = useContent()
  // Запись, к которой пришли из ленты или с «Сейчас» (Р-56): развернуть
  // её и прокрутить к ней. Список сам подстраивается под её статус и год.
  const [params] = useSearchParams()
  const focusId = params.get('open')
  // Месяц, по столбику которого тапнули в «Итогах»: «Записи» выставляют
  // его периодом и сбрасывают сюда null — следующий тап снова новость.
  const [jump, setJump] = useState<MonthJump | null>(null)
  // Списки карточек — по `placed`: запись с открытой формой стоит, где стояла.
  const closedHere = useClosedHere(content.placed, content.entries)
  const { closed, wishes, hold, holdScore } = closedHere
  const { rated, keep } = useRatedHere()
  // Цель перехода, закрытая здесь же, в «Смотрю сейчас»: её карточка стоит
  // на месте (Р-104). Без этого та же запись в «Записях» стала бы целью,
  // и экран уехал бы к ней из-под пальца.
  const [met, setMet] = useState<string | null>(null)
  useEffect(() => setMet(null), [focusId])

  // Разбор «к просмотру» (Р-112) — вместо остального экрана. `at` — цель
  // перехода, при которой его открыли: пришли к другой записи — разбора нет.
  // Возвращается экран туда, где стоял: `from` — прокрутка до разбора.
  const [triage, setTriage] = useState<{ at: string | null } | null>(null)
  const [triaged, setTriaged] = useState(false)
  const triaging = triage !== null && triage.at === focusId
  const from = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (triaging) {
      window.scrollTo(0, 0)
    } else if (from.current !== null) {
      window.scrollTo(0, from.current)
      from.current = null
    }
  }, [triaging])

  // Лупа в шапке (Р-133): поиск по всем записям, тоже вместо остального экрана.
  const search = useSearchOver()

  if (content.status === 'loading') return <p className="muted">Открываю базу…</p>
  if (content.status === 'failed') {
    return <p className="error">База не открылась: {content.error}</p>
  }

  // Фильм, закрытый здесь же из «к просмотру», стоит, где стоял, — среди них (Р-131).
  const placed = placedEntries(content.placed, wishes)
  const shown = watchingWith(placed, closed)
  const rate = unratedWith(placed, rated, closed)
  // Удалили её в другом окне, а «Правка» открыта — она ещё цель: «Записи»
  // завелись бы заново, и набранное пропало (Р-128).
  const focus = content.entryOf(focusId ?? '') ?? content.placed.find((entry) => entry.id === focusId) ?? null

  return (
    <>
      <header className="screen-head" hidden={search.open}>
        <div className="screen-head__row">
          <h1>Контент</h1>
          {content.entries.length > 0 && <SearchButton search={search} />}
        </div>
      </header>

      {content.error && <p className="error">Не сохранилось: {content.error}</p>}

      {search.open && (
        <EntrySearch
          search={search}
          content={content}
          closedHere={closedHere}
          // Как в «Смотрю сейчас»: цель перехода, закрытая здесь, целью «Записей» не становится.
          onClosed={(each) => {
            if (each.status === 'active' && each.id === focusId) setMet(focusId)
          }}
        />
      )}

      {triaging && (
        <div hidden={search.open}>
          <Triage content={content} onClose={() => setTriage(null)} />
        </div>
      )}

      {/* На время разбора и поиска остальное спрятано, а не убрано: набранное
          в форме, фильтры и раскрытые карточки на месте. */}
      <div hidden={triaging || search.open}>
        {/* Пустой экран говорит, что сюда писать (Р-70). */}
        {content.entries.length === 0 && (
          <p className="stub">
            Здесь то, что смотришь, читаешь, во что играешь и чему учишься. «Добавить запись» — по
            умолчанию «смотрю» с этим месяцем; досмотрел — поставь оценку, и запись уйдёт в итоги года.
            Фильм — сразу «просмотрено», с сегодняшним днём.
            Что посмотреть потом — статус «к просмотру».
          </p>
        )}

        {/* Закрытая здесь стоит на месте с «Отменить», пока не ушли с экрана
            (Р-104); в числе у заголовка её уже нет, но блок она держит. */}
        {shown.length > 0 && (
          <Fold
            id="content:watching"
            title="Смотрю сейчас"
            summary={watching(content.entries).length}
            reveal={focus?.status === 'active'}
          >
            <ul className="cycles">
              {shown.map((entry) => (
                <EntryCard
                  key={entry.id}
                  entry={entry}
                  content={content}
                  focused={entry.id === focus?.id}
                  closed={closed.get(entry.id)}
                  onClose={(each, place) => {
                    hold(each, place)
                    if (each.id === focusId) setMet(focusId)
                  }}
                  onRate={(each, score) => holdScore(each.id, score)}
                />
              ))}
            </ul>
          </Fold>
        )}

        {/* Досмотрел, а оценку не поставил: разобрать всё разом, рядом кнопок
            в карточке. Оценённая здесь стоит на месте, пока не ушли с экрана
            (Р-107); в числе у заголовка её уже нет, но блок она держит.
            Закрытая наверху сюда не входит, пока стоит там (Р-113). Цель
            перехода раскрывает «Записи» — здесь вторая копия той же карточки
            не нужна. */}
        {rate.length > 0 && (
          <Fold
            id="content:unrated"
            title="Без оценки"
            summary={unrated(content.entries, closed).length}
            folded
          >
            <ul className="cycles">
              {rate.map((entry) => (
                <EntryCard key={entry.id} entry={entry} content={content} rating onRate={keep} />
              ))}
            </ul>
          </Fold>
        )}

        <Suggest content={content} placed={placed} closedHere={closedHere} />

        <NewEntry content={content} />

        <ContentStats
          entries={content.entries}
          onMonth={(year, month) => setJump({ year, month })}
        />

        {/* Ключ по записи: переход к другой записи заново выставляет фильтры.
            Закрытая наверху целью перехода здесь не становится (`met`). */}
        <Archive
          key={focus?.id ?? ''}
          entries={content.placed}
          planned={placed}
          closedHere={closedHere}
          content={content}
          focus={focus?.id === met ? null : focus}
          jump={jump}
          onJumped={() => setJump(null)}
          // Убрал в разборе ту запись, к которой пришли, — «Записи» заводятся
          // заново, и вернуться надо всё равно к «к просмотру».
          initial={triaged ? 'planned' : 'done'}
          onTriage={() => {
            from.current = window.scrollY
            setTriaged(true)
            setTriage({ at: focusId })
          }}
        />
      </div>
    </>
  )
}

/**
 * Заведение записи.
 *
 * По умолчанию — то, что начинают смотреть сейчас: статус «смотрю»,
 * месяц текущий. Это самый частый случай; «к просмотру» и «просмотрено»
 * задним числом переключаются одним тапом в самой форме. Фильм форма сама
 * заводит просмотренным сегодня (Р-130).
 */
function NewEntry({ content }: { content: Content }) {
  /** Заготовка — на момент открытия формы: месяц в ней не сдвигается полночью. */
  const [draft, setDraft] = useState<EntryDraft | null>(null)
  const openEntry = useOpenEntry()

  if (draft === null) {
    return (
      <button
        type="button"
        className="btn btn--wide"
        onClick={() =>
          setDraft({
            type: 'anime',
            title: '',
            start: currentMonth(),
            end: null,
            status: 'active',
            score: null,
          })
        }
      >
        Добавить запись
      </button>
    )
  }

  return (
    <EntryForm
      entries={content.entries}
      draft={draft}
      submitLabel="Добавить"
      onCancel={() => setDraft(null)}
      onSubmit={async (entry) => {
        await content.addEntry(entry)
        setDraft(null)
      }}
      onOpen={(id) => {
        setDraft(null)
        openEntry(id)
      }}
    />
  )
}
