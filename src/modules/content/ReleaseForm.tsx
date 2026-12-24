import { useId, useState, type FormEvent } from 'react'
import { isDateOrMonth, today } from '../../shared/core/dates.ts'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { PrecisionDate } from './EntryForm.tsx'
import { COUNT_NOTE, dayText, RELEASE_DATE_NOTE, WEEKDAYS } from './labels.ts'
import { parseCount, releaseOf, weekdayOf, weeklyFrom, withCount, type Release } from './release.ts'
import type { ContentEntry } from '../../app/model.ts'

/**
 * «Когда выходит» в раскрытой карточке (Р-109): каждую неделю или один раз.
 *
 * День недели записывается сразу, тапом; число серий и дата — кнопкой: пока
 * дату набирают с клавиатуры, поле отдаёт недобранные годы. Записанное
 * последним заменяет прежнее — расписание у записи одно.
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
              // День — на момент тапа: карточка могла простоять через полночь.
              onClick={() => guardTap(() => save(weeklyFrom(releaseOf(entry), weekday, today())))}
            >
              {each.short}
            </button>
          )
        })}
      </div>
    </div>
  )

  const count = weekly && <CountField key="count" release={weekly} busy={busy} onSave={save} />

  // Ключ — по виду расписания: стало недельным — поле пустое и снова ждёт день.
  const date = (
    <DateField
      key={weekly ? 'date weekly' : 'date'}
      value={release !== null && weekly === null ? release.date : null}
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
  const text = typed ?? String(release.count ?? '')
  const count = parseCount(text)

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

/** Одна дата: день или только месяц (Р-25). */
function DateField({ value, busy, onSave }: { value: string | null; busy: boolean; onSave: Save }) {
  /** Undefined — не трогали: поле показывает запись. */
  const [typed, setTyped] = useState<string | null | undefined>(undefined)
  const [checked, setChecked] = useState(false)
  const date = typed === undefined ? value : typed
  const bad = date === null || !isDateOrMonth(date)

  function submit(event: FormEvent) {
    event.preventDefault()
    setChecked(bad)
    if (bad) return
    onSave({ date }, () => setTyped(undefined))
  }

  return (
    <form className="release__date" onSubmit={submit}>
      <PrecisionDate label="Один раз — день или месяц" value={date} onChange={setTyped} dayFirst />
      <FieldNote text={checked && bad && RELEASE_DATE_NOTE} />
      <button type="submit" className="btn" disabled={busy}>
        Записать дату
      </button>
    </form>
  )
}
