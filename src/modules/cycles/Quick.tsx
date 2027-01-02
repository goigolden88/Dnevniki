import { useState } from 'react'
import type { TemplateMark, TemplateState } from './cycles.ts'
import { formatMoney, parsePrice, PRICE_NOTE, templateButtonText, templateLabel } from './labels.ts'
import { useCycles, type Cycles } from './useCycles.ts'
import { useCurrency } from '../../app/useCurrency.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { useEdits } from '../../ui/useEdits.ts'

/**
 * Быстрые кнопки (Р-49): одна кнопка отмечает сегодня одну или несколько
 * позиций вместе с ценой.
 *
 * Три места. Ряд кнопок стоит над циклами на «Сейчас» — ради него всё
 * и затевалось. Заводится кнопка с экрана позиции: конструктор с выбором
 * вида и полей — отдельный экран ради действия раз в полгода. Все кнопки
 * разом видны в «Настройках» (Р-56).
 */

/** Ответ — записалось ли. */
type Update = Cycles['updateTemplate']

/** Кнопки, у которых осталась хоть одна живая позиция. Остальным нечего отмечать. */
function usable(quick: TemplateState[]): TemplateState[] {
  return quick.filter((state) => state.marks.length > 0)
}

/** Отметка в форме заготовки: без цены поля нет. */
function markOf(itemId: string, price: number | null): TemplateMark {
  return price === null ? { itemId } : { itemId, price }
}

export function QuickRow({
  quick,
  onPress,
}: {
  quick: TemplateState[]
  onPress: (state: TemplateState) => Promise<void>
}) {
  const currency = useCurrency()
  const shown = usable(quick)
  if (shown.length === 0) return null

  return (
    <Fold id="today:quick" title="Быстрые кнопки" summary={shown.length}>
      <div className="quick">
        {shown.map((state) => (
          <button
            key={state.template.id}
            type="button"
            // Нажатая выглядит как отмеченная карточка — и так же снимается
            // повторным тапом: это отмена ошибочного нажатия.
            className={state.doneToday ? 'mark mark--done' : 'mark'}
            aria-pressed={state.doneToday}
            onClick={() => guardTap(() => void onPress(state))}
          >
            {state.doneToday && '✓ '}
            {templateButtonText(state, currency)}
          </button>
        ))}
      </div>
    </Fold>
  )
}

/**
 * Быстрая кнопка на экране позиции: завести, добавить позицию в уже
 * заведённую, поправить название, цены или состав.
 */
export function QuickSection({
  itemId,
  quick,
  price,
  onAdd,
  onUpdate,
  onRemove,
}: {
  itemId: string
  quick: TemplateState[]
  /** Последняя цена этой позиции — с ней она встаёт в чужую кнопку. */
  price: number | null
  onAdd: (itemId: string) => Promise<void>
  onUpdate: Update
  onRemove: (id: string) => Promise<void>
}) {
  const all = usable(quick)
  const has = (state: TemplateState) => state.marks.some((mark) => mark.item.id === itemId)
  const mine = all.filter(has)
  const others = all.filter((state) => !has(state))

  return (
    <section className="block">
      <h2>Быстрая кнопка</h2>

      {mine.length === 0 && (
        <p className="muted">
          Кнопка на «Сейчас» отмечает позицию в один тап вместе с ценой. В одну кнопку можно
          собрать несколько позиций — например, полную замену фильтра со всеми стадиями.
        </p>
      )}

      {mine.map((state) => (
        <TemplateCard key={state.template.id} state={state} onUpdate={onUpdate} onRemove={onRemove} />
      ))}

      <div className="row row--wrap">
        <button type="button" className="btn" onClick={() => void onAdd(itemId)}>
          {mine.length === 0 ? 'Сделать быстрой кнопкой' : 'Ещё одна кнопка'}
        </button>
        {others.map((state) => (
          <button
            key={state.template.id}
            type="button"
            className="btn"
            onClick={() =>
              void onUpdate(state.template.id, {
                marks: (now) => [...now.filter((mark) => mark.itemId !== itemId), markOf(itemId, price)],
              })
            }
          >
            Добавить в «{templateLabel(state)}»
          </button>
        ))}
      </div>
    </section>
  )
}

/**
 * Все кнопки разом — в «Настройках» (Р-56).
 *
 * Здесь видны и кнопки, у которых не осталось ни одной позиции: на
 * «Сейчас» и на экранах позиций их нет, и без этого места удалить их
 * было бы негде.
 */
export function QuickSettings() {
  const cycles = useCycles()
  if (cycles.status !== 'ready') return null

  return (
    <Fold id="settings:quick" title="Быстрые кнопки" summary={cycles.quick.length} folded>
      <p className="muted">
        Кнопка на «Сейчас» отмечает сразу все свои позиции, вместе с ценой. Новая заводится
        с экрана позиции — «Сделать быстрой кнопкой»; там же позиция добавляется в уже
        заведённую.
      </p>
      {cycles.error && <p className="error">Не сохранилось: {cycles.error}</p>}
      {cycles.quick.length === 0 && <p className="muted">Кнопок пока нет.</p>}
      {cycles.quick.map((state) => (
        <TemplateCard
          key={state.template.id}
          state={state}
          onUpdate={cycles.updateTemplate}
          onRemove={cycles.removeTemplate}
        />
      ))}
    </Fold>
  )
}

/**
 * Одна кнопка целиком: название, позиции с ценами, удаление.
 *
 * Название без правки идёт за записью (`useEdits`): его меняет и другое
 * устройство, и уход из нетронутого поля вернул бы старое (Р-127).
 */
function TemplateCard({
  state,
  onUpdate,
  onRemove,
}: {
  state: TemplateState
  onUpdate: Update
  onRemove: (id: string) => Promise<void>
}) {
  const id = state.template.id
  const written = state.template.label
  const { form, edit, saved } = useEdits({ label: written })
  useUnsaved(differs(written, form.label))

  // Составное название показывается подсказкой в пустом поле: видно, как
  // кнопка называется сейчас, и понятно, что его можно заменить своим.
  const composed = state.marks.map((mark) => mark.item.name).join(' + ')

  function commitLabel() {
    const label = form.label.trim()
    if (label === written.trim()) {
      saved()
      return
    }
    void onUpdate(id, { label }).then((done) => {
      if (done) saved()
    })
  }

  function setPrice(itemId: string, price: number | null) {
    void onUpdate(id, {
      marks: (now) => now.map((mark) => (mark.itemId === itemId ? markOf(itemId, price) : mark)),
    })
  }

  function remove() {
    const name = templateLabel(state) || 'без позиций'
    if (!window.confirm(`Удалить кнопку «${name}»? Отметки останутся.`)) return
    void onRemove(id)
  }

  return (
    <div className="form quick__card">
      <label className="field">
        <span>Название кнопки</span>
        <input
          value={form.label}
          placeholder={composed || 'без названия'}
          onChange={(event) => edit({ label: event.target.value })}
          onBlur={commitLabel}
        />
      </label>

      {state.marks.length === 0 ? (
        <p className="muted">Позиций в кнопке не осталось — все удалены. Её можно удалить.</p>
      ) : (
        <ul className="plain">
          {state.marks.map((mark) => (
            <li key={mark.item.id} className="row row--wrap">
              <span className="quick__item">{mark.item.name}</span>
              {/* Ключ с ценой: после сохранения поле берёт новое значение,
                  а не держит набранный текст. */}
              <MarkPrice
                key={`${mark.item.id}:${mark.price ?? ''}`}
                price={mark.price}
                onCommit={(price) => setPrice(mark.item.id, price)}
              />
              {state.marks.length > 1 && (
                <button
                  type="button"
                  className="link-btn"
                  aria-label={`Убрать «${mark.item.name}» из кнопки`}
                  onClick={() =>
                    void onUpdate(id, {
                      marks: (now) => now.filter((each) => each.itemId !== mark.item.id),
                    })
                  }
                >
                  убрать
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="form__actions">
        <button type="button" className="btn btn--danger" onClick={remove}>
          Удалить кнопку
        </button>
      </div>
    </div>
  )
}

/**
 * Цена позиции в кнопке. Опечатка не стирает цену — как у цены в истории:
 * набранное остаётся в поле с замечанием (Р-126).
 */
function MarkPrice({
  price,
  onCommit,
}: {
  price: number | null
  onCommit: (price: number | null) => void
}) {
  const currency = useCurrency()
  const written = price === null ? '' : String(price)
  const [text, setText] = useState(written)
  /** Уходили с поля с непонятым вводом: замечание видно, пока он не поправлен. */
  const [checked, setChecked] = useState(false)
  useUnsaved(differs(written, text))

  const parsed = parsePrice(text, currency)
  const bad = parsed === null && text.trim() !== ''

  function commit() {
    setChecked(bad)
    if (bad) return
    // Та же цена другой записью, «1 500» вместо «1500»: не правка, и поле
    // показывает записанное — иначе оно числилось бы несохранённым вечно.
    if (parsed === price) setText(written)
    else onCommit(parsed)
  }

  return (
    <>
      <input
        className="price-input"
        value={text}
        inputMode="decimal"
        placeholder="без цены"
        aria-label={price === null ? 'Цена не задана' : `Цена ${formatMoney(price, currency)}`}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
      />
      <FieldNote text={checked && bad && PRICE_NOTE} />
    </>
  )
}
