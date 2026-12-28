import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { MONTHS_SHORT, today } from '../../shared/core/dates.ts'
import {
  filterEntries,
  groupByMonth,
  hasUndated,
  keepAvailable,
  monthsOf,
  sortEntries,
  startOf,
  statusForMonth,
  yearsOf,
  type EntryStatus,
  type EntryType,
} from './content.ts'
import { entriesText, monthHeading, periodText, statusLabel, TYPES } from './labels.ts'
import { EntryCard } from './EntryCard.tsx'
import { sortPlanned } from './release.ts'
import { triageQueue } from './triage.ts'
import type { ClosedList } from './useClosedHere.ts'
import type { Content } from './useContent.ts'
import type { ContentEntry } from '../../app/model.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { guardTap } from '../../ui/tapGuard.ts'

/** Все годы разом. */
const ALL_YEARS = 'всё время'

/**
 * Записи, у которых даты начала нет или она не читается (Р-34).
 *
 * Отдельным выбором рядом с годами, а не спрятанное внутри них: отбор
 * по году такую запись отбрасывает, и без этого выбора она стала бы
 * невидимой ровно тогда, когда её надо найти и поправить. Появляется,
 * только если такие записи есть.
 */
const UNDATED = 'без даты'

/** Что выбрано в периоде. Год и месяцы связаны, и живут они вместе. */
type Period = {
  /** `YYYY`, `ALL_YEARS` либо `UNDATED`. */
  year: string
  /** Месяцы 1..12. Пусто — все месяцы выбранного года. */
  months: number[]
}

/** Месяц, выбранный тапом по столбику «Итогов». */
export type MonthJump = {
  /** `YYYY`. */
  year: string
  /** 1..12. */
  month: number
}

/**
 * Статусы отдельными переключателями.
 *
 * «Смотрю» сюда не входит: активное стоит блоком наверху экрана, и второе
 * место для него развело бы одно и то же по двум спискам. Остальные три —
 * три разных вопроса: что посмотрел, что бросил, что собираюсь.
 */
const TABS: EntryStatus[] = ['done', 'dropped', 'planned']

/**
 * Высота липкой полосы демо (Я-44 ядра), 0 — её нет.
 *
 * Полосу рисует ядро, и высота у неё не постоянная: на узком экране надпись
 * с кнопкой переносится, а под ними может встать строка ошибки. Число в CSS
 * разошлось бы с ней на первом же переносе — поэтому замер.
 */
function useDemoBarHeight(): number {
  const [height, setHeight] = useState(0)

  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.demo-bar')
    if (bar === null) return
    const measure = () => setHeight(bar.offsetHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(bar)
    return () => watch.disconnect()
  }, [])

  return height
}

/**
 * Список записей: статус, тип, период, поиск — и разбивка по месяцам.
 *
 * Период устроен слоями (Р-47): сверху три готовых ответа — всё, этот год,
 * этот месяц, — а под ними, если развернуть, выбор года и месяцев вручную.
 * Месяцы предлагаются только те, что есть в выбранном году: иначе при
 * нескольких годах «мар» означал бы март любого из них.
 *
 * Месяцы заодно остаются заголовками в самом списке — так дневник и вёлся
 * в Obsidian. Фильтр отвечает на «покажи апрель», заголовки — на «что было
 * за год». Вопросы разные (Р-45).
 */
export function Archive({
  entries,
  planned,
  closedHere,
  content,
  focus = null,
  jump = null,
  onJumped,
  onTriage,
  initial = 'done',
}: {
  entries: ContentEntry[]
  /** Они же для «к просмотру»: фильм, закрытый здесь, ещё стоит среди них (Р-131). */
  planned: ContentEntry[]
  closedHere: ClosedList
  content: Content
  /** Запись, к которой пришли из ленты (Р-56). Активная живёт выше, не здесь. */
  focus?: ContentEntry | null
  /** Месяц из «Итогов»: выставить его периодом и доехать сюда. */
  jump?: MonthJump | null
  /** Месяц выставлен — тот, кто его прислал, может о нём забыть. */
  onJumped?: () => void
  /** «Разобрать список» (Р-112): разбор встаёт вместо экрана, держит его экран. */
  onTriage: () => void
  /** С каким статусом открыть, если цели перехода нет. */
  initial?: EntryStatus
}) {
  const years = yearsOf(entries)
  const thisYear = today().slice(0, 4)
  const thisMonth = Number(today().slice(5, 7))
  const target = focus !== null && focus.status !== 'active' ? focus : null

  const [status, setStatus] = useState<EntryStatus>(target ? target.status : initial)
  const [type, setType] = useState<EntryType | null>(null)
  // Свежий год по умолчанию — то же, что в «Итогах». Иначе при появлении
  // второго года экран открывался бы сразу обоими, и чем дальше, тем длиннее.
  // Пришли к записи — год её, иначе она окажется за фильтром.
  const [period, setPeriod] = useState<Period>(() => {
    const fallback = { year: years[0] ?? ALL_YEARS, months: [] }
    if (!target || target.status === 'planned') return fallback
    const start = startOf(target)
    return start === null ? { year: UNDATED, months: [] } : { year: start.slice(0, 4), months: [] }
  })
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const demoBar = useDemoBarHeight()

  // Доехать до блока после тапа по месяцу. Свёрнутый блок разворачивается
  // уже после того, как месяц выставлен, — тогда якорь появится позже,
  // и прокрутка случится в момент его появления.
  const anchor = useRef<HTMLDivElement | null>(null)
  const scrollPending = useRef(false)
  const scrollIfPending = useCallback(() => {
    if (!scrollPending.current || anchor.current === null) return
    scrollPending.current = false
    anchor.current.closest('section')?.scrollIntoView({ block: 'start' })
  }, [])
  const setAnchor = useCallback(
    (node: HTMLDivElement | null) => {
      anchor.current = node
      scrollIfPending()
    },
    [scrollIfPending],
  )

  // Тап по месяцу в «Итогах» — тот же отбор, что «Выбрать период» → год
  // и месяц. Тип и поиск не трогаются: ручной выбор периода их тоже не
  // сбрасывает. Статус меняется, только если в нынешнем месяцу показать нечего.
  useEffect(() => {
    if (jump === null) return
    setStatus(statusForMonth(entries, jump.year, jump.month, status) ?? status)
    setPeriod({ year: jump.year, months: [jump.month] })
    setOpen(true)
    scrollPending.current = true
    scrollIfPending()
    onJumped?.()
    // Срабатывает на сам тап, а не на смену списка или статуса.
  }, [jump])

  // У намерений даты нет по определению (Р-21), как и у записей с испорченной
  // датой. Выбор периода над ними — переключатель, которому нечего переключать.
  const dated = status !== 'planned' && period.year !== UNDATED

  // Месяцы считаются по статусу и году, но не по типу: иначе ряд чипов
  // перестраивался бы под пальцем при каждом переключении соседнего фильтра.
  const inStatusEntries = (status === 'planned' ? planned : entries).filter((entry) => entry.status === status)
  const months = monthsOf(inStatusEntries, period.year === ALL_YEARS ? null : period.year)

  const found = filterEntries(inStatusEntries, {
    type,
    query,
    year: dated && period.year !== ALL_YEARS ? period.year : null,
    months: dated ? period.months : [],
    undated: status !== 'planned' && period.year === UNDATED,
  })
  // У «к просмотру» порядок свой — что скоро выходит, сверху (Р-110), — и месяцы
  // начала его не режут: группа одна.
  const shown = status === 'planned' ? sortPlanned(found, today(), content.dates) : sortEntries(found)
  const groups =
    status === 'planned' && shown.length > 0 ? [{ month: null, entries: shown }] : groupByMonth(shown)
  const inStatus = inStatusEntries.length

  // Весь список, а не то, что оставили тип и поиск: разбирают его целиком.
  const day = today()
  const toTriage = useMemo(
    () => (status === 'planned' ? triageQueue(content.entries, day, content.dates).length : 0),
    [status, content.entries, day, content.dates],
  )

  /** Смена года: выбранные месяцы не сбрасываются, а сужаются до доступных. */
  function pickYear(year: string) {
    const scope = year === ALL_YEARS || year === UNDATED ? null : year
    setPeriod({ year, months: keepAvailable(period.months, monthsOf(inStatusEntries, scope)) })
  }

  function toggleMonth(month: number) {
    setPeriod({
      year: period.year,
      months: period.months.includes(month)
        ? period.months.filter((each) => each !== month)
        : [...period.months, month],
    })
  }

  function pickStatus(next: EntryStatus) {
    setStatus(next)
    // По той же причине, по которой месяцы сужаются при смене года:
    // у брошенного апреля может не быть вовсе.
    const scope = period.year === ALL_YEARS || period.year === UNDATED ? null : period.year
    const available = monthsOf(
      entries.filter((entry) => entry.status === next),
      scope,
    )
    setPeriod({ year: period.year, months: keepAvailable(period.months, available) })
  }

  const presets: { label: string; period: Period }[] = [
    { label: 'Всё', period: { year: ALL_YEARS, months: [] } },
    { label: 'Этот год', period: { year: thisYear, months: [] } },
    { label: 'Этот месяц', period: { year: thisYear, months: [thisMonth] } },
  ]

  function isPreset(each: Period): boolean {
    return (
      each.year === period.year &&
      each.months.length === period.months.length &&
      each.months.every((month) => period.months.includes(month))
    )
  }

  const periods = [...years, ...(hasUndated(inStatusEntries) ? [UNDATED] : []), ALL_YEARS]
  // Разворачивать нечего, когда и год один, и месяцев меньше двух.
  const adjustable = periods.length > 2 || months.length > 1

  return (
    <Fold
      id="content:archive"
      title="Записи"
      summary={entries.filter((entry) => entry.status !== 'active').length}
      reveal={target !== null || jump !== null}
    >

      <div className="chips" ref={setAnchor}>
        {TABS.map((each) => (
          <button
            key={each}
            type="button"
            className={each === status ? 'chip chip--on' : 'chip'}
            aria-pressed={each === status}
            onClick={() => pickStatus(each)}
          >
            {statusLabel(each)}
          </button>
        ))}
      </div>

      <div className="chips">
        <button
          type="button"
          className={type === null ? 'chip chip--on' : 'chip'}
          aria-pressed={type === null}
          onClick={() => setType(null)}
        >
          Всё
        </button>
        {TYPES.map((each) => (
          <button
            key={each.key}
            type="button"
            className={each.key === type ? 'chip chip--on' : 'chip'}
            aria-pressed={each.key === type}
            onClick={() => setType(each.key)}
          >
            {each.label}
          </button>
        ))}
      </div>

      {status !== 'planned' && adjustable && (
        <>
          <div className="chips">
            {presets.map((each) => (
              <button
                key={each.label}
                type="button"
                className={isPreset(each.period) ? 'chip chip--on' : 'chip'}
                aria-pressed={isPreset(each.period)}
                onClick={() => setPeriod(each.period)}
              >
                {each.label}
              </button>
            ))}
            <button
              type="button"
              className={open ? 'chip chip--on' : 'chip'}
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {open ? 'Свернуть' : 'Выбрать период'}
            </button>
          </div>

          {open && (
            <>
              {periods.length > 2 && (
                <div className="chips chips--nested">
                  {periods.map((each) => (
                    <button
                      key={each}
                      type="button"
                      className={each === period.year ? 'chip chip--on' : 'chip'}
                      aria-pressed={each === period.year}
                      onClick={() => pickYear(each)}
                    >
                      {each === ALL_YEARS ? 'Все годы' : each}
                    </button>
                  ))}
                </div>
              )}

              {dated && months.length > 1 && (
                <div className="chips chips--nested">
                  <button
                    type="button"
                    className={period.months.length === 0 ? 'chip chip--on' : 'chip'}
                    aria-pressed={period.months.length === 0}
                    onClick={() => setPeriod({ year: period.year, months: [] })}
                  >
                    Все месяцы
                  </button>
                  {months.map((each) => (
                    <button
                      key={each}
                      type="button"
                      className={period.months.includes(each) ? 'chip chip--on' : 'chip'}
                      aria-pressed={period.months.includes(each)}
                      onClick={() => toggleMonth(each)}
                    >
                      {MONTHS_SHORT[each - 1]}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}

      {toTriage > 0 && (
        <button type="button" className="btn btn--wide triage-open" onClick={() => guardTap(onTriage)}>
          Разобрать список · {toTriage}
        </button>
      )}

      {/* Прилипает к верху, как закреплённая строка таблицы (Р-101): список
          длинный, и ходить за поиском наверх не нужно. Под полосой демо, если
          она есть, — та тоже липкая, и перекрывать её нельзя. */}
      <div className="search-pin" style={{ '--pin-top': `${demoBar}px` } as CSSProperties}>
        <input
          className="search"
          value={query}
          placeholder="Поиск по названию"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {shown.length === 0 ? (
        <p className="muted">
          {inStatus === 0
            ? `Пока ничего с меткой «${statusLabel(status)}».`
            : 'Под фильтры ничего не подошло.'}
        </p>
      ) : (
        <>
          {/* Период называется словами всегда, даже когда ряды свёрнуты:
              иначе короткий список молча выдавал бы себя за весь. */}
          <p className="muted">
            {shown.length === inStatus
              ? entriesText(shown.length)
              : `Показано ${shown.length} из ${inStatus}`}
            {dated &&
              ` · ${periodText(period.year === ALL_YEARS ? null : period.year, period.months)}`}
          </p>

          {groups.map((group) => (
            <div className="month-group" key={group.month ?? 'нет даты'}>
              {/* Заголовок молчит, когда группа одна и она без даты:
                  подписывать «Без даты» весь список намерений незачем. */}
              {!(groups.length === 1 && group.month === null) && (
                <h3 className="month-group__head">
                  {monthHeading(group.month)}
                  <span className="muted"> · {group.entries.length}</span>
                </h3>
              )}

              <ul className="cycles">
                {group.entries.map((entry) => (
                  <EntryCard
                    key={entry.id}
                    entry={entry}
                    content={content}
                    focused={entry.id === target?.id}
                    closed={closedHere.closedAt('archive', entry.id)}
                    onClose={(each, place) => closedHere.hold(each, place, 'archive')}
                    onRate={(each, score) => closedHere.holdScore(each.id, score)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </Fold>
  )
}
