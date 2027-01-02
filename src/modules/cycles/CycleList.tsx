import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  blockCount,
  groupByCategory,
  isMarkedToday,
  knownGroups,
  lastPrice,
  spendTree,
  todayBlocks,
  totalSpent,
  type CycleState,
  type CycleUnit,
} from './cycles.ts'
import { plural } from '../../shared/core/dates.ts'
import type { CycleEvent, CycleItem } from '../../app/model.ts'
import { useCurrency } from '../../app/useCurrency.ts'
import { CategoryField, GroupField } from './CategoryField.tsx'
import {
  barPercent,
  detailText,
  INTERVAL_NOTE,
  intervalText,
  MARKS_FOR_INTERVAL,
  parseInterval,
  soonLine,
  spentText,
  statusText,
} from './labels.ts'
import { ReturnNow } from './Pause.tsx'
import { QuickRow } from './Quick.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import type { Cycles, ItemDraft } from './useCycles.ts'
import type { MarkedHere } from './useMarkedHere.ts'

/**
 * Циклы на «Сейчас». Записи — от экрана: они общие с «Заголовком» (Р-122), сбой записи показывает он.
 * `marked` — тоже от него: отмечают и в карточках лупы (Р-134).
 */
export function CycleList({ cycles, marked: { held, hold } }: { cycles: Cycles; marked: MarkedHere }) {
  /** Только что заведённая позиция: её показывают и тут же забывают. */
  const [added, setAdded] = useState<string | null>(null)
  const forgetAdded = useCallback(() => setAdded(null), [])

  if (cycles.status === 'loading') return <p className="muted">Открываю базу…</p>
  if (cycles.status === 'failed') return <p className="error">База не открылась: {cycles.error}</p>

  const archived = cycles.items.filter((item) => item.archived)

  // Срочное вынесено наверх и не разложено по категориям: просроченный
  // таймер на даче не должен теряться внизу экрана из-за того, что дача
  // идёт последней. Всё остальное категориями и свёрнуто (Р-114).
  const blocks = todayBlocks(cycles.states, cycles.day, held)
  const waiting = cycles.states.filter((state) => state.status === 'unset').length

  const cards: Cards = {
    now: new Map(cycles.states.map((state) => [state.item.id, state])),
    onMark: (state) => {
      hold(state)
      return cycles.mark(state.item)
    },
    onReturn: (state) => cycles.patchItem(state.item.id, { pausedUntil: null }),
    added,
    onShown: forgetAdded,
  }

  /** Заведённая позиция — внутри: блок и её категория раскрываются. */
  const hasAdded = (states: readonly CycleState[]) => states.some((state) => state.item.id === added)

  async function addItem(draft: ItemDraft) {
    const item = await cycles.addItem(draft)
    if (item) setAdded(item.id)
    return item
  }

  return (
    <>
      <QuickRow quick={cycles.quick} onPress={cycles.pressTemplate} />

      {cycles.states.length === 0 && (
        <p className="stub">
          Позиций пока нет. Заведи первую — стрижку, замену фильтра, что угодно повторяющееся.
        </p>
      )}

      {blocks.attention.length > 0 && (
        <Fold
          id="today:attention"
          title="Требует внимания"
          summary={blockCount(blocks.attention, cards.now)}
          folded
        >
          <CardList states={blocks.attention} cards={cards} />
        </Fold>
      )}

      <Soon states={blocks.soon} events={cycles.events} />

      {blocks.ok.length > 0 && (
        <Fold
          id="today:ok"
          title="В норме"
          summary={blockCount(blocks.ok, cards.now)}
          folded={!blocks.few}
          reveal={hasAdded(blocks.ok)}
        >
          <Categories states={blocks.ok} order={cycles.catNames} idPrefix="today:cat:" cards={cards} />
        </Fold>
      )}

      {blocks.undated.length > 0 && (
        <Fold
          id="today:undated"
          title="Без срока"
          summary={blockCount(blocks.undated, cards.now)}
          folded={!blocks.few}
          reveal={hasAdded(blocks.undated)}
        >
          {/* Одной строкой (Р-73): абзац, одинаковый каждый день, после первого
              прочтения становится шумом. Подробно — в справке и на экране позиции. */}
          {waiting > 0 && (
            <p className="muted">
              Срок не посчитан у {waiting} {plural(waiting, ['позиции', 'позиций', 'позиций'])}: нужно{' '}
              {MARKS_FOR_INTERVAL} {plural(MARKS_FOR_INTERVAL, ['отметка', 'отметки', 'отметок'])} или
              интервал руками.
            </p>
          )}
          {/* Ключи свои: одна категория бывает в обоих блоках. */}
          <Categories
            states={blocks.undated}
            order={cycles.catNames}
            idPrefix="today:undated:cat:"
            cards={cards}
          />
        </Fold>
      )}

      {/* Отложенное (Р-118) свёрнуто и когда позиций мало: его просили не показывать. */}
      {blocks.paused.length > 0 && (
        <Fold id="today:paused" title="Отложено" summary={blockCount(blocks.paused, cards.now)} folded>
          <CardList states={blocks.paused} cards={cards} />
        </Fold>
      )}

      {/* Под блоками, а не посреди экрана (Р-122): они свёрнуты, и листать
          до кнопки недалеко. */}
      <div className="add-item">
        <AddItem onAdd={addItem} groups={knownGroups(cycles.items)} categories={cycles.catNames} />
      </div>

      <Spending items={cycles.items} events={cycles.events} order={cycles.catNames} />

      {archived.length > 0 && <Archived items={archived} />}
    </>
  )
}

/** Общее для всех карточек экрана, в каком бы блоке они ни стояли. */
export type Cards = {
  /** Нынешние состояния: у отмеченной здесь место прежнее, а показать надо то, что есть. */
  now: ReadonlyMap<string, CycleState>
  onMark: (state: CycleState) => Promise<void>
  /** «Вернуть сейчас» у отложенной. */
  onReturn: (state: CycleState) => Promise<void>
  /** Только что заведённая позиция: её карточка сама встаёт перед глазами. */
  added: string | null
  onShown: () => void
}

/** Что скоро — одной строкой, без блока: повод купить заранее, а не дело на сегодня. */
function Soon({ states, events }: { states: CycleState[]; events: CycleEvent[] }) {
  const currency = useCurrency()
  if (states.length === 0) return null

  return (
    <p className="soon muted">
      Скоро:{' '}
      {soonLine(states, (itemId) => lastPrice(events, itemId), currency).map((each) => (
        <Fragment key={each.id}>
          <Link to={`/cycle/${each.id}`}>{each.name}</Link>
          {each.tail}
        </Fragment>
      ))}
    </p>
  )
}

/** Категории внутри «В норме» и «Без срока». */
function Categories({
  states,
  order,
  idPrefix,
  cards,
}: {
  states: CycleState[]
  order: string[]
  idPrefix: string
  cards: Cards
}) {
  return groupByCategory(states, order).map((group) => {
    const inside = group.units.flatMap((unit) => unit.states)
    return (
      <Fold
        key={group.cat}
        id={`${idPrefix}${group.cat}`}
        title={group.cat}
        summary={blockCount(inside, cards.now)}
        reveal={inside.some((state) => state.item.id === cards.added)}
        sub
      >
        {group.units.map((unit) => (
          <Unit key={unit.group ?? unit.states[0]?.item.id} unit={unit} cards={cards} />
        ))}
      </Fold>
    )
  })
}

export function CardList({ states, cards }: { states: CycleState[]; cards: Cards }) {
  return (
    <ul className="cycles">
      {states.map((state) => (
        <CycleCard
          key={state.item.id}
          state={cards.now.get(state.item.id) ?? state}
          onMark={cards.onMark}
          onReturn={cards.onReturn}
          fresh={state.item.id === cards.added}
          onShown={cards.onShown}
        />
      ))}
    </ul>
  )
}

/**
 * Куст внутри категории. Одиночная позиция рисуется как раньше, без
 * лишней обёртки: заголовок над одной карточкой — шум, а не структура.
 */
function Unit({ unit, cards }: { unit: CycleUnit; cards: Cards }) {
  if (unit.group === null) return <CardList states={unit.states} cards={cards} />

  return (
    <div className="unit">
      <h4 className="unit__name">{unit.group}</h4>
      <CardList states={unit.states} cards={cards} />
    </div>
  )
}

function CycleCard({
  state,
  onMark,
  onReturn,
  fresh,
  onShown,
}: {
  state: CycleState
  onMark: (state: CycleState) => Promise<void>
  onReturn: (state: CycleState) => Promise<void>
  fresh: boolean
  onShown: () => void
}) {
  // Отмечено сегодня — единственный случай, когда кнопка снимает отметку.
  // Это и есть отмена ошибочного тапа: другой отмены на экране нет, поэтому
  // отмеченная карточка и стоит на месте (Р-114). Второй тап вдогонку гасит
  // `guardTap`: иначе он снял бы только что поставленную отметку.
  const markedToday = isMarkedToday(state)
  const interval = intervalText(state)
  const card = useRef<HTMLLIElement>(null)

  // Карточка появляется, когда раскрылись и блок, и категория: только тут
  // о заведённой позиции можно забыть, иначе свернуть блок было бы нельзя.
  useEffect(() => {
    if (!fresh) return
    card.current?.scrollIntoView({ block: 'center' })
    onShown()
  }, [fresh, onShown])

  return (
    <li ref={card} className={`cycle cycle--${state.status}`}>
      <div className="cycle__head">
        <Link className="cycle__name" to={`/cycle/${state.item.id}`}>
          {state.item.name}
        </Link>
        {/* Архивную показывает только лупа (Р-134). */}
        {state.item.archived ? (
          <span className="cycle__cat cycle__cat--archived muted">{state.item.cat} · в архиве</span>
        ) : (
          <span className="cycle__cat muted">{state.item.cat}</span>
        )}
      </div>

      <div className="bar" aria-hidden="true">
        <span className="bar__fill" style={{ width: `${barPercent(state)}%` }} />
      </div>

      <div className="cycle__foot">
        <div className="cycle__facts">
          <span className="cycle__status">{statusText(state)}</span>
          <span className="muted">
            {detailText(state)}
            {interval && ` · ${interval}`}
          </span>
        </div>

        <button
          type="button"
          className={markedToday ? 'mark mark--done' : 'mark'}
          onClick={() => guardTap(() => void onMark(state))}
        >
          {markedToday ? 'Отмечено' : 'Отметить'}
        </button>
      </div>

      {state.status === 'paused' && (
        <div className="pause__links">
          <ReturnNow onReturn={() => onReturn(state)} />
        </div>
      )}
    </li>
  )
}

/**
 * Траты: категория → куст → позиция (Р-36).
 *
 * Свёрнут по умолчанию — это не то, ради чего экран открывают каждый день.
 * Суммы никогда не показываются в одиночку: рядом всегда число отметок,
 * из которых сумма сложена, и общее их число. Без этого «6 118 ₽»
 * читается как «столько потрачено», хотя цена стоит у четырёх отметок
 * из тридцати трёх.
 */
function Spending({
  items,
  events,
  order,
}: {
  items: CycleItem[]
  events: CycleEvent[]
  /** Порядок категорий (Р-59). */
  order: string[]
}) {
  const currency = useCurrency()
  const tree = useMemo(() => spendTree(items, events, order), [items, events, order])

  // Ни одной цены — блок молчит целиком. Пустая таблица с нулями
  // не сообщает ничего, кроме того, что поле цены ещё не заполняли.
  if (tree.length === 0) return null

  const total = totalSpent(tree)

  // Отдельным блоком с заголовком, как остальные, а не строкой-ссылкой
  // среди карточек (Р-55). Итог стоит в заголовке и у свёрнутого.
  return (
    <Fold id="today:spending" title="Траты" summary={spentText(total, currency)} folded>
      <div className="panel">
        <table className="stats spending">
          <tbody>
            {tree.map((cat) => (
              <Fragment key={cat.cat}>
                <tr className="spending__cat">
                  <td>{cat.cat}</td>
                  <td className="num">{spentText(cat.spent, currency)}</td>
                </tr>
                {cat.units.map((unit) => (
                  <Fragment key={unit.group ?? unit.items[0]?.item.id}>
                    {unit.group !== null && (
                      <tr className="spending__group">
                        <td>{unit.group}</td>
                        <td className="num muted">{spentText(unit.spent, currency)}</td>
                      </tr>
                    )}
                    {unit.items.map((each) => (
                      <tr key={each.item.id} className="spending__item">
                        <td>
                          <Link to={`/cycle/${each.item.id}`}>{each.item.name}</Link>
                        </td>
                        <td className="num muted">{spentText(each.spent, currency)}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Fold>
  )
}

/** Архивные позиции. Не считаются и не мешают, но должны быть достижимы. */
function Archived({ items }: { items: CycleItem[] }) {
  const [open, setOpen] = useState(false)

  return (
    <section className="block">
      <button type="button" className="link-btn" onClick={() => setOpen(!open)}>
        {open ? 'Скрыть архив' : `Архив (${items.length})`}
      </button>
      {open && (
        <ul className="plain">
          {items.map((item) => (
            <li key={item.id}>
              <Link to={`/cycle/${item.id}`}>{item.name}</Link>
              <span className="muted"> · {item.cat}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function AddItem({
  onAdd,
  groups,
  categories,
}: {
  onAdd: (draft: ItemDraft) => Promise<CycleItem | null>
  groups: string[]
  /** Категории по порядку (Р-59). Первая — по умолчанию. */
  categories: string[]
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [cat, setCat] = useState<string>(categories[0] ?? '')
  const [group, setGroup] = useState('')
  const [interval, setInterval] = useState('')
  const [checked, setChecked] = useState(false)
  /**
   * Категория и группа, с которыми форму открыли. После «Добавить» она помнит
   * прошлые: подставленное ею самой — не набранное.
   */
  const [start, setStart] = useState({ cat, group })
  useUnsaved(open && differs({ ...start, name: '', interval: '' }, { cat, group, name, interval }))
  const intervalDays = parseInterval(interval)

  if (!open) {
    return (
      <button
        type="button"
        className="btn btn--wide"
        onClick={() => {
          setStart({ cat, group })
          setOpen(true)
        }}
      >
        Добавить позицию
      </button>
    )
  }

  function submit(formEvent: FormEvent) {
    formEvent.preventDefault()
    // Пустой интервал — не ошибка: тогда он посчитается по истории отметок.
    setChecked(intervalDays === 'bad')
    if (intervalDays === 'bad') return

    const trimmed = name.trim()
    if (!trimmed) return

    const inGroup = group.trim()
    void onAdd({ name: trimmed, cat: cat.trim(), intervalDays, ...(inGroup ? { group: inGroup } : {}) })
    setName('')
    setInterval('')
    setOpen(false)
  }

  return (
    <form className="form" onSubmit={submit}>
      <label className="field">
        <span>Название</span>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>

      <CategoryField value={cat} options={categories} onChange={setCat} />

      <GroupField value={group} options={groups} onChange={setGroup} />

      <label className="field">
        <span>Интервал, дней</span>
        <input
          value={interval}
          onChange={(e) => setInterval(e.target.value)}
          inputMode="numeric"
          placeholder="по истории"
        />
        <FieldNote text={checked && intervalDays === 'bad' && INTERVAL_NOTE} />
      </label>

      <div className="form__actions">
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Отмена
        </button>
        <button type="submit" className="btn btn--primary">
          Добавить
        </button>
      </div>
    </form>
  )
}
