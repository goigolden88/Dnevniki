import { Fragment, useState, type FormEvent } from 'react'
import { formatDate, formatDateLoose, isDateStr, today } from '../../shared/core/dates.ts'
import type { Measure } from '../../app/model.ts'
import { metricsOf, RECENT_LIMIT, recentWithFocus, resolveMetric, series } from './health.ts'
import {
  changeText,
  measureText,
  METRICS,
  measureFieldNames,
  metricLabel,
  metricUnit,
  NOTES,
  parseNumber,
  rangeText,
} from './labels.ts'
import { Chart } from './Chart.tsx'
import { ScrollRow } from './ScrollRow.tsx'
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
import type { Health, MeasureDraft } from './useHealth.ts'

/**
 * Измерения: ряд с графиком и ввод.
 *
 * Метрика — свободная строка в модели, но в интерфейсе предлагаются три
 * готовые: вес, давление, рост. Своя заводится чипом «+ своя»: до него
 * завести её было нечем вовсе, хотя модель это позволяла. Дальше она
 * стоит в переключателе сама, как только записано первое значение.
 *
 * `focusId` — запись, к которой пришли из ленты (Р-97): выбрана её метрика,
 * она открыта на правку. Id не измерения — блок его не замечает.
 */
export function Measures({ health, focusId }: { health: Health; focusId: string | null }) {
  const focus = health.measures.find((each) => each.id === focusId) ?? null
  const known = metricsOf(health.measures)
  // Готовые метрики стоят первыми всегда, даже пустые: без этого не
  // с чего начать, когда измерений ещё нет ни одного.
  const all = [...METRICS.map((each) => each.key), ...known.filter((each) => !isPreset(each))]
  const [metric, setMetric] = useState<string>(focus?.metric ?? all[0] ?? 'weight')
  const [naming, setNaming] = useState(false)
  const [newName, setNewName] = useState('')
  /**
   * Какая из последних записей открыта на правку — сама запись, какой её открыли,
   * а не номер: удалят её в другом окне — строка с набранным останется (Р-128).
   */
  const [editing, setEditing] = useState<Measure | null>(focus)
  /** Цель перехода, пока её правка не закрыта: к ней прокрутить, ради неё развернуть блок. */
  const [target, setTarget] = useState<string | null>(focus?.id ?? null)
  // Только что выбранная своя метрика ещё без единого значения — в ряду
  // её нет, а показать выбранное надо.
  const shown = all.includes(metric) ? all : [...all, metric]
  const { onDirty, leaveRow } = useRowEdit()
  useUnsaved(naming && differs('', newName))

  /** Другая метрика — другой список: начатая правка закроется вместе со своим. */
  function pick(next: string, go: () => void) {
    if (next === metric) go()
    else leaveRow(go)
  }

  function pickNew(event: FormEvent) {
    event.preventDefault()
    const clean = newName.trim()
    if (!clean) return
    const next = resolveMetric(health.measures, clean, METRICS)
    pick(next, () => {
      setMetric(next)
      setNaming(false)
      setNewName('')
    })
  }

  const row = series(health.measures, metric)
  const { recent, apart } = recentWithFocus(
    health.measures.filter((measure) => measure.metric === metric),
    focusId,
    editing?.metric === metric ? editing : null,
  )

  function done() {
    setEditing(null)
    setTarget(null)
  }

  function rows(list: readonly Measure[]) {
    return list.map((measure) =>
      measure.id === editing?.id ? (
        <ScrollRow key={measure.id} scroll={measure.id === target}>
          <td colSpan={3}>
            <MeasureForm
              metric={measure.metric}
              health={health}
              measure={measure}
              onDone={done}
              onDirty={onDirty}
            />
          </td>
        </ScrollRow>
      ) : (
        // Тап по записи — правка, как у тренировки и эпизода.
        <Fragment key={measure.id}>
          <tr className="tap" onClick={() => leaveRow(() => setEditing(measure))}>
            <td>{formatDateLoose(measure.date)}</td>
            <td className="num">{measureText(measure.metric, measure.value, measure.value2)}</td>
            <td className="num">
              <button
                type="button"
                className="link-btn"
                onClick={(event) => {
                  event.stopPropagation()
                  if (!window.confirm(`Удалить измерение ${formatDateLoose(measure.date)}?`)) return
                  void health.removeMeasure(measure.id)
                }}
                aria-label={`Удалить измерение ${formatDateLoose(measure.date)}`}
              >
                ×
              </button>
            </td>
          </tr>
          {/* Заметка правится — значит, должна быть видна. */}
          {measure.note && (
            <tr className="tap" onClick={() => leaveRow(() => setEditing(measure))}>
              <td colSpan={3} className="muted">
                {measure.note}
              </td>
            </tr>
          )}
        </Fragment>
      ),
    )
  }

  return (
    <Fold
      id="health:measures"
      title="Измерения"
      summary={health.measures.length}
      reveal={target !== null}
    >

      <div className="chips">
        {shown.map((each) => (
          <button
            key={each}
            type="button"
            className={each === metric ? 'chip chip--on' : 'chip'}
            aria-pressed={each === metric}
            onClick={() => pick(each, () => setMetric(each))}
          >
            {metricLabel(each)}
          </button>
        ))}
        <button
          type="button"
          className={naming ? 'chip chip--on' : 'chip'}
          aria-expanded={naming}
          onClick={() => setNaming(!naming)}
        >
          + своя
        </button>
      </div>

      {naming && (
        <form className="row row--wrap" onSubmit={pickNew}>
          <input
            value={newName}
            placeholder="пульс, сахар, талия"
            aria-label="Название своей метрики"
            autoFocus
            onChange={(event) => setNewName(event.target.value)}
          />
          <button type="submit" className="btn">
            Выбрать
          </button>
        </form>
      )}

      {row === null ? (
        <p className="muted">Измерений пока нет. Первое задаст точку отсчёта.</p>
      ) : (
        <>
          <Chart series={row} />
          <p className="muted">
            Сейчас {measureText(metric, row.last.value, row.last.value2)}, от{' '}
            {formatDate(row.first.date)}{' '}
            {row.delta === 0 ? 'без изменений' : changeText(metric, row.delta)}. Размах{' '}
            {rangeText(row.min, row.max)}.
          </p>
        </>
      )}

      <MeasureForm metric={metric} health={health} />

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
        <table className="stats">
          <tbody>{rows(recent)}</tbody>
        </table>
      )}
    </Fold>
  )
}

/** Число записи в поле формы; нет числа — пустое поле. */
function text(value: number | undefined): string {
  return value === undefined ? '' : String(value)
}

function isPreset(metric: string): boolean {
  return METRICS.some((each) => each.key === metric)
}

/** Поля формы, как они набраны. */
type Typed = { date: string; value: string; second: string; note: string }

/**
 * Числа из полей. Нетронутое не проверяется и остаётся, как в записи: кривая
 * дата или число из старого файла не запирают правку заметки.
 */
function readTyped({ date, value, second }: Typed, opened: Measure | undefined, paired: boolean) {
  return {
    first: opened && value === text(opened.value) ? opened.value : parseNumber(value),
    other: !paired
      ? null
      : second === text(opened?.value2)
        ? (opened?.value2 ?? null)
        : parseNumber(second),
    badDate: !isDateStr(date) && date !== opened?.date,
  }
}

/** Измерение из полей; null — что-то в них не понято. */
function draftFrom(
  metric: string,
  typed: Typed,
  { first, other, badDate }: ReturnType<typeof readTyped>,
): MeasureDraft | null {
  if (first === null || first === 'bad' || other === 'bad' || badDate) return null
  const note = typed.note.trim()
  return {
    metric,
    date: typed.date,
    value: first,
    ...(other === null ? {} : { value2: other }),
    ...(note ? { note } : {}),
  }
}

/**
 * У давления два числа, у остальных одно. Форма это знает, модель — нет.
 *
 * Одна на ввод и правку. При правке заполнена значениями записи, и к ним
 * добавляется заметка — ввод строкой её не спрашивает, а у перенесённых
 * из дневников измерений она бывает. Метрика при правке не меняется.
 */
function MeasureForm({
  metric,
  health,
  measure,
  onDone,
  onDirty,
}: {
  metric: string
  health: Health
  measure?: Measure
  onDone?: () => void
  /** Правка: набрано ли в ней — списку, который её закроет. */
  onDirty?: (dirty: boolean) => void
}) {
  /** Запись, какой её открыли: по ней видно, что человек менял (Р-128). */
  const [opened, setOpened] = useState(measure)
  /**
   * С чего начали: у правки — запись, у ввода — пустые поля и дата последней
   * записи отсюда. Ввод остаётся на экране: записал за вчера — вчера в поле
   * и осталось, и это не набранное.
   */
  const [start, setStart] = useState<Typed>(() => ({
    date: opened?.date ?? today(),
    value: text(opened?.value),
    second: text(opened?.value2),
    note: opened?.note ?? '',
  }))
  const [date, setDate] = useState(start.date)
  const [value, setValue] = useState(start.value)
  const [second, setSecond] = useState(start.second)
  const [note, setNote] = useState(start.note)
  const typed: Typed = { date, value, second, note }
  const dirty = differs(start, typed)
  useUnsaved(dirty)
  useTellRow(dirty, onDirty)
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')
  /** Ответ на «Сохранить», когда запись тем временем изменили или удалили. */
  const [result, setResult] = useState<Edited<Measure> | null>(null)
  /**
   * Нажимали «Записать» с непонятым вводом: замечания видны, пока он не
   * поправлен. Помнится метрика — под соседней им делать нечего.
   */
  const [checked, setChecked] = useState<string | null>(null)

  // Своя метрика пары не имеет: у неё в списке нет записи вовсе.
  const paired = typeof METRICS.find((each) => each.key === metric)?.second === 'string'

  const read = readTyped(typed, opened, paired)
  const { first, other, badDate } = read
  const noted = checked === metric
  const odd = useOddDate(date === opened?.date ? null : oddDate('Дата', date, today(), { past: true }))

  function submit(event: FormEvent) {
    event.preventDefault()
    write(false)
  }

  /** `sure` — о необычной дате уже ответили «записать как есть» (Р-129). */
  function write(revive: boolean, sure = false) {
    const draft = draftFrom(metric, typed, read)
    setChecked(draft === null ? metric : null)
    if (draft === null) return
    if (!sure && odd.asks(revive)) return

    if (opened) {
      save(opened, draft, revive)
      return
    }
    void health.addMeasure(draft)
    setStart({ ...start, date })
    setValue('')
    setSecond('')
  }

  /**
   * Правка закрывается после записи, а не до неё; сбой оставляет её открытой
   * с введённым и строкой под ней. `revive` — человек ответил «вернуть».
   */
  function save(from: Measure, draft: MeasureDraft, revive: boolean) {
    void once(async () => {
      setFailure('')
      setResult(null)
      try {
        const untouched = draftFrom(metric, start, readTyped(start, from, paired)) ?? undefined
        const answer = await health.updateMeasure({ opened: from, draft, untouched, revive })
        if (answer.kind === 'saved') return onDone?.()
        if (answer.kind === 'over') {
          setOpened(answer.opened)
          setStart(typed)
        }
        setResult(answer)
      } catch (error) {
        setFailure(notSaved(error))
      }
    })
  }

  const fields = (
    <>
      <input ref={odd.field} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      <TodayButton value={date} onPick={setDate} />
      <input
        className="price-input"
        value={value}
        inputMode="decimal"
        placeholder={paired ? 'верх' : metricUnit(metric) || 'значение'}
        onChange={(event) => setValue(event.target.value)}
      />
      {paired && (
        <input
          className="price-input"
          value={second}
          inputMode="decimal"
          placeholder="низ"
          onChange={(event) => setSecond(event.target.value)}
        />
      )}
    </>
  )

  const badValue = first === null || first === 'bad'
  const notes = (
    <>
      <FieldNote text={noted && badDate && dateNote(date)} />
      <FieldNote text={noted && badValue && (paired ? NOTES.upper : NOTES.value)} />
      <FieldNote text={noted && other === 'bad' && NOTES.lower} />
    </>
  )

  if (!opened) {
    return (
      <form className="row row--wrap" onSubmit={submit}>
        {fields}
        <OddDate odd={odd} onWrite={(revive) => write(revive, true)}>
          <button type="submit" className="btn">
            Записать
          </button>
        </OddDate>
        {notes}
      </form>
    )
  }

  return (
    <form className="form block" onSubmit={submit}>
      <div className="row row--wrap">
        {fields}
        {notes}
      </div>

      <label className="field">
        <span>Заметка</span>
        <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>

      <OddDate odd={odd} busy={busy} onWrite={(revive) => write(revive, true)}>
        <div className="form__actions">
          <button type="button" className="btn" onClick={onDone}>
            Отмена
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            Сохранить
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
        names={measureFieldNames(paired)}
        onRevive={() => write(true)}
        onClose={() => (result?.kind === 'over' && dirty ? setResult(null) : onDone?.())}
      />
    </form>
  )
}
