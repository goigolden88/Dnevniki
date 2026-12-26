import { Fragment, useId, useState, type FormEvent } from 'react'
import { formatDateLoose, isDateStr, plural, today } from '../../shared/core/dates.ts'
import type { Session } from '../../app/model.ts'
import { activityTotals, RECENT_LIMIT, recentWithFocus } from './health.ts'
import { NOTES, parseAmount, SESSION_FIELD_NAMES, sessionText } from './labels.ts'
import { ScrollRow } from './ScrollRow.tsx'
import type { Health, SessionDraft } from './useHealth.ts'
import { useRowEdit, useTellRow } from './useRowEdit.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { dateNote, oddDate } from '../../ui/oddDate.ts'
import { OddDate } from '../../ui/OddDate.tsx'
import { TodayButton } from '../../ui/TodayButton.tsx'
import { useOddDate } from '../../ui/useOddDate.ts'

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
  /** Какая из последних записей открыта на правку — какой её открыли, как в «Измерениях» (Р-128). */
  const [editing, setEditing] = useState<Session | null>(focus)
  /** Цель перехода, пока её правка не закрыта: к ней прокрутить, ради неё развернуть блок. */
  const [target, setTarget] = useState<string | null>(focus?.id ?? null)
  const totals = activityTotals(health.sessions)
  const { recent, apart } = recentWithFocus(health.sessions, focusId, editing)
  const names = new Map(health.tags.map((tag) => [tag.id, tag.name]))
  const { onDirty, leaveRow } = useRowEdit()

  function done() {
    setEditing(null)
    setTarget(null)
  }

  function rows(list: readonly Session[]) {
    return list.map((session) =>
      session.id === editing?.id ? (
        <ScrollRow key={session.id} scroll={session.id === target}>
          <td colSpan={4}>
            <SessionForm health={health} session={session} onDone={done} onDirty={onDirty} />
          </td>
        </ScrollRow>
      ) : (
        // Тап по записи — правка, как у эпизода: тем же видом формы, что ввод.
        <Fragment key={session.id}>
          <tr className="tap" onClick={() => leaveRow(() => setEditing(session))}>
            <td>{formatDateLoose(session.date)}</td>
            <td>{names.get(session.activity) ?? '?'}</td>
            <td className="num num--wrap muted">
              <Amounts minutes={session.durationMin ?? 0} km={session.distanceKm ?? 0} />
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
            <tr className="tap" onClick={() => leaveRow(() => setEditing(session))}>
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
        <SessionForm health={health} onDone={() => setAdding(false)} />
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
                <td className="num num--wrap muted">
                  <Amounts minutes={total.minutes} km={total.km} />
                </td>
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

/** Поля формы, как они набраны. */
type Typed = { activity: string; date: string; minutes: string; km: string; note: string }

/**
 * Числа из полей. Нетронутое не проверяется и остаётся, как в записи: кривая
 * дата или число из старого файла не запирают правку заметки.
 */
function readTyped({ date, minutes, km }: Typed, opened: Session | undefined) {
  return {
    durationMin: minutes === text(opened?.durationMin) ? (opened?.durationMin ?? null) : parseAmount(minutes),
    distanceKm: km === text(opened?.distanceKm) ? (opened?.distanceKm ?? null) : parseAmount(km),
    badDate: !isDateStr(date) && date !== opened?.date,
  }
}

/** Тренировка из полей, кроме вида; null — что-то в них не понято. */
function draftFrom(
  typed: Typed,
  { durationMin, distanceKm, badDate }: ReturnType<typeof readTyped>,
): Omit<SessionDraft, 'activity'> | null {
  if (durationMin === 'bad' || distanceKm === 'bad' || badDate) return null
  const note = typed.note.trim()
  return {
    date: typed.date,
    ...(durationMin === null ? {} : { durationMin }),
    ...(distanceKm === null ? {} : { distanceKm }),
    ...(note ? { note } : {}),
  }
}

/**
 * Форма тренировки — общая для ввода и правки, как у эпизода. При правке
 * заполнена значениями записи; вид в ней словом, как при вводе.
 */
function SessionForm({
  health,
  session,
  onDone,
  onDirty,
}: {
  health: Health
  session?: Session
  onDone: () => void
  /** Правка: набрано ли в ней — списку, который её закроет. */
  onDirty?: (dirty: boolean) => void
}) {
  /** Запись, какой её открыли: по ней видно, что человек менял (Р-128). */
  const [opened, setOpened] = useState(session)
  /** Поля, какими форма открылась; записали, а форма ещё стоит — какими записаны. */
  const [start, setStart] = useState<Typed>(() => ({
    activity: health.tags.find((tag) => tag.id === opened?.activity)?.name ?? '',
    date: opened?.date ?? today(),
    minutes: text(opened?.durationMin),
    km: text(opened?.distanceKm),
    note: opened?.note ?? '',
  }))
  const [activity, setActivity] = useState(start.activity)
  const [date, setDate] = useState<string>(start.date)
  const [minutes, setMinutes] = useState(start.minutes)
  const [km, setKm] = useState(start.km)
  const [note, setNote] = useState(start.note)
  const typed: Typed = { activity, date, minutes, km, note }
  const dirty = differs(start, typed)
  useUnsaved(dirty)
  useTellRow(dirty, onDirty)
  // Правка открывается внутри списка, пока форма ввода может быть открыта
  // выше: подсказкам видов нужны разные id.
  const kindsId = useId()

  const kinds = health.tags.filter((tag) => tag.scope === 'activity')
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')
  /** Ответ на «Сохранить», когда запись тем временем изменили или удалили. */
  const [result, setResult] = useState<Edited<Session> | null>(null)
  /** Нажимали «Записать» с непонятым вводом: замечания видны, пока он не поправлен. */
  const [checked, setChecked] = useState(false)

  const read = readTyped(typed, opened)
  const { durationMin, distanceKm, badDate } = read
  const odd = useOddDate(date === opened?.date ? null : oddDate('Дата', date, today(), { past: true }))

  /**
   * Одна запись за раз (Я-49 ядра). Флаг стоит и на заведении вида: вид
   * ищется по тегам экрана, и второй тап до перерисовки завёл бы второй
   * «Бег». Форма закрывается после записи, а не до неё; сбой оставляет
   * её открытой с введённым и строкой под ней. `revive` — человек ответил
   * «вернуть» об удалённой, `sure` — «записать как есть» о необычной дате (Р-129).
   */
  function save(revive: boolean, sure = false) {
    const draft = draftFrom(typed, read)
    setChecked(draft === null)
    if (draft === null) return

    const name = activity.trim()
    if (!name) return
    if (!sure && odd.asks(revive)) return

    void once(async () => {
      setFailure('')
      setResult(null)
      try {
        if (opened) {
          const answer = await update(opened, name, draft, revive)
          if (answer.kind === 'over') {
            setOpened(answer.opened)
            setStart(typed)
          }
          if (answer.kind !== 'saved') return setResult(answer)
        } else {
          const tagId = await health.ensureTag(name, 'activity')
          if (!tagId) return
          await health.addSession({ activity: tagId, ...draft })
        }
        onDone()
      } catch (error) {
        setFailure(notSaved(error))
      }
    })
  }

  function update(from: Session, name: string, draft: Omit<SessionDraft, 'activity'>, revive: boolean) {
    // Вид не трогали — остаётся лежащий: искать его по слову нельзя, вид могли
    // переименовать, и нашёлся бы другой. Вернуть надо с живым: свой у удалённой
    // могли тем временем слить с другим.
    const lives = health.tags.some((tag) => tag.id === from.activity)
    const renamed = name !== start.activity.trim() || (revive && !lives)
    return health.updateSession({
      opened: from,
      draft,
      untouched: draftFrom(start, readTyped(start, from)) ?? undefined,
      kind: renamed ? name : null,
      revive,
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    save(false)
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
        <input ref={odd.field} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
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
        <FieldNote text={checked && badDate && dateNote(date)} />
        <FieldNote text={checked && durationMin === 'bad' && NOTES.minutes} />
        <FieldNote text={checked && distanceKm === 'bad' && NOTES.km} />
      </div>

      {/* Заметка, как у эпизода и контента: самочувствие, темп, где бегал. */}
      <label className="field">
        <span>Заметка</span>
        <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>

      <OddDate odd={odd} busy={busy} onWrite={(revive) => save(revive, true)}>
        <div className="form__actions">
          <button type="button" className="btn" onClick={onDone}>
            Отмена
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {opened ? 'Сохранить' : 'Записать'}
          </button>
        </div>
      </OddDate>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
      {/* «Понятно» закрывает, только если после ответа ничего не дописали. */}
      <EditedNote
        result={result}
        names={SESSION_FIELD_NAMES}
        onRevive={() => save(true)}
        onClose={() => (result?.kind === 'over' && dirty ? setResult(null) : onDone())}
      />
    </form>
  )
}

/**
 * Минуты и километры в ячейке: на узком телефоне километры уходят под минуты,
 * а число от своей единицы не отрывается.
 */
function Amounts({ minutes, km }: { minutes: number; km: number }) {
  return [sessionText(minutes, 0), sessionText(0, km)].filter(Boolean).map((part, index) => (
    <Fragment key={part}>
      {index > 0 && ' · '}
      <span className="whole">{part}</span>
    </Fragment>
  ))
}

/** Число записи в поле формы; нет числа — пустое поле. */
function text(value: number | undefined): string {
  return value === undefined ? '' : String(value)
}
