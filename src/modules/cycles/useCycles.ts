/**
 * Данные модуля циклов: чтение из `db`, отметки, управление позициями.
 *
 * Экран сюда за состоянием не лезет напрямую — он получает готовый список
 * `CycleState`. Расчёт живёт в `cycles.ts`, хранилище за `db`,
 * здесь только связывание и оптимистичные правки.
 *
 * Хук грузит все позиции и все отметки целиком, и каждый экран делает это
 * заново. На десятках позиций и сотнях отметок это доли миллисекунды,
 * а общего хранилища на приложение не заводится: оно понадобится не раньше,
 * чем появится второй модуль, читающий те же данные.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  categoryIdFor,
  renameGroupPlan,
  cyclePreset,
  cycleState,
  cycleStates,
  cycleTemplates,
  dateTaken,
  findCategory,
  initialCategories,
  lastPrice,
  markAction,
  movePlan,
  nextCategoryOrder,
  nextOrder,
  marksOfItem,
  removePlan,
  renamePlan,
  sortCategories,
  templateMarks,
  templateState,
  type CycleState,
  type MarkAction,
  type TemplateMark,
  type TemplateState,
} from './cycles.ts'
import { CATEGORIES } from './labels.ts'
import { db } from '../../app/core.ts'
import { editFresh, showAndWrite } from '../../app/fresh.ts'
import { currency } from '../../app/useCurrency.ts'
import { isDateStr, nowIso, today, type DateStr } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { ulid } from '../../shared/core/id.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { GONE_NOTE } from '../../ui/notes.ts'
import type { CycleCategory, CycleEvent, CycleItem, Template } from '../../app/model.ts'

export type Status = 'loading' | 'ready' | 'failed'

/** Что можно править у позиции. Остальные поля меняются только кодом. */
export type ItemDraft = {
  name: string
  cat: string
  group?: string
  intervalDays: number | null
  note?: string
}

/** Правка позиции: только то, что меняется. */
export type ItemPatch = Partial<ItemDraft & { archived: boolean; pausedUntil: DateStr | null }>

/** Чем кончился перенос отметки. 'kept' — переносить было нечего или запись не прошла. */
export type MoveResult = 'moved' | 'taken' | 'kept' | 'gone'

/** Правка быстрой кнопки. `marks` получает её отметки, какие они в базе сейчас. */
export type TemplatePatch = { label?: string; marks?: (now: TemplateMark[]) => TemplateMark[] }

export type Cycles = {
  status: Status
  /** Живые неархивные позиции по срочности — для экрана «Сейчас». */
  states: CycleState[]
  /** Все живые позиции, включая архивные. */
  items: CycleItem[]
  /** Все живые отметки. Нужны сложению трат, которое считает по всем позициям. */
  events: CycleEvent[]
  /** Сегодняшняя дата, на которую посчитан экран. */
  day: DateStr
  /** Последняя ошибка. Пусто, когда всё в порядке. */
  error: string
  /** Состояние одной позиции, в том числе архивной. */
  stateOf: (itemId: string) => CycleState | null
  /** Отметки позиции, новые сверху. */
  marksOf: (itemId: string) => CycleEvent[]
  /** Отметить сегодня, а если уже отмечена — снять отметку. */
  mark: (item: CycleItem) => Promise<void>
  /**
   * Отметка задним числом. Второй в тот же день не заводит: цена уходит
   * в стоящую отметку, если у той её нет. Ответ — что сделано (`markAction`).
   * Из формы: сбой записи — исключением.
   */
  addMark: (itemId: string, date: DateStr, price?: number | null) => Promise<MarkAction>
  removeMark: (id: string) => Promise<void>
  /** Цена отметки. `null` убирает её совсем. */
  setMarkPrice: (id: string, price: number | null) => Promise<void>
  /** Дата отметки. 'taken' — на неё у позиции уже есть другая отметка, 'gone' — эту удалили. */
  setMarkDate: (id: string, date: DateStr) => Promise<MoveResult>
  addItem: (draft: ItemDraft) => Promise<CycleItem | null>
  /**
   * Из формы, только изменённое: сбой записи — исключением, форма показывает его под
   * собой. Ответ `gone` — позицию удалили, не записано ничего; `revive` — вернуть её
   * с правкой, только по ответу человека (Р-128).
   */
  updateItem: (id: string, patch: ItemPatch, revive?: boolean) => Promise<Edited<CycleItem>>
  /** «Отложить»: сбой — исключением, «позиции нет» — строкой сверху: ряда кнопок уже нет. */
  pauseItem: (id: string, until: DateStr) => Promise<void>
  /** `updateItem` с кнопки, а не из формы: сбой и «записи нет» — строкой сверху экрана. */
  patchItem: (id: string, patch: ItemPatch) => Promise<void>
  /** `withMarks` — и все её отметки надгробиями (Р-74). */
  removeItem: (id: string, withMarks?: boolean) => Promise<void>
  /** Все живые отметки позиции, в том числе уже удалённой (Р-74). */
  removeMarksOf: (itemId: string) => Promise<void>
  /** Быстрые кнопки по порядку, с состоянием на сегодня (Р-49). */
  quick: TemplateState[]
  /** Тап по кнопке: отметить все её позиции, а если уже отмечены — снять. */
  pressTemplate: (state: TemplateState) => Promise<void>
  /** Новая кнопка с одной позицией и её последней ценой. */
  addTemplate: (itemId: string) => Promise<void>
  /** false — не записалось: поле оставляет набранное у себя. */
  updateTemplate: (id: string, patch: TemplatePatch) => Promise<boolean>
  removeTemplate: (id: string) => Promise<void>
  /** Живые категории по порядку (Р-59). */
  categories: CycleCategory[]
  /** Их названия по порядку: группы на «Сейчас», траты, подсказки в форме. */
  catNames: string[]
  addCategory: (name: string) => Promise<void>
  /** 'merged' — название было занято, категории слиты. null — менять нечего. */
  renameCategory: (id: string, name: string) => Promise<'renamed' | 'merged' | null>
  moveCategory: (id: string, delta: -1 | 1) => Promise<void>
  /** С позициями — только с переносом в `moveTo`. false — не удалилась. */
  removeCategory: (id: string, moveTo: string | null) => Promise<boolean>
  /** Группа целиком, по всем её позициям в категории. */
  renameGroup: (cat: string, from: string, to: string) => Promise<void>
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Заменить записи с теми же id, новые — дописать. */
function upsert<T extends { id: string }>(list: readonly T[], changed: readonly T[]): T[] {
  const byId = new Map(changed.map((each) => [each.id, each]))
  const fresh = changed.filter((each) => !list.some((old) => old.id === each.id))
  return [...list.map((each) => byId.get(each.id) ?? each), ...fresh]
}

/**
 * Первый запуск на схеме 2 (Р-59): хранилище категорий пусто — наполнить
 * стартовым набором и всем, что найдено у позиций.
 *
 * Слиянием, а не записью: штамп у набора неподвижный, и если категорию
 * уже переименовали на соседнем устройстве, при встрече победит
 * переименование.
 */
async function seedCategories(items: readonly CycleItem[]): Promise<CycleCategory[]> {
  await db.merge('categories', initialCategories(items, CATEGORIES), 'imported')
  return db.getAll('categories', { includeDeleted: true })
}

/**
 * Всё, что читает экран циклов. Пустые категории при этом заводятся, а чтение
 * идёт и в ответ на запись соседнего окна (Я-66 «FamilyCore»), и на сам этот
 * набор: по кругу не идёт, потому что повторный набор ничего не пишет, — сторож
 * `modules/windows.test.ts`.
 */
export async function readCycles() {
  await db.ready()
  const [items, events, templates, stored] = await Promise.all([
    db.getAll('items'),
    db.getAll('cycleEvents'),
    db.getAll('templates'),
    db.getAll('categories', { includeDeleted: true }),
  ])
  // Надгробия считаются: удалить все категории до одной — не повод
  // заводить стартовый набор заново.
  const categories = stored.length > 0 ? stored : await seedCategories(items)
  return { items, events, templates, categories }
}

export function useCycles(): Cycles {
  const [items, setItems] = useState<CycleItem[]>([])
  const [events, setEvents] = useState<CycleEvent[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  /** Все категории, с надгробиями: по ним видно, какие id заняты. */
  const [categories, setCategories] = useState<CycleCategory[]>([])
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')

  /**
   * День экрана: `useToday` перерисовывает в полночь и по возврату из фона,
   * а сам день берётся на каждой перерисовке. Таймер спящего устройства
   * опаздывает, и без этого отметка, поставленная уже новым днём, легла бы
   * на экран со вчерашним сроком.
   */
  useToday()
  const day = today()

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        // Вместе с валютой: цены не должны мигнуть чужим знаком.
        const [loaded] = await Promise.all([readCycles(), currency.ready()])
        if (cancelled) return
        setItems(loaded.items)
        setEvents(loaded.events)
        setTemplates(loaded.templates)
        setCategories(loaded.categories)
        setStatus('ready')
      } catch (failure) {
        if (!cancelled) {
          setError(describe(failure))
          setStatus('failed')
        }
      }
    }

    void load()

    // Синхронизация и «Восстановить из копии» вливают записи прямо в базу, мимо
    // этого состояния. Без перечитывания отметка со второго устройства появилась
    // бы только после перезапуска приложения — то есть «не появилась бы». Своя
    // правка (`local`) в состоянии уже есть.
    const unsubscribe = db.onChange((event) => {
      if (event.origin === 'local') return
      const mine = ['items', 'cycleEvents', 'templates', 'categories']
      if (!mine.includes(event.store)) return
      void load()
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const states = useMemo(() => cycleStates(items, events, day), [items, events, day])

  const stateOf = useCallback(
    (itemId: string) => {
      const item = items.find((each) => each.id === itemId && !each.deleted)
      return item ? cycleState(item, events, day) : null
    },
    [items, events, day],
  )

  const marksOf = useCallback((itemId: string) => marksOfItem(events, itemId), [events])

  /**
   * Общий путь оптимистичной записи: сначала состояние, потом база.
   * Тап должен отзываться в том же кадре, а IndexedDB отвечает хоть и
   * быстро, но не мгновенно. Не прошло — состояние откатывается целиком,
   * а сбой уходит наверх: форма показывает его под собой (Я-49 ядра).
   */
  const commit = useCallback(async <T>(optimistic: () => void, revert: () => void, write: () => Promise<T>) => {
    try {
      optimistic()
      const result = await write()
      setError('')
      return result
    } catch (failure) {
      revert()
      throw failure
    }
  }, [])

  /** `commit` без формы: сбой — строкой сверху экрана. */
  const apply = useCallback(
    async <T>(optimistic: () => void, revert: () => void, write: () => Promise<T>) => {
      try {
        return await commit(optimistic, revert, write)
      } catch (failure) {
        setError(describe(failure))
        return null
      }
    },
    [commit],
  )

  /** Правка без формы: сбой — строкой сверху экрана, ответ — null. */
  const tapped = useCallback(async <T>(write: () => Promise<T>) => {
    try {
      return await write()
    } catch (failure) {
      setError(describe(failure))
      return null
    }
  }, [])

  const addMark = useCallback(
    async (itemId: string, date: DateStr, price: number | null = null): Promise<MarkAction> => {
      const previous = events
      const action = markAction(previous, itemId, date, price)
      if (action.kind === 'taken' || action.kind === 'bad-date') return action

      // Цена необязательна, и пустое поле не должно заводить `price: null`
      // в записи: в модели поле или есть, или его нет.
      const event: CycleEvent =
        action.kind === 'price'
          ? { ...action.mark, price: action.price }
          : {
              id: ulid(),
              updatedAt: nowIso(),
              itemId,
              date,
              ...(price === null ? {} : { price }),
            }
      const saved = await commit(
        () => setEvents(upsert(previous, [event])),
        () => setEvents(previous),
        () => db.put('cycleEvents', event),
      )
      setEvents((current) => current.map((each) => (each.id === saved.id ? saved : each)))
      return action
    },
    [events, commit],
  )

  const removeMark = useCallback(
    async (id: string) => {
      const previous = events
      await apply(
        () =>
          setEvents(previous.map((event) => (event.id === id ? { ...event, deleted: true } : event))),
        () => setEvents(previous),
        () => db.remove('cycleEvents', id),
      )
    },
    [events, apply],
  )

  /**
   * Цена проставляется отдельно от самой отметки: на экране «Сейчас» отметка
   * ставится одним тапом, и формы там нет вовсе. Без этого пути цена не
   * попадала бы почти никуда — а без цен нечего складывать (Р-36).
   */
  const setMarkPrice = useCallback(
    async (id: string, price: number | null) => {
      const change = ({ price: _, ...without }: CycleEvent): CycleEvent => ({
        ...without,
        ...(price === null ? {} : { price }),
      })
      const result = await tapped(() =>
        showAndWrite(commit, setEvents, id, change, () => editFresh('cycleEvents', id, change)),
      )
      if (result?.kind === 'gone') setError(GONE_NOTE)
    },
    [tapped, commit],
  )

  /**
   * Перенос отметки на другую дату — по тому же правилу, что новая отметка:
   * любая дата, кроме занятой другой отметкой этой позиции. Цена и всё
   * остальное едет вместе с ней. Отметка, перешедшая в другой год, сама
   * переедет и в другой файл репозитория данных (Р-33).
   */
  const setMarkDate = useCallback(
    async (id: string, date: DateStr): Promise<MoveResult> => {
      const current = events.find((event) => event.id === id)
      if (!isDateStr(date) || current?.date === date) return 'kept'
      if (current && dateTaken(events, current.itemId, date, id)) return 'taken'

      const change = (event: CycleEvent): CycleEvent => ({ ...event, date })
      const result = await tapped(() =>
        showAndWrite(commit, setEvents, id, change, () => editFresh('cycleEvents', id, change)),
      )
      if (result === null) return 'kept'
      return result.kind === 'gone' ? 'gone' : 'moved'
    },
    [events, tapped, commit],
  )

  /**
   * Тап по кнопке отметки: поставить сегодняшнюю или снять её. День — на
   * момент тапа, а не тот, на который нарисован экран.
   */
  const mark = useCallback(
    async (item: CycleItem) => {
      const now = today()
      const markedToday = events.find(
        (event) => event.itemId === item.id && event.date === now && !event.deleted,
      )
      if (markedToday) {
        await removeMark(markedToday.id)
        return
      }
      // Под кнопкой формы нет: сбой — строкой сверху экрана.
      try {
        await addMark(item.id, now)
      } catch (failure) {
        setError(describe(failure))
      }
    },
    [events, addMark, removeMark],
  )

  /**
   * Категория, вписанная у позиции (Р-59). Знакомая — берётся её написание:
   * «гигиена» не должна заводить вторую группу рядом с «Гигиеной».
   * Незнакомая — заводится новой записью в конце списка.
   */
  const resolveCat = useCallback(
    (typed: string): { name: string; created: CycleCategory | null } => {
      const clean = typed.trim()
      if (!clean) return { name: '', created: null }
      const found = findCategory(categories, clean)
      if (found) return { name: found.name, created: null }
      return {
        name: clean,
        created: {
          id: categoryIdFor(categories, clean, ulid()),
          updatedAt: nowIso(),
          name: clean,
          order: nextCategoryOrder(categories),
        },
      }
    },
    [categories],
  )

  const addItem = useCallback(
    async (draft: ItemDraft) => {
      const previous = items
      const previousCats = categories
      const { name: cat, created } = resolveCat(draft.cat)
      const item: CycleItem = { id: ulid(), updatedAt: nowIso(), ...draft, cat }
      const saved = await apply(
        () => {
          setItems([...previous, item])
          if (created) setCategories(upsert(previousCats, [created]))
        },
        () => {
          setItems(previous)
          setCategories(previousCats)
        },
        async () => {
          if (created) await db.put('categories', created)
          return db.put('items', item)
        },
      )
      if (saved) setItems((current) => current.map((each) => (each.id === saved.id ? saved : each)))
      return saved
    },
    [items, categories, resolveCat, apply],
  )

  /**
   * Правка позиции — поверх того, что лежит в базе (Р-128). Новая категория
   * пишется после позиции: удалена позиция — нечего и заводить. Прервётся
   * посередине — позиция на «Сейчас» видна и без записи категории, а повтор
   * «Сохранить» её дозаведёт.
   */
  const updateItem = useCallback(
    async (id: string, patch: ItemPatch, revive = false) => {
      const resolved = patch.cat === undefined ? null : resolveCat(patch.cat)
      const created = resolved?.created ?? null
      const change = (item: CycleItem): CycleItem => ({
        ...item,
        ...patch,
        ...(resolved ? { cat: resolved.name } : {}),
      })
      const result = await showAndWrite(commit, setItems, id, change, async () => {
        const written = await editFresh('items', id, change, { revive })
        if (created && written.kind !== 'gone') await db.put('categories', created)
        return written
      })
      if (created && result.kind !== 'gone') setCategories((all) => upsert(all, [created]))
      return result
    },
    [resolveCat, commit],
  )

  const pauseItem = useCallback(
    async (id: string, until: DateStr) => {
      const { kind } = await updateItem(id, { pausedUntil: until })
      if (kind === 'gone') setError(GONE_NOTE)
    },
    [updateItem],
  )

  const patchItem = useCallback(
    async (id: string, patch: ItemPatch) => {
      const result = await tapped(() => updateItem(id, patch))
      if (result?.kind === 'gone') setError(GONE_NOTE)
    },
    [tapped, updateItem],
  )

  /**
   * Все живые отметки позиции — надгробиями, одной пачкой (Р-74): по одной
   * через `removeMark` каждая взяла бы список того же кадра, и вторая
   * затёрла бы в состоянии первую. Та же причина, что у быстрой кнопки.
   */
  const removeMarksOf = useCallback(
    async (itemId: string) => {
      const previous = events
      const removed = marksOfItem(previous, itemId).map((event) => ({ ...event, deleted: true }))
      if (removed.length === 0) return
      const byId = new Map(removed.map((event) => [event.id, event]))
      await apply(
        () => setEvents(previous.map((event) => byId.get(event.id) ?? event)),
        () => setEvents(previous),
        () => db.putMany('cycleEvents', removed),
      )
    },
    [events, apply],
  )

  /**
   * Позиция удаляется мягко. Отметки — по выбору (Р-74): остаются, и прошлое
   * в ленте сохраняется, — или уходят надгробиями вместе с ней; так убирается
   * пробная позиция. Отметки привязаны к id, который не переиспользуется.
   */
  const removeItem = useCallback(
    async (id: string, withMarks = false) => {
      const previous = items
      const done = await apply(
        () => setItems(previous.map((each) => (each.id === id ? { ...each, deleted: true } : each))),
        () => setItems(previous),
        () => db.remove('items', id),
      )
      // Позиция не удалилась — отметки не трогаем: без неё они осиротели бы зря.
      if (done !== null && withMarks) await removeMarksOf(id)
    },
    [items, apply, removeMarksOf],
  )

  // ─── Быстрые кнопки (Р-49) ───────────────────────────────────────────────

  const quick = useMemo(
    () => cycleTemplates(templates).map((each) => templateState(each, items, events, day)),
    [templates, items, events, day],
  )

  /**
   * Тап по быстрой кнопке.
   *
   * Все отметки пишутся одной пачкой и одним обновлением состояния. По одной
   * через `addMark` нельзя: каждая взяла бы список отметок того же кадра,
   * и вторая затёрла бы в состоянии первую — в базе обе, на экране одна.
   *
   * Отмечено уже всё — тап снимает сегодняшние отметки этих позиций, как
   * повторный тап по карточке. Отмечена часть — тап доставляет остальные.
   *
   * «Отмечено» считается заново на день тапа: `pressed` посчитан на день
   * экрана, и сразу после полуночи это ещё вчера.
   */
  const pressTemplate = useCallback(
    async (pressed: TemplateState) => {
      const previous = events
      const now = today()
      const state = templateState(pressed.template, items, previous, now)
      const ids = new Set(state.marks.map((mark) => mark.item.id))
      const todays = previous.filter(
        (event) => !event.deleted && event.date === now && ids.has(event.itemId),
      )

      if (state.doneToday) {
        const removed = todays.map((event) => ({ ...event, deleted: true }))
        const byId = new Map(removed.map((event) => [event.id, event]))
        await apply(
          () => setEvents(previous.map((event) => byId.get(event.id) ?? event)),
          () => setEvents(previous),
          () => db.putMany('cycleEvents', removed),
        )
        return
      }

      const marked = new Set(todays.map((event) => event.itemId))
      const added: CycleEvent[] = state.marks
        .filter((mark) => !marked.has(mark.item.id))
        .map((mark) => ({
          id: ulid(),
          updatedAt: nowIso(),
          itemId: mark.item.id,
          date: now,
          ...(mark.price === null ? {} : { price: mark.price }),
        }))
      if (added.length === 0) return

      const saved = await apply(
        () => setEvents([...previous, ...added]),
        () => setEvents(previous),
        () => db.putMany('cycleEvents', added),
      )
      if (saved) {
        const byId = new Map(saved.map((event) => [event.id, event]))
        setEvents((current) => current.map((event) => byId.get(event.id) ?? event))
      }
    },
    [events, items, apply],
  )

  /**
   * Кнопка заводится с позиции, а не конструктором (Р-49): цена берётся
   * из последней отметки, название — пустое, то есть из имени позиции.
   */
  const addTemplate = useCallback(
    async (itemId: string) => {
      const price = lastPrice(events, itemId)
      const template: Template = {
        id: ulid(),
        updatedAt: nowIso(),
        label: '',
        kind: 'cycle',
        preset: cyclePreset([price === null ? { itemId } : { itemId, price }]),
        order: nextOrder(templates),
      }
      const previous = templates
      const saved = await apply(
        () => setTemplates([...previous, template]),
        () => setTemplates(previous),
        () => db.put('templates', template),
      )
      if (saved) setTemplates((all) => all.map((each) => (each.id === saved.id ? saved : each)))
    },
    [events, templates, apply],
  )

  const updateTemplate = useCallback(
    async (id: string, { label, marks }: TemplatePatch) => {
      const change = (template: Template): Template => ({
        ...template,
        ...(label === undefined ? {} : { label }),
        // Прочие поля заготовки сохраняются: их мог положить более новый
        // код с другого устройства, и затирать чужое молча нельзя.
        ...(marks === undefined
          ? {}
          : { preset: { ...template.preset, ...cyclePreset(marks(templateMarks(template.preset))) } }),
      })
      const result = await tapped(() =>
        showAndWrite(commit, setTemplates, id, change, () => editFresh('templates', id, change)),
      )
      if (result?.kind === 'gone') setError(GONE_NOTE)
      return result !== null && result.kind !== 'gone'
    },
    [tapped, commit],
  )

  const removeTemplate = useCallback(
    async (id: string) => {
      const previous = templates
      await apply(
        () =>
          setTemplates(previous.map((each) => (each.id === id ? { ...each, deleted: true } : each))),
        () => setTemplates(previous),
        () => db.remove('templates', id),
      )
    },
    [templates, apply],
  )

  // ─── Категории (Р-59) ────────────────────────────────────────────────────

  /**
   * Правка категорий вместе с их позициями. Позиции пишутся первыми:
   * переименование, прерванное между двумя записями, оставит позиции
   * с новым названием — на «Сейчас» они видны и без записи категории, —
   * а не категорию, из которой позиции потерялись.
   */
  const writePlan = useCallback(
    async (changedCats: CycleCategory[], changedItems: CycleItem[]) => {
      const previousCats = categories
      const previousItems = items
      const written = await apply(
        () => {
          setCategories(upsert(previousCats, changedCats))
          setItems(upsert(previousItems, changedItems))
        },
        () => {
          setCategories(previousCats)
          setItems(previousItems)
        },
        async () => {
          if (changedItems.length > 0) await db.putMany('items', changedItems)
          if (changedCats.length > 0) await db.putMany('categories', changedCats)
          return true
        },
      )
      return written === true
    },
    [categories, items, apply],
  )

  const addCategory = useCallback(
    async (name: string) => {
      const { created } = resolveCat(name)
      if (created) await writePlan([created], [])
    },
    [resolveCat, writePlan],
  )

  const renameCategory = useCallback(
    async (id: string, name: string) => {
      const plan = renamePlan(categories, items, id, name)
      if (!plan || !(await writePlan(plan.categories, plan.items))) return null
      return plan.merged ? ('merged' as const) : ('renamed' as const)
    },
    [categories, items, writePlan],
  )

  const moveCategory = useCallback(
    async (id: string, delta: -1 | 1) => {
      const changed = movePlan(categories, id, delta)
      if (changed.length > 0) await writePlan(changed, [])
    },
    [categories, writePlan],
  )

  const removeCategory = useCallback(
    async (id: string, moveTo: string | null) => {
      const plan = removePlan(categories, items, id, moveTo)
      return plan !== null && (await writePlan(plan.categories, plan.items))
    },
    [categories, items, writePlan],
  )

  const renameGroup = useCallback(
    async (cat: string, from: string, to: string) => {
      const changed = renameGroupPlan(items, cat, from, to)
      if (changed.length > 0) await writePlan([], changed)
    },
    [items, writePlan],
  )

  const liveCategories = useMemo(() => sortCategories(categories), [categories])
  const catNames = useMemo(() => liveCategories.map((category) => category.name), [liveCategories])

  const live = useMemo(() => items.filter((item) => !item.deleted), [items])
  const liveEvents = useMemo(() => events.filter((event) => !event.deleted), [events])

  return {
    status,
    states,
    items: live,
    events: liveEvents,
    day,
    error,
    stateOf,
    marksOf,
    mark,
    addMark,
    removeMark,
    setMarkPrice,
    setMarkDate,
    addItem,
    updateItem,
    pauseItem,
    patchItem,
    removeItem,
    removeMarksOf,
    quick,
    pressTemplate,
    addTemplate,
    updateTemplate,
    removeTemplate,
    categories: liveCategories,
    catNames,
    addCategory,
    renameCategory,
    moveCategory,
    removeCategory,
    renameGroup,
  }
}
