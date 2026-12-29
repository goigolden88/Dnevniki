/**
 * Логика циклов: интервалы, медиана, статус, срочность.
 *
 * Чистые функции. Ни React, ни `db` — на вход массивы, на выход числа.
 * Это самая ошибкоопасная часть модуля и единственная, которую можно
 * покрыть тестами по-настоящему.
 *
 * Пороги и правило медианы — Р-22. Они здесь константами в одном месте,
 * отдельного поля в позиции нет: порог общий на всё приложение.
 */

import type { CycleCategory, CycleEvent, CycleItem, Template } from '../../app/model.ts'
import {
  addDays,
  addMonths,
  daysBetween,
  isDateStr,
  lastDayOf,
  monthOf,
  today,
  type DateStr,
} from '../../shared/core/dates.ts'
import { normalize } from '../../shared/core/feed.ts'

/** Доля интервала, после которой позиция «подходит к сроку». Р-22. */
export const DUE_RATIO = 0.8

/**
 * Сколько последних интервалов участвует в медиане. Р-22.
 *
 * Скользящее окно, а не вся история: в гигиене отметки обрываются в мае,
 * и медиана по всей истории тянула бы расчёт к привычке полугодовой давности.
 */
export const MEDIAN_WINDOW = 5

/**
 * Сколько интервалов нужно, чтобы вообще считать срок по истории. Р-27.
 *
 * Один интервал — это не медиана, а одно наблюдение, названное сроком.
 * Два — их среднее, и разброс между ними ничем не ограничен. С трёх
 * медиана становится средним элементом, и один выброс её уже не ломает.
 *
 * Ниже порога срок не выводится вовсе: лучше сказать «мало отметок»,
 * чем нарисовать красную полосу на основании одного случая.
 */
export const MIN_INTERVALS = 3

/**
 * Пять статусов из 01-Проект и «отложено» (Р-118).
 *
 * `paused` — отложена, и день ещё не настал.
 * `never` — записей нет вообще, считать не из чего.
 * `unset` — записи есть, но интервал неизвестен: вручную не задан,
 * а на медиану не хватает истории (нужно хотя бы две отметки).
 */
export type CycleStatus = 'overdue' | 'due' | 'ok' | 'paused' | 'never' | 'unset'

/** Разброс интервалов позиции. Показывается на экране истории. */
export type Spread = {
  min: number
  max: number
  /**
   * Тот же, что управляет статусом: по окну, а не по всей истории.
   * Null, пока интервалов меньше `MIN_INTERVALS` — считать не из чего,
   * а показать число, похожее на срок, хуже, чем не показать ничего.
   */
  median: number | null
  /** Сколько интервалов посчитано — на единицу меньше числа отметок. */
  count: number
}

export type CycleState = {
  item: CycleItem
  /** День, на который посчитано состояние. */
  day: DateStr
  status: CycleStatus
  /** Сколько отметок у позиции. Ниже порога срок не считается. */
  marks: number
  /** Последняя отметка. */
  last: DateStr | null
  /** Дней с последней отметки. Отрицательное — отметка датирована вперёд. */
  daysSince: number | null
  /** Действующий интервал в днях. */
  interval: number | null
  /** Откуда взят интервал: задан руками или посчитан по истории. */
  intervalSource: 'manual' | 'median' | null
  /**
   * Что выходит по истории, даже когда действует ручной интервал.
   * Null, пока отметок меньше порога. Р-29.
   */
  byHistory: number | null
  /** Срок по последней отметке — каким он был бы, если бы не откладывали. */
  nextByMark: DateStr | null
  /** Когда ожидается следующий раз: позднее из `nextByMark` и дня, до которого отложено (Р-118). */
  next: DateStr | null
  /**
   * Доля пройденного интервала: 1 — ровно срок, больше — перебор. Для полосы.
   * Срок сдвинут откладыванием — перебор считается от него, до него — null.
   */
  ratio: number | null
  /** Дней сверх срока. Ноль, если не просрочено. */
  overdueDays: number
  spread: Spread | null
}

/**
 * Даты отметок: живые, без мусора, без повторов, по возрастанию.
 *
 * Три вещи, которые здесь происходят, и почему:
 *
 * Мягко удалённые отбрасываются, хотя `db.getAll` их и так не отдаёт —
 * страховка на случай вызова с `includeDeleted`.
 *
 * Нечитаемые даты отбрасываются молча. После импорта из Obsidian одна
 * битая строка иначе роняла бы весь экран, а не одну позицию.
 *
 * Повторы в один день схлопываются: две отметки за день — это один раз,
 * а не интервал в ноль дней, который утащил бы медиану вниз.
 * Дубль в разные дни (блок питания, купленный дважды за 51 день) остаётся
 * как есть — это настоящие данные, и в разбросе он должен быть виден.
 */
export function markDates(events: CycleEvent[]): DateStr[] {
  const clean = events
    .filter((event) => !event.deleted && isDateStr(event.date))
    .map((event) => event.date)
  // `YYYY-MM-DD` сортируется лексикографически ровно как хронологически.
  return [...new Set(clean)].sort()
}

/**
 * Живые отметки позиции, новые сверху. У удалённой позиции — тоже: её
 * отметки убираются с её же экрана, куда ведёт тап в ленте (Р-74).
 */
export function marksOfItem(events: readonly CycleEvent[], itemId: string): CycleEvent[] {
  return events
    .filter((event) => event.itemId === itemId && !event.deleted)
    .sort((a, b) => b.date.localeCompare(a.date))
}

/**
 * Есть ли у позиции живая отметка на эту дату. Второй отметки в тот же день
 * не бывает — ни новой, ни перенесённой со старой даты. `except` — сама
 * переносимая отметка: оставить её на месте не значит занять чужую дату.
 */
export function dateTaken(
  events: readonly CycleEvent[],
  itemId: string,
  date: string,
  except?: string,
): boolean {
  return events.some(
    (event) =>
      event.itemId === itemId && event.date === date && !event.deleted && event.id !== except,
  )
}

/**
 * Что сделать с отметкой на дату: завести новую, вписать цену в стоящую
 * или ничего — день занят либо дата не читается.
 */
export type MarkAction =
  | { kind: 'new' }
  | { kind: 'price'; mark: CycleEvent; price: number }
  | { kind: 'taken'; price: number | null }
  | { kind: 'bad-date' }

/**
 * Вторая отметка в тот же день не заводится, но введённая цена не пропадает:
 * у стоящей отметки цены нет — она вписывается туда. Цена уже есть — не
 * трогается ничего: поправить её — тапом в «Истории», а не вторым вводом.
 * Отметок на день две (съехались с двух устройств) — решает та, что с ценой.
 */
export function markAction(
  events: readonly CycleEvent[],
  itemId: string,
  date: string,
  price: number | null,
): MarkAction {
  if (!isDateStr(date)) return { kind: 'bad-date' }

  const sameDay = events.filter(
    (event) => event.itemId === itemId && event.date === date && !event.deleted,
  )
  const mark = sameDay.find((event) => priceOf(event) !== null) ?? sameDay[0]
  if (mark === undefined) return { kind: 'new' }

  const known = priceOf(mark)
  if (known === null && price !== null) return { kind: 'price', mark, price }
  return { kind: 'taken', price: known }
}

/** Промежутки между соседними отметками в днях. На входе — выход `markDates`. */
export function intervals(dates: DateStr[]): number[] {
  const result: number[] = []
  for (let i = 1; i < dates.length; i++) {
    const from = dates[i - 1]
    const to = dates[i]
    if (from === undefined || to === undefined) continue
    result.push(daysBetween(from, to))
  }
  return result
}

/** Медиана. Для чётной длины — среднее двух центральных, может быть дробной. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  const hi = sorted[mid]
  if (hi === undefined) return null
  if (sorted.length % 2 === 1) return hi
  const lo = sorted[mid - 1]
  return lo === undefined ? hi : (lo + hi) / 2
}

/**
 * Медианный интервал по последним `MEDIAN_WINDOW` промежуткам.
 * Меньше — считается по всем имеющимся. Ни одного — null.
 *
 * Округляется до целого: интервал измеряется днями и задаёт дату,
 * а «4.5 дня» на экране — шум.
 */
export function medianInterval(dates: DateStr[], window = MEDIAN_WINDOW): number | null {
  const recent = intervals(dates).slice(-window)
  const value = median(recent)
  return value === null ? null : Math.round(value)
}

/**
 * Разброс по всей истории, медиана — по окну и только с `MIN_INTERVALS`.
 * Null, если интервалов нет вовсе.
 *
 * Минимум и максимум показываются с первого же интервала: это факты из
 * истории, а не оценка, и врать они не могут.
 */
export function spread(dates: DateStr[], window = MEDIAN_WINDOW): Spread | null {
  const all = intervals(dates)
  if (all.length === 0) return null
  return {
    min: Math.min(...all),
    max: Math.max(...all),
    median: all.length >= MIN_INTERVALS ? medianInterval(dates, window) : null,
    count: all.length,
  }
}

/**
 * До какого дня отложена позиция, если это сдвигает её срок (Р-118).
 *
 * Дата не позже срока по отметке не значит ничего: отметили, и новый срок
 * её обогнал. Кривая — из файла, поправленного руками, — тоже: поле тогда
 * читается, как будто его нет.
 */
function pauseOf(item: CycleItem, nextByMark: DateStr | null): DateStr | null {
  const until: unknown = item.pausedUntil
  if (nextByMark === null || typeof until !== 'string' || !isDateStr(until)) return null
  return until > nextByMark ? until : null
}

/**
 * Полное состояние позиции на дату `now`.
 *
 * События фильтруются по `item.id` внутри: так функцию нельзя случайно
 * позвать со всей таблицей событий и получить чужую медиану.
 */
export function cycleState(
  item: CycleItem,
  events: CycleEvent[],
  now: DateStr = today(),
): CycleState {
  const dates = markDates(events.filter((event) => event.itemId === item.id))
  const last = dates.at(-1) ?? null
  const daysSince = last === null ? null : daysBetween(last, now)

  // Ноль и отрицательные значения в `intervalDays` считаются не заданными:
  // интервал в ноль дней сделал бы позицию вечно просроченной.
  const manual = item.intervalDays !== null && item.intervalDays > 0 ? item.intervalDays : null
  // Порог Р-27: пока отметок мало, срок по истории не выводится. Ручной
  // интервал работает всегда — там срок назвал человек, а не статистика.
  const enough = intervals(dates).length >= MIN_INTERVALS
  const computed = enough ? medianInterval(dates) : null
  // Ручной интервал не подменяется медианой молча (Р-29): он говорит «как
  // надо», медиана — «как есть». Расхождение между ними и есть то, ради чего
  // дневник ведётся, и подменять одно другим значило бы его стереть.
  const interval = manual ?? computed
  const intervalSource = manual !== null ? 'manual' : computed !== null ? 'median' : null

  const nextByMark = last !== null && interval !== null ? addDays(last, interval) : null
  const pause = pauseOf(item, nextByMark)
  const next = pause ?? nextByMark
  const paused = pause !== null && now < pause

  // Доля от старого срока после паузы соврала бы: фильтр, отложенный на
  // зиму, встал бы по срочности выше давно просроченного.
  let ratio: number | null = null
  if (daysSince !== null && interval !== null && !paused) {
    ratio = pause === null ? daysSince / interval : 1 + daysBetween(pause, now) / interval
  }

  let status: CycleStatus
  if (dates.length === 0) status = 'never'
  else if (paused) status = 'paused'
  else if (ratio === null) status = 'unset'
  else if (ratio >= 1) status = 'overdue'
  else if (ratio >= DUE_RATIO) status = 'due'
  else status = 'ok'

  const overdueDays = status === 'overdue' && next !== null ? daysBetween(next, now) : 0

  return {
    item,
    day: now,
    status,
    marks: dates.length,
    last,
    daysSince,
    interval,
    intervalSource,
    byHistory: computed,
    nextByMark,
    next,
    ratio,
    overdueDays,
    spread: spread(dates),
  }
}

// ─── «Отложить» (Р-118) ────────────────────────────────────────────────────

/** На сколько дней откладывает «На неделю». */
const WEEK_DAYS = 7

/** То же число следующего месяца, а нет такого — его последний день: 31.01 → 28.02. */
export function monthLater(day: DateStr): DateStr {
  const month = addMonths(monthOf(day), 1)
  const same = `${month}-${day.slice(8)}`
  return isDateStr(same) ? same : lastDayOf(month)
}

/**
 * До какого дня отложат «На неделю» и «На месяц»: от сегодня, а если срок
 * ещё впереди — от срока. Null — срока нет, откладывать нечего.
 */
export function pauseChoices(state: CycleState): { week: DateStr; month: DateStr } | null {
  if (state.next === null) return null
  const from = state.next > state.day ? state.next : state.day
  return { week: addDays(from, WEEK_DAYS), month: monthLater(from) }
}

/**
 * Почему до этой даты отложить нельзя; null — можно. `past` — не позже
 * сегодняшнего дня, `due` — не позже срока по отметке, который ещё впереди.
 *
 * С прежней паузой дата не сравнивается: иначе её было бы не сократить.
 */
export function pauseRefusal(
  state: CycleState,
  date: string,
  now: DateStr = today(),
): 'bad-date' | 'past' | 'due' | null {
  if (!isDateStr(date)) return 'bad-date'
  if (state.nextByMark !== null && state.nextByMark > now && date <= state.nextByMark) return 'due'
  return date > now ? null : 'past'
}

/**
 * Порядок статусов на экране «Сейчас».
 *
 * `never` и `unset` уходят вниз, хотя «нет записей» и выглядит требующим
 * внимания: у них нет вычислимой срочности, и наверху они вытесняли бы
 * реально просроченное.
 */
const STATUS_ORDER: Record<CycleStatus, number> = {
  overdue: 0,
  due: 1,
  ok: 2,
  paused: 3,
  never: 4,
  unset: 5,
}

/**
 * Сначала просроченное, внутри статуса — по перебору, потом по названию.
 * Отложенные — по дате: какая вернётся раньше, та и выше.
 */
export function compareUrgency(a: CycleState, b: CycleState): number {
  const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
  if (byStatus !== 0) return byStatus
  if (a.status === 'paused' && a.next !== b.next) return (a.next ?? '') < (b.next ?? '') ? -1 : 1
  const byRatio = (b.ratio ?? -Infinity) - (a.ratio ?? -Infinity)
  if (byRatio !== 0 && Number.isFinite(byRatio)) return byRatio
  return a.item.name.localeCompare(b.item.name, 'ru')
}

export function sortByUrgency(states: CycleState[]): CycleState[] {
  return [...states].sort(compareUrgency)
}

/** Состояния всех позиций, отсортированные по срочности. */
export function cycleStates(
  items: CycleItem[],
  events: CycleEvent[],
  now: DateStr = today(),
): CycleState[] {
  const live = items.filter((item) => !item.deleted && !item.archived)
  return sortByUrgency(live.map((item) => cycleState(item, events, now)))
}

/**
 * Единица показа внутри категории: либо одна позиция сама по себе,
 * либо куст из нескольких — «Барьер Эксперт» с двумя видами картриджей.
 */
export type CycleUnit = { group: string | null; states: CycleState[] }

export type CycleGroup = { cat: string; units: CycleUnit[] }

/**
 * Собирает позиции категории в кусты по полю `group`.
 *
 * Кусты и одиночки стоят в одном ряду и сортируются по самой срочной
 * позиции внутри. Иначе просроченный картридж уехал бы вниз только
 * потому, что его позиция объединена с соседней.
 *
 * Группа из одной позиции остаётся группой: заголовок не пропадает
 * при удалении второй позиции, и куст не разваливается на глазах.
 */
export function unitsOf(states: CycleState[]): CycleUnit[] {
  const units: CycleUnit[] = []
  const byGroup = new Map<string, CycleUnit>()

  for (const state of sortByUrgency(states)) {
    const group = state.item.group?.trim()
    if (!group) {
      units.push({ group: null, states: [state] })
      continue
    }
    const existing = byGroup.get(group)
    if (existing) {
      existing.states.push(state)
      continue
    }
    // Порядок кустов задаётся первой встреченной позицией, а список уже
    // отсортирован по срочности — значит куст встаёт по самой срочной.
    const unit: CycleUnit = { group, states: [state] }
    byGroup.set(group, unit)
    units.push(unit)
  }

  return units
}

/**
 * Разбивка по категориям для нижней части экрана «Сейчас».
 *
 * Порядок категорий задаётся снаружи: сам расчёт не знает и не должен
 * знать, что они называются по-русски и что «Гигиена» идёт раньше «Дачи».
 * Категории вне списка уходят в конец по алфавиту.
 */
export function groupByCategory(
  states: CycleState[],
  order: readonly string[] = [],
): CycleGroup[] {
  const groups = new Map<string, CycleState[]>()
  for (const state of states) {
    const list = groups.get(state.item.cat)
    if (list) list.push(state)
    else groups.set(state.item.cat, [state])
  }

  const rank = (cat: string) => {
    const index = order.indexOf(cat)
    return index === -1 ? order.length : index
  }

  return [...groups.entries()]
    .map(([cat, list]) => ({ cat, units: unitsOf(list) }))
    .sort((a, b) => rank(a.cat) - rank(b.cat) || a.cat.localeCompare(b.cat, 'ru'))
}

/** Все кусты, какие уже заведены. Для подсказок в форме. */
export function knownGroups(items: { group?: string }[]): string[] {
  const names = new Set<string>()
  for (const item of items) {
    const group = item.group?.trim()
    if (group) names.add(group)
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'ru'))
}

// ─── Блоки «Сейчас» (Р-114)────────────────────────────────────────────────

/** За сколько дней до срока позиция «в норме» попадает в «Скоро». */
export const SOON_DAYS = 30

/** Сколько позиций — ещё мало: при стольких и меньше все блоки раскрыты. */
export const FEW_ITEMS = 5

/** Требует внимания, в норме, без срока, отложено (Р-118). */
export type BlockName = 'attention' | 'ok' | 'undated' | 'paused'

function blockOf(state: CycleState): BlockName {
  if (state.status === 'overdue' || state.status === 'due') return 'attention'
  return state.status === 'ok' || state.status === 'paused' ? state.status : 'undated'
}

/** Отмечена ли позиция в день, на который посчитано состояние. */
export function isMarkedToday(state: CycleState): boolean {
  return state.daysSince === 0
}

/**
 * Кому срок в ближайшие `SOON_DAYS` дней из тех, кто «в норме» или отложен:
 * ближайший первым, при равных — по названию. Просроченное и подходящее
 * к сроку сюда не входят — они и так наверху.
 */
export function soonStates(states: readonly CycleState[], day: DateStr): CycleState[] {
  return states
    .filter((state) => state.status === 'ok' || state.status === 'paused')
    .filter((state) => state.next !== null && daysBetween(day, state.next) <= SOON_DAYS)
    .sort(
      (a, b) => (a.next ?? '').localeCompare(b.next ?? '') || a.item.name.localeCompare(b.item.name, 'ru'),
    )
}

export type TodayBlocks = Record<BlockName, CycleState[]> & {
  soon: CycleState[]
  /** Позиций мало — прятать нечего: блоки раскрыты, пока их не трогали. */
  few: boolean
}

/**
 * Разбивка позиций по блокам «Сейчас».
 *
 * `held` — отмеченные на этом экране, какими они были до отметки: пока
 * отметка стоит, позиция остаётся на прежнем месте — и в блоке, и по
 * порядку, — а в «Скоро» не повторяется. Поэтому состояния в блоках — про
 * место; показывать нужно нынешние. Отметку сняли или она уже вчерашняя —
 * позиция стоит, где ей положено.
 */
export function todayBlocks(
  states: readonly CycleState[],
  day: DateStr,
  held: ReadonlyMap<string, CycleState> = new Map(),
): TodayBlocks {
  const free: CycleState[] = []
  const placed = states.map((state) => {
    const before = isMarkedToday(state) ? held.get(state.item.id) : undefined
    if (before !== undefined) return { ...before, item: state.item }
    free.push(state)
    return state
  })

  const blocks: TodayBlocks = {
    attention: [],
    ok: [],
    undated: [],
    paused: [],
    soon: soonStates(free, day),
    few: states.length <= FEW_ITEMS,
  }
  for (const state of sortByUrgency(placed)) blocks[blockOf(state)].push(state)
  return blocks
}

/**
 * Число у заголовка: сколько из стоящих здесь этому блоку и принадлежит.
 * Просроченная, которую только что отметили, ещё стоит, но внимания уже
 * не требует — в числе её нет.
 */
export function blockCount(placed: readonly CycleState[], now: ReadonlyMap<string, CycleState>): number {
  return placed.filter((state) => blockOf(now.get(state.item.id) ?? state) === blockOf(state)).length
}

// ─── Лупа «Сейчас» (Р-134) ─────────────────────────────────────────────────

/** Ближайший срок раньше; без срока — после всех, внутри — по названию. */
function compareNext(a: CycleState, b: CycleState): number {
  if (a.next !== b.next) {
    if (a.next === null) return 1
    if (b.next === null) return -1
    return a.next < b.next ? -1 : 1
  }
  return a.item.name.localeCompare(b.item.name, 'ru')
}

/**
 * Поиск по позициям: набранное есть в названии, категории или группе.
 *
 * Сначала те, чьё название с набранного начинается, внутри обеих частей —
 * ближайший срок раньше; архивные — после всех. Запрос пустой — пусто: весь
 * список показывают блоки.
 *
 * `places` — позиции, которые тронули в поиске, какими они были до этого: по
 * ним место. Отмеченная стоит, где стояла, и при другом запросе. Как и у
 * `todayBlocks`, состояния здесь — про место, показывать нужно нынешние.
 */
export function searchCycles(
  states: readonly CycleState[],
  query: string,
  places: ReadonlyMap<string, CycleState> = new Map(),
): CycleState[] {
  const needle = normalize(query)
  if (!needle) return []

  const archived = ({ item }: CycleState) => Number(item.archived === true)
  const starts = ({ item }: CycleState) => Number(normalize(item.name).startsWith(needle))
  return states
    .filter(({ item }) => [item.name, item.cat, item.group ?? ''].some((text) => normalize(text).includes(needle)))
    .map((state) => {
      const before = places.get(state.item.id)
      return before === undefined ? state : { ...before, item: state.item }
    })
    .sort((a, b) => archived(a) - archived(b) || starts(b) - starts(a) || compareNext(a, b))
}

// ─── Категории (Р-59) ──────────────────────────────────────────────────────

/**
 * Штамп времени начального набора категорий — неподвижный, в прошлом.
 *
 * Два устройства, обновившись до синхронизации, заводят набор каждое своё,
 * и позднее наполнение второго не должно затереть переименование, сделанное
 * на первом: любая настоящая правка этот штамп побеждает. Тот же приём,
 * что был у переноса (Р-31).
 */
export const SEED_STAMP = '2000-01-01T00:00:00.000Z'

function norm(name: string): string {
  return name.trim().toLocaleLowerCase('ru')
}

/** Одно ли это название: регистр и пробелы по краям не различаются. */
export function sameName(a: string, b: string): boolean {
  return norm(a) === norm(b)
}

/**
 * Id категории по названию. Одинаков на всех устройствах, так что одна
 * и та же категория, заведённая в двух местах до синхронизации,
 * не раздваивается.
 *
 * Занят живой категорией — её переименовали, а id остался прежним, —
 * к нему дописывается `suffix`. Занят надгробием — id берётся тот же,
 * и категория оживает.
 */
export function categoryIdFor(
  categories: readonly CycleCategory[],
  name: string,
  suffix: string,
): string {
  const base = `cat:${norm(name)}`
  const taken = categories.find((category) => category.id === base)
  return taken && !taken.deleted ? `${base}:${suffix}` : base
}

/**
 * Начальный набор (Р-59): прежние категории по умолчанию в их порядке
 * и все названия, найденные у позиций, — следом по алфавиту. Заводится
 * один раз, когда хранилище категорий пусто.
 *
 * Названия по-русски расчёт не знает — они приходят снаружи, как и порядок
 * у `groupByCategory` (Р-28).
 */
export function initialCategories(
  items: readonly CycleItem[],
  defaults: readonly string[],
): CycleCategory[] {
  const names: string[] = []
  const add = (name: string) => {
    const clean = name.trim()
    if (clean && !names.some((each) => sameName(each, clean))) names.push(clean)
  }

  for (const name of defaults) add(name)
  const found = items.filter((item) => !item.deleted).map((item) => item.cat.trim())
  for (const name of [...new Set(found)].sort((a, b) => a.localeCompare(b, 'ru'))) add(name)

  return names.map((name, order) => ({ id: `cat:${norm(name)}`, updatedAt: SEED_STAMP, name, order }))
}

/** Живые категории по порядку. */
export function sortCategories(categories: readonly CycleCategory[]): CycleCategory[] {
  return categories
    .filter((category) => !category.deleted)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ru'))
}

/** Названия по порядку: порядок групп на «Сейчас», в тратах и в выгрузке. */
export function categoryNames(categories: readonly CycleCategory[]): string[] {
  return sortCategories(categories).map((category) => category.name)
}

/** Живая категория с таким названием — без учёта регистра. */
export function findCategory(
  categories: readonly CycleCategory[],
  name: string,
): CycleCategory | null {
  return categories.find((category) => !category.deleted && sameName(category.name, name)) ?? null
}

/** Место для новой категории — в конце. */
export function nextCategoryOrder(categories: readonly CycleCategory[]): number {
  return categories.reduce(
    (next, category) => (category.deleted ? next : Math.max(next, category.order + 1)),
    0,
  )
}

/**
 * Группы (кусты) категории с числом позиций — для раздела в «Настройках».
 * «Барьер» и «барьер » — одна группа: переименование и так считает их
 * одной, и две строки в списке соврали бы. Показывается первое написание.
 */
export function categoryGroups(
  items: readonly CycleItem[],
  cat: string,
): { name: string; count: number }[] {
  const groups = new Map<string, { name: string; count: number }>()
  for (const item of items) {
    const group = item.group?.trim()
    if (item.deleted || !group || !sameName(item.cat, cat)) continue
    const known = groups.get(norm(group))
    if (known) known.count += 1
    else groups.set(norm(group), { name: group, count: 1 })
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

/**
 * Переименование группы целиком, по всем её позициям в категории (Р-59).
 * Группа — строка у позиции, отдельной записи у неё нет (Р-30), так что
 * правятся только позиции. Название уже есть у другой группы этой
 * категории — позиции переходят в неё, с её написанием.
 */
export function renameGroupPlan(
  items: readonly CycleItem[],
  cat: string,
  from: string,
  to: string,
): CycleItem[] {
  const clean = to.trim()
  if (!clean) return []

  const inCat = items.filter((item) => !item.deleted && sameName(item.cat, cat))
  const existing = inCat.find(
    (item) => item.group && sameName(item.group, clean) && !sameName(item.group, from),
  )?.group
  const target = existing?.trim() ?? clean

  return inCat
    .filter((item) => item.group !== undefined && sameName(item.group, from) && item.group !== target)
    .map((item) => ({ ...item, group: target }))
}

/** Что записать: категории и позиции, которые правка затронула. */
export type CategoryPlan = { categories: CycleCategory[]; items: CycleItem[] }

/**
 * Переименование (Р-59): правится запись категории и все позиции
 * с прежним названием — они хранят его строкой.
 *
 * Новое название уже занято другой категорией — это слияние: позиции
 * переезжают в неё, эта уходит надгробием. Null — переименовывать нечего.
 */
export function renamePlan(
  categories: readonly CycleCategory[],
  items: readonly CycleItem[],
  id: string,
  name: string,
): (CategoryPlan & { merged: boolean }) | null {
  const clean = name.trim()
  const current = categories.find((category) => category.id === id && !category.deleted)
  if (!current || !clean) return null

  const other = categories.find(
    (category) => !category.deleted && category.id !== id && sameName(category.name, clean),
  )
  if (!other && current.name === clean) return null

  const target = other ? other.name : clean
  const moved = items
    .filter((item) => sameName(item.cat, current.name) && item.cat !== target)
    .map((item) => ({ ...item, cat: target }))

  return {
    categories: [other ? { ...current, deleted: true } : { ...current, name: clean }],
    items: moved,
    merged: other !== undefined,
  }
}

/**
 * Удаление (Р-59): пустая категория уходит надгробием, с позициями —
 * только вместе с переносом позиций в другую. Молча позиции не пропадают.
 * Null — удалить нельзя: позиции есть, а переносить некуда.
 */
export function removePlan(
  categories: readonly CycleCategory[],
  items: readonly CycleItem[],
  id: string,
  moveTo: string | null,
): CategoryPlan | null {
  const current = categories.find((category) => category.id === id && !category.deleted)
  if (!current) return null

  const tomb = { ...current, deleted: true }
  const inside = items.filter((item) => sameName(item.cat, current.name))
  if (!inside.some((item) => !item.deleted)) return { categories: [tomb], items: [] }

  const target = categories.find(
    (category) => category.id === moveTo && category.id !== id && !category.deleted,
  )
  if (!target) return null
  return { categories: [tomb], items: inside.map((item) => ({ ...item, cat: target.name })) }
}

/**
 * Сдвиг на одно место вверх или вниз. Порядок перенумеровывается целиком —
 * так он не зависит от старых дыр и совпадений. Отдаёт только те
 * категории, у которых место изменилось.
 */
export function movePlan(
  categories: readonly CycleCategory[],
  id: string,
  delta: -1 | 1,
): CycleCategory[] {
  const list = sortCategories(categories)
  const from = list.findIndex((category) => category.id === id)
  const moving = list[from]
  const other = list[from + delta]
  if (from === -1 || !moving || !other) return []

  const reordered = [...list]
  reordered[from] = other
  reordered[from + delta] = moving

  const before = new Map(list.map((category) => [category.id, category.order]))
  return reordered
    .map((category, order) => ({ ...category, order }))
    .filter((category) => before.get(category.id) !== category.order)
}

// ─── Траты ─────────────────────────────────────────────────────────────────

/**
 * Сколько потрачено и из скольких отметок это сложено.
 *
 * Три числа, а не одно, и это главное в Р-36 с уточнением: сумма без числа
 * отметок читается как «столько потрачено всего», хотя цена стоит у четырёх
 * отметок из тридцати трёх. С обоими числами то же значение становится
 * правдой — «6 118 ₽ за 4 отметки из 33» — и заодно видно, сколько ещё
 * не заполнено.
 *
 * Стоимости владения в месяц здесь нет намеренно: она делит сумму на
 * интервал, который по Р-27 выводится только с трёх промежутков и есть
 * у одной позиции из девятнадцати.
 */
export type Spent = {
  /** Сумма проставленных цен. */
  sum: number
  /** Отметок, у которых цена есть. */
  priced: number
  /** Отметок всего. Показывает, насколько сумма неполная. */
  marks: number
}

const NOTHING: Spent = { sum: 0, priced: 0, marks: 0 }

/**
 * Цена отметки, если она годная.
 *
 * Отрицательная и нечисловая отбрасываются молча: они могут приехать из
 * файла или из чужой версии приложения, и одна кривая цена не должна
 * ломать сумму по всей категории. Ноль — годная цена: замена по гарантии
 * стоила нисколько, и это тоже факт.
 */
export function priceOf(event: CycleEvent): number | null {
  const price = event.price
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null
  return price
}

/** Траты по списку отметок. Удалённые не считаются. */
export function spent(events: CycleEvent[]): Spent {
  let sum = 0
  let priced = 0
  let marks = 0

  for (const event of events) {
    if (event.deleted) continue
    marks += 1
    const price = priceOf(event)
    if (price === null) continue
    sum += price
    priced += 1
  }

  // Копейки складываются с погрешностью двоичной дроби: 0.1 + 0.2 даёт
  // 0.30000000000000004. На экране это вылезло бы хвостом из нулей.
  return { sum: Math.round(sum * 100) / 100, priced, marks }
}

function plus(a: Spent, b: Spent): Spent {
  return {
    sum: Math.round((a.sum + b.sum) * 100) / 100,
    priced: a.priced + b.priced,
    marks: a.marks + b.marks,
  }
}

export type SpentItem = { item: CycleItem; spent: Spent }
export type SpentUnit = { group: string | null; items: SpentItem[]; spent: Spent }
export type SpentCat = { cat: string; units: SpentUnit[]; spent: Spent }

/**
 * Три уровня сложения: категория → куст → позиция (Р-36).
 *
 * Куст здесь главный уровень: «Барьер Эксперт» — это две позиции, и вопрос
 * «сколько стоит этот фильтр» осмыслен на кусте, а не на отдельной стадии.
 *
 * В списки попадает только то, где цена проставлена хоть раз, — иначе
 * экран трат заполнен позициями с нулём. Но в суммы отметки без цены
 * входят числом `marks`: именно оно показывает, чего не хватает.
 *
 * Архивные позиции считаются: деньги на них потрачены, и убирать их из
 * суммы значило бы уменьшать её при уборке экрана.
 */
export function spendTree(
  items: CycleItem[],
  events: CycleEvent[],
  order: readonly string[] = [],
): SpentCat[] {
  const byItem = new Map<string, CycleEvent[]>()
  for (const event of events) {
    if (event.deleted) continue
    const list = byItem.get(event.itemId)
    if (list) list.push(event)
    else byItem.set(event.itemId, [event])
  }

  const cats = new Map<string, Map<string, SpentUnit>>()

  for (const item of items) {
    if (item.deleted) continue
    const own = spent(byItem.get(item.id) ?? [])
    if (own.marks === 0) continue

    const cat = cats.get(item.cat) ?? new Map<string, SpentUnit>()
    cats.set(item.cat, cat)

    // Одиночные позиции не сливаются в общий куст: ключ у каждой свой.
    const group = item.group?.trim() || null
    const key = group ?? `\x00${item.id}`
    const unit = cat.get(key) ?? { group, items: [], spent: NOTHING }
    if (own.priced > 0) unit.items.push({ item, spent: own })
    unit.spent = plus(unit.spent, own)
    cat.set(key, unit)
  }

  const rank = (cat: string) => {
    const index = order.indexOf(cat)
    return index === -1 ? order.length : index
  }

  return [...cats.entries()]
    .map(([cat, units]) => ({
      cat,
      units: [...units.values()]
        .filter((unit) => unit.spent.priced > 0)
        .sort((a, b) => b.spent.sum - a.spent.sum),
      spent: [...units.values()].map((unit) => unit.spent).reduce(plus, NOTHING),
    }))
    .filter((cat) => cat.spent.priced > 0)
    .sort((a, b) => rank(a.cat) - rank(b.cat) || a.cat.localeCompare(b.cat, 'ru'))
}

/** Итог по всему экрану трат. */
export function totalSpent(cats: SpentCat[]): Spent {
  return cats.reduce((all, cat) => plus(all, cat.spent), NOTHING)
}

// ─── Быстрые кнопки ────────────────────────────────────────────────────────

/**
 * Одна отметка в заготовке шаблона: какая позиция и почём (Р-49).
 *
 * Шаблон вида `cycle` — кнопка, которая отмечает сегодня одну или несколько
 * позиций разом. Несколько — ради «включающего обслуживания»: полная замена
 * «Барьера» меняет и вторую стадию, ТО меняет и масло. Одна кнопка ставит
 * обе отметки, и связь между позициями в модели не нужна.
 */
export type TemplateMark = { itemId: string; price?: number }

/**
 * Отметки из заготовки шаблона.
 *
 * Заготовка в модели — `Record<string, unknown>`, и приезжает она из
 * синхронизации: форму никто не гарантирует. Кривое отбрасывается поштучно,
 * а не роняет кнопку целиком — тем же правилом, что у кривой цены отметки.
 * Повтор позиции схлопывается: две отметки одной позиции в один день —
 * это одна отметка (см. `markDates`).
 */
export function templateMarks(preset: Record<string, unknown>): TemplateMark[] {
  const raw = preset.marks
  if (!Array.isArray(raw)) return []

  const seen = new Set<string>()
  const marks: TemplateMark[] = []
  for (const each of raw) {
    if (typeof each !== 'object' || each === null) continue
    const { itemId, price } = each as { itemId?: unknown; price?: unknown }
    if (typeof itemId !== 'string' || !itemId || seen.has(itemId)) continue
    seen.add(itemId)
    const good = typeof price === 'number' && Number.isFinite(price) && price >= 0
    marks.push(good ? { itemId, price } : { itemId })
  }
  return marks
}

/** Обратно: отметки → заготовка для записи в `Template.preset`. */
export function cyclePreset(marks: readonly TemplateMark[]): Record<string, unknown> {
  return { marks: marks.map((mark) => ({ ...mark })) }
}

/** Живые шаблоны циклов в порядке показа. Шаблоны других видов не трогаем. */
export function cycleTemplates(templates: readonly Template[]): Template[] {
  return templates
    .filter((template) => !template.deleted && template.kind === 'cycle')
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}

/** Порядковый номер для нового шаблона: в конец ряда. */
export function nextOrder(templates: readonly Template[]): number {
  return templates.reduce((max, template) => Math.max(max, template.order), -1) + 1
}

export type TemplateState = {
  template: Template
  /**
   * Отметки, чьи позиции существуют. Удалённая позиция из кнопки выпадает:
   * отметить её нельзя, а воскрешать надгробие отметкой — тем более.
   */
  marks: { item: CycleItem; price: number | null }[]
  /** Все позиции кнопки уже отмечены сегодня — повторный тап их снимет. */
  doneToday: boolean
}

/**
 * Состояние кнопки на день `now`.
 *
 * «Отмечено сегодня» — только когда отмечены все позиции. Если отмечена одна
 * из двух, тап доставит вторую, а не снимет первую: кнопка обещает «сделай
 * всё», и доделать — это то, чего от неё ждут.
 */
export function templateState(
  template: Template,
  items: readonly CycleItem[],
  events: readonly CycleEvent[],
  now: DateStr = today(),
): TemplateState {
  const byId = new Map(items.filter((item) => !item.deleted).map((item) => [item.id, item]))
  const marks = templateMarks(template.preset).flatMap((mark) => {
    const item = byId.get(mark.itemId)
    return item ? [{ item, price: mark.price ?? null }] : []
  })

  const markedToday = new Set(
    events.filter((event) => !event.deleted && event.date === now).map((event) => event.itemId),
  )
  const doneToday = marks.length > 0 && marks.every((mark) => markedToday.has(mark.item.id))

  return { template, marks, doneToday }
}

/**
 * Последняя цена позиции — по дате отметки, а не по времени правки.
 *
 * Кнопку заводят с позиции, и цена в неё берётся отсюда: «Стрижка · 700 ₽»
 * получается сама, без отдельного поля. Нет ни одной цены — null, и кнопка
 * отмечает без цены, как обычный тап.
 */
export function lastPrice(events: readonly CycleEvent[], itemId: string): number | null {
  const priced = events
    .filter((event) => event.itemId === itemId && !event.deleted && isDateStr(event.date))
    .filter((event) => priceOf(event) !== null)
    .sort((a, b) => b.date.localeCompare(a.date))
  const latest = priced[0]
  return latest === undefined ? null : priceOf(latest)
}
