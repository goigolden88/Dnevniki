import { Fragment, useId, useState, type FormEvent } from 'react'
import { formatDateLoose, isDateStr, plural, today } from '../../shared/core/dates.ts'
import type { Session } from '../../app/model.ts'
import { activityTotals, RECENT_LIMIT, recentWithFocus } from './health.ts'
import { NOTES, parseAmount, sessionText } from './labels.ts'
import { ScrollRow } from './ScrollRow.tsx'
import type { Health, SessionDraft } from './useHealth.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { DATE_NOTE } from '../../ui/notes.ts'
import { TodayButton } from '../../ui/TodayButton.tsx'

/**
 * Тренировки: свод по видам и ввод.
 *
 * Вид активности — тег со `scope: 'activity'`, тот же механизм, что
 * у симптомов. Длительность и дистанция необязательны: пробежка бывает
 * без секундомера, а зарядка без километров, и требовать их значило бы
 * не записать тренировку вовсе.
 *
 * Форма — за кнопкой, как у эпизода и записи контента (Р-73): раскрытая
 * всегда, она занимала экран, а свод по видам уезжал под неё.
 *
 * `focusId` — запись, к которой пришли из ленты (Р-97): она открыта на
 * правку. Id не тренировки — блок его не замечает.
 */
export function Sessions({ health, focusId }: { health: Health; focusId: string | null }) {
  const focus = health.sessions.find((each) => each.id === focusId) ?? null
  const [adding, setAdding] = useState(false)
  /** Какая из последних записей открыта на правку. */
  const [editing, setEditing] = useState<string | null>(focus?.id ?? null)
  /** Цель перехода, пока её правка не закрыта: к ней прокрутить, ради неё развернуть блок. */
  const [target, setTarget] = useState<string | null>(focus?.id ?? null)
  const totals = activityTotals(health.sessions)
  const { recent, apart } = recentWithFocus(health.sessions, focus?.id ?? null)
  const names = new Map(health.tags.map((tag) => [tag.id, tag.name]))

  function done() {
    setEditing(null)
    setTarget(null)
  }

  function rows(list: readonly Session[]) {
    return list.map((session) =>
      session.id === editing ? (
        <ScrollRow key={session.id} scroll={session.id === target}>
          <td colSpan={4}>
            <SessionForm
              health={health}
              session={session}
              submitLabel="Сохранить"
              onSubmit={(draft) => health.updateSession(session.id, draft)}
              onDone={done}
            />
          </td>
        </ScrollRow>
      ) : (
        // Тап по записи — правка, как у эпизода: тем же видом формы, что ввод.
        <Fragment key={session.id}>
          <tr className="tap" onClick={() => setEditing(session.id)}>
            <td>{formatDateLoose(session.date)}</td>
            <td>{names.get(session.activity) ?? '?'}</td>
            <td className="num muted">
              {sessionText(session.durationMin ?? 0, session.distanceKm ?? 0)}
            </td>
            <td className="num">
              <button
                type="button"
                className="link-btn"
                onClick={(event) => {
                  event.stopPropagation()
                  if (!window.confirm(`Удалить тренировку ${formatDateLoose(session.date)}?`)) return
                  void health.removeSession(session.id)
                }}
                aria-label={`Удалить тренировку ${formatDateLoose(session.date)}`}
              >
                ×
              </button>
            </td>
          </tr>
          {session.note && (
            <tr className="tap" onClick={() => setEditing(session.id)}>
              <td colSpan={4} className="muted">
                {session.note}
              </td>
            </tr>
          )}
        </Fragment>
      ),
    )
  }

  return (
    <Fold
      id="health:sessions"
      title="Тренировки"
      summary={health.sessions.length}
      reveal={target !== null}
    >
      {adding ? (
        <SessionForm
          health={health}
          submitLabel="Записать"
          onSubmit={health.addSession}
          onDone={() => setAdding(false)}
        />
      ) : (
        <p>
          <button type="button" className="btn btn--wide" onClick={() => setAdding(true)}>
            Записать тренировку
          </button>
        </p>
      )}

      {totals.length === 0 ? (
        <p className="muted">
          Тренировок пока нет. Вид — словами: бег, зал, плавание; дальше он подскажется сам. Минуты
          и километры — по желанию.
        </p>
      ) : (
        <table className="stats">
          <tbody>
            {totals.map((total) => (
              <tr key={total.activity}>
                <td>{names.get(total.activity) ?? '?'}</td>
                <td className="num">
                  {total.sessions} {plural(total.sessions, ['раз', 'раза', 'раз'])}
                </td>
                <td className="num muted">{sessionText(total.minutes, total.km)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Тем же сворачиванием, что блоки, а не ссылкой-треугольником (Р-73). */}
      {/* Запись из ленты старше последних — отдельно над ними (Р-97). */}
      {apart && (
        <>
          <p className="muted">Из ленты — старше последних {RECENT_LIMIT}:</p>
          <table className="stats">
            <tbody>{rows([apart])}</tbody>
          </table>
        </>
      )}

      {recent.length > 0 && (
        <Fold
          id="health:sessions:recent"
          title="Последние записи"
          summary={recent.length}
          sub
          folded
          reveal={target !== null && apart === null}
        >
          <table className="stats">
            <tbody>{rows(recent)}</tbody>
          </table>
        </Fold>
      )}
    </Fold>
  )
}

/**
 * Форма тренировки — общая для ввода и правки, как у эпизода. При правке
 * заполнена значениями записи; вид в ней словом, как при вводе.
 */
function SessionForm({
  health,
  session,
  submitLabel,
  onSubmit,
  onDone,
}: {
  health: Health
  session?: Session
  submitLabel: string
  onSubmit: (draft: SessionDraft) => Promise<void>
  onDone: () => void
}) {
  /** Запись, какой её открыли: по ней видно, что человек менял. */
  const [was] = useState(session)
  const [activity, setActivity] = useState(
    () => health.tags.find((tag) => tag.id === was?.activity)?.name ?? '',
  )
  const [date, setDate] = useState(was?.date ?? today())
  const [minutes, setMinutes] = useState(text(was?.durationMin))
  const [km, setKm] = useState(text(was?.distanceKm))
  const [note, setNote] = useState(was?.note ?? '')
  // Правка открывается внутри списка, пока форма ввода может быть открыта
  // выше: подсказкам видов нужны разные id.
  const kindsId = useId()

  const kinds = health.tags.filter((tag) => tag.scope === 'activity')
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')
  /** Нажимали «Записать» с непонятым вводом: замечания видны, пока он не поправлен. */
  const [checked, setChecked] = useState(false)

  // Нетронутое не проверяется и остаётся, как в записи: кривая дата или
  // число из старого файла не запирают правку заметки.
  const durationMin = minutes === text(was?.durationMin) ? (was?.durationMin ?? null) : parseAmount(minutes)
  const distanceKm = km === text(was?.distanceKm) ? (was?.distanceKm ?? null) : parseAmount(km)
  const badDate = !isDateStr(date) && date !== was?.date

  /**
   * Одна запись за раз (Я-49 ядра). Флаг стоит и на заведении вида: вид
   * ищется по тегам экрана, и второй тап до перерисовки завёл бы второй
   * «Бег». Форма закрывается после записи, а не до неё; сбой оставляет
   * её открытой с введённым и строкой под ней.
   */
  function submit(event: FormEvent) {
    event.preventDefault()
    const bad = badDate || durationMin === 'bad' || distanceKm === 'bad'
    setChecked(bad)
    if (bad) return

    const name = activity.trim()
    if (!name) return

    void once(async () => {
      setFailure('')
      try {
        const tagId = await health.ensureTag(name, 'activity')
        if (!tagId) return
        await onSubmit({
          activity: tagId,
          date,
          ...(durationMin === null ? {} : { durationMin }),
          ...(distanceKm === null ? {} : { distanceKm }),
          ...(note.trim() ? { note: note.trim() } : {}),
        })
        onDone()
      } catch (error) {
        setFailure(notSaved(error))
      }
    })
  }

  return (
    <form className="form block" onSubmit={submit}>
      <label className="field">
        <span>Вид</span>
        {/* Список подсказывает заведённые виды, но не запирает в них:
            новый вид вписывается тем же полем. */}
        <input
          value={activity}
          list={kindsId}
          placeholder="бег, зал, растяжка"
          // При правке клавиатура не нужна сразу: чаще правят минуты и заметку.
          autoFocus={!session}
          onChange={(event) => setActivity(event.target.value)}
        />
        <datalist id={kindsId}>
          {kinds.map((tag) => (
            <option key={tag.id} value={tag.name} />
          ))}
        </datalist>
      </label>

      <div className="row row--wrap">
        <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        <TodayButton value={date} onPick={setDate} />
        <input
          className="price-input"
          value={minutes}
          inputMode="numeric"
          placeholder="мин"
          onChange={(event) => setMinutes(event.target.value)}
        />
        <input
          className="price-input"
          value={km}
          inputMode="decimal"
          placeholder="км"
          onChange={(event) => setKm(event.target.value)}
        />
        <FieldNote text={checked && badDate && DATE_NOTE} />
        <FieldNote text={checked && durationMin === 'bad' && NOTES.minutes} />
        <FieldNote text={checked && distanceKm === 'bad' && NOTES.km} />
      </div>

      {/* Заметка, как у эпизода и контента: самочувствие, темп, где бегал. */}
      <label className="field">
        <span>Заметка</span>
        <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>

      <div className="form__actions">
        <button type="button" className="btn" onClick={onDone}>
          Отмена
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {submitLabel}
        </button>
      </div>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
    </form>
  )
}

/** Число записи в поле формы; нет числа — пустое поле. */
function text(value: number | undefined): string {
  return value === undefined ? '' : String(value)
}
