import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  daysBetween,
  days,
  formatDateLoose,
  isDateStr,
  plural,
  today,
  type DateStr,
} from '../../shared/core/dates.ts'
import type { CycleEvent } from '../../app/model.ts'
import { askToLeave, differs, leaveQuietly } from '../../shared/ui/leave.ts'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { changedFields } from '../../ui/edits.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { DATE_NOTE } from '../../ui/notes.ts'
import { guardTap } from '../../ui/tapGuard.ts'
import { TodayButton } from '../../ui/TodayButton.tsx'
import { useEdits } from '../../ui/useEdits.ts'
import type { CycleState, MarkAction } from './cycles.ts'
import { knownGroups, lastPrice, MIN_INTERVALS, spent } from './cycles.ts'
import { CategoryField, GroupField } from './CategoryField.tsx'
import { Pause } from './Pause.tsx'
import { QuickSection } from './Quick.tsx'
import {
  barPercent,
  detailText,
  divergence,
  formatMoney,
  INTERVAL_NOTE,
  intervalText,
  markNote,
  parseInterval,
  parsePrice,
  PRICE_NOTE,
  spentText,
  statusText,
} from './labels.ts'
import { useCycles, type ItemDraft, type MoveResult } from './useCycles.ts'

/** Позиция целиком: состояние, история, разброс, правка. */
export function ItemScreen() {
  const { id = '' } = useParams()
  const cycles = useCycles()

  if (cycles.status === 'loading') return <p className="muted">Открываю базу…</p>
  if (cycles.status === 'failed') return <p className="error">База не открылась: {cycles.error}</p>

  const state = cycles.stateOf(id)
  if (!state) {
    // Удалённая позиция, от которой остались отметки (Р-74): сюда ведёт тап
    // по такой отметке в ленте, и здесь же их можно убрать.
    const orphans = cycles.marksOf(id)
    return (
      <>
        <p className="stub">
          {orphans.length === 0
            ? 'Позиция не найдена. Возможно, удалена.'
            : `Позиция удалена, а отметки остались: ${orphans.length}. Они видны в ленте и в выгрузке.`}
        </p>
        {orphans.length > 0 && (
          <p>
            <button
              type="button"
              className="btn btn--danger btn--wide"
              onClick={() => {
                if (window.confirm('Удалить отметки удалённой позиции?')) void cycles.removeMarksOf(id)
              }}
            >
              Удалить отметки
            </button>
          </p>
        )}
        <Link className="btn btn--wide" to="/">
          К списку
        </Link>
      </>
    )
  }

  const marks = cycles.marksOf(id)
  const markedToday = state.daysSince === 0

  return (
    <>
      <p>
        <Link className="back" to="/">
          ← Сейчас
        </Link>
      </p>

      <header className="screen-head">
        <h1>{state.item.name}</h1>
        <p className="muted">
          {state.item.cat}
          {state.item.archived && ' · в архиве'}
        </p>
      </header>

      {cycles.error && <p className="error">Не сохранилось: {cycles.error}</p>}

      <section className={`block cycle cycle--${state.status}`}>
        <div className="bar" aria-hidden="true">
          <span className="bar__fill" style={{ width: `${barPercent(state)}%` }} />
        </div>
        <div className="cycle__foot">
          <div className="cycle__facts">
            <span className="cycle__status">{statusText(state)}</span>
            <span className="muted">
              {detailText(state)}
              {intervalText(state) && ` · ${intervalText(state)}`}
            </span>
          </div>
          <button
            type="button"
            className={markedToday ? 'mark mark--done' : 'mark'}
            onClick={() => guardTap(() => void cycles.mark(state.item))}
          >
            {markedToday ? 'Отмечено' : 'Отметить'}
          </button>
        </div>
        <Pause
          key={id}
          state={state}
          onPause={(until) => cycles.updateItem(id, { pausedUntil: until })}
          onReturn={() => cycles.patchItem(id, { pausedUntil: null })}
        />
      </section>

      {state.spread && (
        <section className="block">
          <h2>Разброс</h2>
          <dl className="facts">
            <dt>Минимум</dt>
            <dd>{days(state.spread.min)}</dd>
            <dt>Медиана</dt>
            <dd>{state.spread.median === null ? '—' : days(state.spread.median)}</dd>
            <dt>Максимум</dt>
            <dd>{days(state.spread.max)}</dd>
            <dt>Интервалов</dt>
            <dd>{state.spread.count}</dd>
          </dl>
          {state.spread.median !== null && state.spread.max > state.spread.median * 2 && (
            <p className="muted">
              Разрыв между максимумом и медианой больше чем вдвое — в истории есть пропуск
              или лишняя запись.
            </p>
          )}
          {state.spread.median === null && state.interval === null && (
            <p className="muted">
              Срок считается с {MIN_INTERVALS} интервалов, сейчас {state.spread.count}. Если знаешь
              интервал — задай его руками ниже, позиция заработает сразу.
            </p>
          )}
          <Divergence state={state} onUseHistory={() => cycles.patchItem(id, { intervalDays: null })} />
        </section>
      )}

      <History
        marks={marks}
        onRemove={cycles.removeMark}
        onSetPrice={cycles.setMarkPrice}
        onSetDate={cycles.setMarkDate}
      />

      <AddMark itemId={id} onAdd={cycles.addMark} />

      <QuickSection
        itemId={id}
        quick={cycles.quick}
        price={lastPrice(marks, id)}
        onAdd={cycles.addTemplate}
        onUpdate={cycles.updateTemplate}
        onRemove={cycles.removeTemplate}
      />

      <ItemForm
        key={id}
        draft={{
          name: state.item.name,
          cat: state.item.cat,
          intervalDays: state.item.intervalDays,
          group: state.item.group ?? '',
        }}
        groups={knownGroups(cycles.items)}
        categories={cycles.catNames}
        archived={state.item.archived === true}
        onSave={(changed) => cycles.updateItem(id, changed)}
        onArchive={(on) => cycles.patchItem(id, { archived: on })}
        onRemove={(withMarks) => cycles.removeItem(id, withMarks)}
        name={state.item.name}
        marks={marks.length}
      />
    </>
  )
}

/**
 * Расхождение «как надо» и «как есть».
 *
 * Ручной интервал остаётся действующим — медиана его не подменяет (Р-29).
 * Но само расхождение и есть главная запись дневника: положено раз в 90,
 * а по факту раз в 137. Поэтому оно показывается всегда, а переключиться
 * на историю можно в один тап.
 */
function Divergence({
  state,
  onUseHistory,
}: {
  state: CycleState
  onUseHistory: () => Promise<void>
}) {
  const gap = divergence(state)
  if (!gap) return null

  const rarer = gap.history > gap.manual
  return (
    <>
      <p className="muted">
        Задано руками: {days(gap.manual)}. По факту выходит {days(gap.history)} —{' '}
        {rarer ? 'реже' : 'чаще'} задуманного в {gap.times} раза.
      </p>
      <button type="button" className="link-btn" onClick={() => void onUseHistory()}>
        Считать по истории
      </button>
    </>
  )
}

/** Строка «Истории» говорит списку, набрано ли в ней незаписанное. */
type TellStarted = (id: string, dirty: boolean) => void

/** Правка в строке: ядру — ради «Назад», списку — ради тапа по дате, который её закроет. */
function useStarted(id: string, dirty: boolean, tell: TellStarted): void {
  useUnsaved(dirty)
  useEffect(() => {
    tell(id, dirty)
    return () => tell(id, false)
  }, [id, dirty, tell])
}

/**
 * История отметок, новые сверху. Рядом с каждой — промежуток до предыдущей:
 * ради этих чисел экран и открывают, в плоском списке дат они не видны.
 *
 * Здесь же правится цена. Отметка ставится одним тапом на экране «Сейчас»,
 * где формы нет вовсе, и другого места вписать 700 ₽ за стрижку у неё не
 * будет — а без цен нечего складывать (Р-36).
 *
 * И дата: тап по ней открывает поле на месте строки. Отметил вечером
 * за вчера — удалять и заводить заново значило бы потерять цену.
 */
function History({
  marks,
  onRemove,
  onSetPrice,
  onSetDate,
}: {
  marks: CycleEvent[]
  onRemove: (id: string) => Promise<void>
  onSetPrice: (id: string, price: number | null) => Promise<void>
  onSetDate: (id: string, date: DateStr) => Promise<MoveResult>
}) {
  /** Чья дата открыта на правку. */
  const [dating, setDating] = useState<string | null>(null)
  /** Отметки, у которых набрана и не записана дата или цена. */
  const started = useRef(new Set<string>())
  const onStarted = useCallback<TellStarted>((id, dirty) => {
    if (dirty) started.current.add(id)
    else started.current.delete(id)
  }, [])

  /**
   * Поле даты встаёт на место строки: закроются начатая дата другой отметки
   * и цена этой. Набрано в них — сперва вопрос; о набранном в других полях
   * экрана спрашивать незачем, они остаются.
   */
  function openDate(id: string) {
    const closing = started.current.has(id) || (dating !== null && started.current.has(dating))
    if (closing) askToLeave(() => setDating(id))
    else setDating(id)
  }

  if (marks.length === 0) {
    return (
      <section className="block">
        <h2>История</h2>
        <p className="muted">Отметок пока нет.</p>
      </section>
    )
  }

  const total = spentText(spent(marks))

  return (
    <section className="block">
      <h2>История</h2>
      <table className="stats">
        <tbody>
          {marks.map((mark, index) => {
            const older = marks[index + 1]
            // Старая неточная дата промежутка не даёт, но строку не роняет:
            // до неё надо добраться, чтобы поправить.
            const gap =
              older && isDateStr(older.date) && isDateStr(mark.date)
                ? daysBetween(older.date, mark.date)
                : null
            if (mark.id === dating) {
              return (
                <tr key={mark.id}>
                  <td colSpan={4}>
                    <DateForm
                      mark={mark}
                      onSet={onSetDate}
                      onDone={() => setDating(null)}
                      onStarted={onStarted}
                    />
                  </td>
                </tr>
              )
            }
            return (
              <tr key={mark.id}>
                <td>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => openDate(mark.id)}
                    aria-label={`Дата отметки ${formatDateLoose(mark.date)}`}
                  >
                    {formatDateLoose(mark.date)}
                  </button>
                </td>
                <td className="num num--wrap muted">{gap === null ? '' : `+${days(gap)}`}</td>
                <td className="num">
                  <PriceCell mark={mark} onSet={onSetPrice} onStarted={onStarted} />
                </td>
                <td className="num">
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      if (!window.confirm(`Удалить отметку ${formatDateLoose(mark.date)}?`)) return
                      void onRemove(mark.id)
                    }}
                    aria-label={`Удалить отметку ${formatDateLoose(mark.date)}`}
                  >
                    ×
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {total && <p className="muted">Потрачено: {total}</p>}
    </section>
  )
}

/**
 * Цена одной отметки: показывается текстом, правится на месте.
 *
 * Пустое поле убирает цену — другого способа стереть ошибочно введённую
 * сумму нет. Нечитаемый ввод не стирает ничего и остаётся в поле
 * с замечанием (Р-126): закрытое поле выглядело бы записанным.
 */
function PriceCell({
  mark,
  onSet,
  onStarted,
}: {
  mark: CycleEvent
  onSet: (id: string, price: number | null) => Promise<void>
  onStarted: TellStarted
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  /** Уходили с поля с непонятым вводом: замечание видно, пока он не поправлен. */
  const [checked, setChecked] = useState(false)

  const written = mark.price === undefined ? '' : String(mark.price)
  useStarted(mark.id, editing && differs(written, text), onStarted)

  const parsed = parsePrice(text)
  const bad = parsed === null && text.trim() !== ''

  if (!editing) {
    return (
      <button
        type="button"
        className={mark.price === undefined ? 'link-btn muted' : 'link-btn'}
        onClick={() => {
          setText(written)
          setChecked(false)
          setEditing(true)
        }}
        aria-label={`Цена отметки ${formatDateLoose(mark.date)}`}
      >
        {mark.price === undefined ? 'цена' : formatMoney(mark.price)}
      </button>
    )
  }

  function commit() {
    // Непустая строка, из которой не вышло числа, — это опечатка,
    // и стирать по ней существующую цену нельзя.
    setChecked(bad)
    if (bad) return
    setEditing(false)
    if (parsed === (mark.price ?? null)) return
    void onSet(mark.id, parsed)
  }

  return (
    <>
      <input
        className="price-input"
        value={text}
        autoFocus
        inputMode="decimal"
        placeholder="₽"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setEditing(false)
        }}
      />
      <FieldNote text={checked && bad && PRICE_NOTE} />
    </>
  )
}

/**
 * Правка даты отметки на месте строки истории.
 *
 * Не по уходу из поля, как цена: рядом стоит «сегодня», и тап по нему
 * уводил бы фокус из поля раньше, чем чип успеет нажаться. Поэтому —
 * кнопка «Сохранить». Занятая дата не записывается: поле остаётся
 * открытым, и под ним сказано почему.
 *
 * Неточная дата из старых дневников в поле даты не встаёт — оно пустое,
 * а прежняя дата написана рядом, чтобы было видно, что правится.
 */
function DateForm({
  mark,
  onSet,
  onDone,
  onStarted,
}: {
  mark: CycleEvent
  onSet: (id: string, date: DateStr) => Promise<MoveResult>
  onDone: () => void
  onStarted: TellStarted
}) {
  /** Неточная дата в поле не встаёт: с пустым оно и открылось. */
  const written = isDateStr(mark.date) ? mark.date : ''
  const [date, setDate] = useState(written)
  const [taken, setTaken] = useState<string | null>(null)
  useStarted(mark.id, differs(written, date), onStarted)

  /** Другая дата — прежнее «занято» к ней уже не относится. */
  function pick(day: string) {
    setDate(day)
    setTaken(null)
  }

  function submit(formEvent: FormEvent) {
    formEvent.preventDefault()
    if (!isDateStr(date) || date === mark.date) {
      onDone()
      return
    }
    void onSet(mark.id, date).then((result) => {
      if (result === 'taken') setTaken(date)
      else onDone()
    })
  }

  return (
    <form onSubmit={submit}>
      {!isDateStr(mark.date) && <p className="muted">Было: {mark.date}</p>}
      <div className="row row--wrap">
        <input
          type="date"
          value={date}
          autoFocus
          aria-label={`Новая дата отметки ${formatDateLoose(mark.date)}`}
          onChange={(e) => pick(e.target.value)}
        />
        <TodayButton value={date} onPick={pick} />
        <button type="submit" className="btn btn--primary">
          Сохранить
        </button>
        <button type="button" className="btn" onClick={onDone}>
          Отмена
        </button>
      </div>
      {taken && (
        <p className="error">
          На {formatDateLoose(taken)} у позиции уже есть отметка — дата не изменилась. Две
          отметки в один день не ставятся.
        </p>
      )}
    </form>
  )
}

/**
 * Ввод задним числом: дату выбирают, а не вспоминают формат.
 *
 * Поле цены чистится, только когда цена записана. День занят, ввод не
 * понят или запись сорвалась — введённое на месте, под полями сказано
 * почему.
 */
function AddMark({
  itemId,
  onAdd,
}: {
  itemId: string
  onAdd: (itemId: string, date: string, price: number | null) => Promise<MarkAction>
}) {
  const [date, setDate] = useState(today())
  const [price, setPrice] = useState('')
  /**
   * Дата последней записанной отсюда отметки, до первой — та, с которой
   * открылись. Записал за вчера — вчера в поле и осталось, и это не набранное.
   */
  const [written, setWritten] = useState(date)
  useUnsaved(differs('', price) || differs(written, date))
  /** Нажимали «Добавить» с непонятым вводом: замечания видны, пока он не поправлен. */
  const [checked, setChecked] = useState(false)
  /** Чем кончилось прошлое «Добавить». К другой дате или цене уже не относится. */
  const [note, setNote] = useState('')
  const [done, setDone] = useState('')
  const { busy, once } = useOnce()

  const parsed = parsePrice(price)
  const badDate = !isDateStr(date)
  const badPrice = parsed === null && price.trim() !== ''

  function forget() {
    setNote('')
    setDone('')
  }

  function pickDate(day: string) {
    setDate(day)
    forget()
  }

  function add() {
    forget()
    setChecked(badDate || badPrice)
    if (badDate || badPrice) return

    void once(async () => {
      try {
        const action = await onAdd(itemId, date, parsed)
        const said = markNote(action, date, parsed)
        if (action.kind === 'price') setDone(said)
        else setNote(said)
        // Набрали другое, пока шла запись, — оно остаётся.
        if (action.kind === 'new' || action.kind === 'price') {
          setWritten(date)
          setPrice((now) => (now === price ? '' : now))
        }
      } catch (error) {
        setNote(notSaved(error))
      }
    })
  }

  return (
    <section className="block">
      <h2>Отметка задним числом</h2>
      <div className="row row--wrap">
        {/* type="date" отдаёт ровно YYYY-MM-DD — тот же формат, что в модели. */}
        <input type="date" value={date} onChange={(e) => pickDate(e.target.value)} />
        <TodayButton value={date} onPick={pickDate} />
        {/* Цена необязательна: у стрижки она есть, у мытья окон её нет. */}
        <input
          className="price-input"
          value={price}
          inputMode="decimal"
          placeholder="цена, ₽"
          onChange={(e) => {
            setPrice(e.target.value)
            forget()
          }}
        />
        <button type="button" className="btn" onClick={add} disabled={busy}>
          Добавить
        </button>
      </div>
      <FieldNote text={checked && badDate && DATE_NOTE} />
      <FieldNote text={checked && badPrice && PRICE_NOTE} />
      <FieldNote text={note} />
      {done && (
        <p className="muted" role="status">
          {done}
        </p>
      )}
    </section>
  )
}

/** Поля позиции, которые правит форма. Заметку она не знает и не трогает. */
type ItemFields = Required<Omit<ItemDraft, 'note'>>

/**
 * Правка позиции. Помнит только поменянные поля (`useEdits`): остальные
 * показывают запись, какая она сейчас, — «Считать по истории» и синхронизация
 * меняют её под формой.
 */
function ItemForm({
  draft,
  archived,
  name,
  marks,
  groups,
  categories,
  onSave,
  onArchive,
  onRemove,
}: {
  draft: ItemFields
  archived: boolean
  name: string
  /** Сколько у позиции живых отметок: от этого зависит, о чём спросить при удалении. */
  marks: number
  groups: string[]
  categories: string[]
  onSave: (changed: Partial<ItemFields>) => Promise<void>
  onArchive: (on: boolean) => Promise<void>
  onRemove: (withMarks: boolean) => Promise<void>
}) {
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const record = { ...draft, intervalDays: draft.intervalDays === null ? '' : String(draft.intervalDays) }
  const { form, touched, edit, saved } = useEdits(record)
  useUnsaved(differs(record, form))
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')
  const [checked, setChecked] = useState(false)

  // Нетронутый интервал не проверяется: дробный из старой записи не должен
  // запирать правку названия.
  const interval = parseInterval(form.intervalDays)
  const badInterval = interval === 'bad' && touched.includes('intervalDays')

  /** Одна запись за раз, сбой оставляет набранное и строку под формой (Я-49 ядра). */
  function submit(formEvent: FormEvent) {
    formEvent.preventDefault()
    setChecked(badInterval)
    if (badInterval) return

    const trimmed = form.name.trim()
    if (!trimmed) return

    // Непонятый здесь — только нетронутый, и в запись он не попадёт.
    const intervalDays = interval === 'bad' ? draft.intervalDays : interval

    // Стёртая группа записывается пустой строкой, а не пропускается:
    // иначе куст нельзя было бы расформировать, только переименовать.
    const after = { name: trimmed, cat: form.cat.trim(), group: form.group.trim(), intervalDays }
    const changed = changedFields(draft, after, touched)
    void once(async () => {
      setFailure('')
      try {
        await onSave(changed)
        saved()
      } catch (error) {
        setFailure(notSaved(error))
      }
    })
  }

  function remove(withMarks: boolean) {
    // Позицию удалили вместе с набранным: спрашивать о нём незачем.
    void onRemove(withMarks).then(() => leaveQuietly(() => navigate('/')))
  }

  function ask() {
    // Без отметок спрашивать не о чем, кроме самого удаления.
    if (marks === 0) {
      if (window.confirm(`Удалить позицию «${name}»?`)) remove(false)
      return
    }
    setAsking(true)
  }

  return (
    <section className="block">
      <h2>Позиция</h2>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Название</span>
          <input value={form.name} onChange={(e) => edit({ name: e.target.value })} />
        </label>

        <CategoryField
          value={form.cat}
          options={categories}
          onChange={(cat) => edit({ cat })}
        />

        <GroupField
          value={form.group}
          options={groups}
          onChange={(group) => edit({ group })}
        />

        <label className="field">
          <span>Интервал, дней</span>
          <input
            value={form.intervalDays}
            onChange={(e) => edit({ intervalDays: e.target.value })}
            inputMode="numeric"
            placeholder="по истории"
          />
          <FieldNote text={checked && badInterval && INTERVAL_NOTE} />
        </label>

        <div className="form__actions">
          <button type="submit" className="btn btn--primary" disabled={busy}>
            Сохранить
          </button>
        </div>
        {failure && (
          <p className="error" role="alert">
            {failure}
          </p>
        )}
      </form>

      <div className="row row--end">
        <button type="button" className="btn" onClick={() => void onArchive(!archived)}>
          {archived ? 'Вернуть из архива' : 'В архив'}
        </button>
        <button type="button" className="btn btn--danger" onClick={ask}>
          Удалить
        </button>
      </div>

      {/* Отметки — по выбору (Р-74): пробную позицию убирают целиком,
          а у настоящей прошлое в ленте стоит сохранить. */}
      {asking && (
        <div className="form block">
          <p>
            Удалить «{name}». У неё {marks} {plural(marks, ['отметка', 'отметки', 'отметок'])}.
          </p>
          <div className="row row--wrap">
            <button type="button" className="btn btn--danger" onClick={() => remove(true)}>
              Удалить и отметки
            </button>
            <button type="button" className="btn" onClick={() => remove(false)}>
              Отметки оставить
            </button>
            <button type="button" className="btn" onClick={() => setAsking(false)}>
              Отмена
            </button>
          </div>
          <p className="muted">Оставленные видны в ленте и в выгрузке с пометкой «позиция удалена».</p>
        </div>
      )}
    </section>
  )
}
