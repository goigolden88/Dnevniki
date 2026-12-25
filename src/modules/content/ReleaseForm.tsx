import { useId, useRef, useState, type FormEvent, type Ref } from 'react'
import { isDateOrMonth, today } from '../../shared/core/dates.ts'
import { differs } from '../../shared/ui/leave.ts'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { PrecisionDate } from './EntryForm.tsx'
import {
  COUNT_NOTE,
  dayText,
  RELEASE_DATE_NOTE,
  RELEASE_UNWRITTEN_NOTE,
  replacesText,
  WEEKDAYS,
} from './labels.ts'
import { parseCount, releaseOf, tappedWeekday, weekdayOf, withCount, type Release } from './release.ts'
import type { ContentEntry } from '../../app/model.ts'

/**
 * «Когда выходит» в раскрытой карточке (Р-109): каждую неделю или один раз.
 *
 * День недели записывается сразу, тапом; число серий и дата — кнопкой: пока
 * дату набирают с клавиатуры, поле отдаёт недобранные годы. Записанное
 * последним заменяет прежнее — расписание у записи одно.
 *
 * Набранная дата живёт здесь, а не в своём поле: о ней должен знать и тап по
 * дню недели — отсчёт идёт с неё, а не читается она — тап не пишет (Р-113).
 *
 * У «смотрю» первыми стоят дни недели, у «к просмотру» — дата: ждут там
 * премьеру. Помнит только введённое и не записанное, остальное показывает
 * по записи: её меняет и синхронизация.
 */
export function ReleaseForm({
  entry,
  onSave,
}: {
  entry: ContentEntry
  onSave: (release: Release | null) => Promise<void>
}) {
  const release = releaseOf(entry)
  const weekly = release?.weekly === true ? release : null
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')
  /** Дата в поле, ещё не записанная. Undefined — не трогали: поле показывает запись. */
  const [typed, setTyped] = useState<string | null | undefined>(undefined)
  /** Тап по дню недели ничего не записал: в поле даты — не день. */
  const [unwritten, setUnwritten] = useState(false)
  /** Сколько раз день недели записан: после каждого поле даты начинается заново. */
  const [taken, setTaken] = useState(0)
  const dateForm = useRef<HTMLFormElement>(null)
  /** Записанная дата: у недельного расписания поле даты пустое. */
  const written = release !== null && weekly === null ? release.date : null
  useUnsaved(typed !== undefined && differs(written, typed))

  function typeDate(next: string | null | undefined) {
    setTyped(next)
    setUnwritten(false)
  }

  function tapDay(weekday: number) {
    // Недобранную дату поле отдаёт пустой, и отличить её от стёртой можно
    // только у него самого.
    const partial = dateForm.current?.querySelector('input')?.validity.badInput === true
    // День — на момент тапа: карточка могла простоять через полночь.
    const next = tappedWeekday(releaseOf(entry), partial ? '' : typed, weekday, today())
    setUnwritten(next === 'unwritten')
    if (next === 'unwritten') return
    save(next, () => {
      typeDate(undefined)
      setTaken((count) => count + 1)
    })
  }

  function save(next: Release | null, done?: () => void) {
    void once(async () => {
      setFailure('')
      try {
        await onSave(next)
        done?.()
      } catch (error) {
        setFailure(notSaved(error))
      }
    })
  }

  const days = (
    <div className="field" key="days">
      <span>Каждую неделю</span>
      <div className="weekdays">
        {WEEKDAYS.map((each, weekday) => {
          const on = weekly !== null && weekdayOf(weekly.date) === weekday
          return (
            <button
              key={each.short}
              type="button"
              className={on ? 'chip chip--on' : 'chip'}
              aria-pressed={on}
              aria-label={each.name}
              onClick={() => guardTap(() => tapDay(weekday))}
            >
              {each.short}
            </button>
          )
        })}
      </div>
    </div>
  )

  const count = weekly && <CountField key="count" release={weekly} busy={busy} onSave={save} />

  // Ключ — по виду расписания и записанным дням недели: стало недельным — поле
  // пустое и снова ждёт день. Одного вида мало: расписание меняется раньше, чем
  // забывается набранное, и поле успело бы принять его за месяц.
  const date = (
    <DateField
      key={`${weekly ? 'weekly' : 'once'} ${taken}`}
      ref={dateForm}
      value={written}
      typed={typed}
      onType={typeDate}
      unwritten={unwritten}
      replaces={replacesText(release)}
      busy={busy}
      onSave={save}
    />
  )

  return (
    <div className="release">
      {entry.status === 'planned' ? [date, days, count] : [days, count, date]}

      {/* По самому полю, а не по прочитанному: кривое тоже надо уметь убрать. */}
      {entry.release !== undefined && (
        <button type="button" className="btn" onClick={() => guardTap(() => save(null))}>
          Убрать
        </button>
      )}
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
    </div>
  )
}

type Save = (next: Release, done: () => void) => void

/** «Сколько серий» у недельного расписания — необязательное. */
function CountField({ release, busy, onSave }: { release: Release; busy: boolean; onSave: Save }) {
  const id = useId()
  /** Введённое и ещё не записанное. Null — поле показывает запись. */
  const [typed, setTyped] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const written = String(release.count ?? '')
  const text = typed ?? written
  const count = parseCount(text)
  useUnsaved(differs(written, text))

  function submit(event: FormEvent) {
    event.preventDefault()
    setChecked(count === 'bad')
    if (count === 'bad') return
    onSave(withCount(release, count), () => setTyped(null))
  }

  return (
    <form className="field" onSubmit={submit}>
      <label htmlFor={id}>Сколько серий, считая с {dayText(release.date, today())}</label>
      <div className="row">
        <input
          id={id}
          value={text}
          inputMode="numeric"
          placeholder="необязательно"
          onChange={(event) => setTyped(event.target.value)}
        />
        <button type="submit" className="btn" disabled={busy}>
          Записать
        </button>
      </div>
      <FieldNote text={checked && count === 'bad' && COUNT_NOTE} />
    </form>
  )
}

/** Одна дата: день или только месяц (Р-25). Набранное держит форма целиком. */
function DateField({
  ref,
  value,
  typed,
  onType,
  unwritten,
  replaces,
  busy,
  onSave,
}: {
  ref: Ref<HTMLFormElement>
  /** Записанная дата. */
  value: string | null
  typed: string | null | undefined
  onType: (next: string | null | undefined) => void
  unwritten: boolean
  /** Что заменит дата: сказано до записи, а не после (Р-113). */
  replaces: string | null
  busy: boolean
  onSave: Save
}) {
  const [checked, setChecked] = useState(false)
  const date = typed === undefined ? value : typed
  const bad = date === null || !isDateOrMonth(date)

  function submit(event: FormEvent) {
    event.preventDefault()
    setChecked(bad)
    if (bad) return
    onSave({ date }, () => onType(undefined))
  }

  return (
    <form ref={ref} className="release__date" onSubmit={submit}>
      <PrecisionDate label="Один раз — день или месяц" value={date} onChange={onType} dayFirst />
      <FieldNote text={unwritten ? RELEASE_UNWRITTEN_NOTE : checked && bad && RELEASE_DATE_NOTE} />
      <button type="submit" className="btn" disabled={busy}>
        Записать дату
      </button>
      {replaces !== null && <small className="muted">{replaces}</small>}
    </form>
  )
}
