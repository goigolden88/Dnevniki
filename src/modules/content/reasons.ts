/**
 * «Что посмотреть» с причиной (Р-108): какие записи «к просмотру» предложить
 * и почему — та же серия, любимый тип, дольше всех ждёт.
 *
 * Чистые функции: день подаётся снаружи, ничего не хранится — предложения
 * каждый раз считаются заново из того, что уже записано. Слов здесь нет,
 * они в `labels.ts` (`reasonText`). Случайные три — `suggestPlanned`
 * в `content.ts`, эти правила их не касаются.
 */

import { daysBetween, type DateStr } from '../../shared/core/dates.ts'
import { normalize } from '../../shared/core/feed.ts'
import type { ContentEntry } from '../../app/model.ts'
import { addedOn, isFinished, scoreOf, startedOn, startOf, type EntryType } from './content.ts'
import { isUnreleased, upcoming, type Dates } from './release.ts'

/** С какой оценки последней записи серии предлагать следующую. */
export const LIKED_FROM = 8

/** Ниже какой оценки последней записи серию не предлагать вовсе. */
export const DISLIKED_BELOW = 6

/** Сколько оценок нужно и у типа, и у остальных вместе, чтобы их сравнивать. */
export const TYPE_MIN_SCORES = 5

/** На сколько средняя типа должна быть выше остальных. */
export const TYPE_MIN_LEAD = 0.5

/** Сколько дней в списке — уже «ждёт». */
export const WAITS_FROM_DAYS = 30

export type Reason =
  /** `last` — последняя законченная запись серии, `score` — её оценка. */
  | { kind: 'series'; last: ContentEntry; score: number }
  /** Средние не округлены: округляет подпись. */
  | { kind: 'type'; type: EntryType; lead: TypeLead }
  /** `since` — день, когда запись внесли. */
  | { kind: 'waits'; since: DateStr }

export type Offer = { entry: ContentEntry; reason: Reason }

// ─── Случайность от дня ────────────────────────────────────────────────────

/**
 * Генератор `[0, 1)` от дня расчёта: тот же день — та же последовательность.
 * Срез обязан быть побайтно одинаковым у двух устройств в один день (Я-16
 * «FamilyCore»), так что `Math.random` там нельзя. Строка дня — в число
 * хешем FNV-1a, дальше — mulberry32. Предложениям с причиной строка — день
 * вместе с номером записи (`pickOfDay`).
 */
export function dayRandom(day: string): () => number {
  let state = 0x811c9dc5
  for (let i = 0; i < day.length; i += 1) {
    state = Math.imul(state ^ day.charCodeAt(i), 0x01000193)
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Одна из подходящих: случайная, но на весь день одна и та же.
 *
 * Жребий у каждой записи свой, от дня и её номера, а не место в списке:
 * порядок чтения базы на выбор не влияет, а внесённая или начатая днём
 * другая запись почти никогда не меняет уже показанную.
 */
function pickOfDay(pool: readonly ContentEntry[], day: DateStr): ContentEntry | null {
  let best: { entry: ContentEntry; lot: number } | null = null
  for (const entry of pool) {
    const lot = dayRandom(`${day} ${entry.id}`)()
    if (best === null || lot < best.lot || (lot === best.lot && entry.id < best.entry.id)) best = { entry, lot }
  }
  return best?.entry ?? null
}

// ─── Серия ─────────────────────────────────────────────────────────────────

/** Осталось короче — сравнивается название целиком: «1984», «Мы 2». */
const SERIES_MIN_LENGTH = 3

const ROMAN = '(?=[ivx])x{0,3}(?:ix|iv|v?i{0,3})'
const ORDINAL = '(?:перв|втор|трет|четверт|пят|шест|седьм|восьм|девят|десят)(?:ый|ой|ий|ая|ья)'
const NUMBER = `(?:\\d+(?:-?(?:ый|ой|ий|ая|ья|й|я))?|${ROMAN}|${ORDINAL})`
/** Хвост — отдельное слово: «Форсаж 5», но не «Ми6». `\b` кириллицу не знает. */
const BEFORE = '(^|[^\\p{L}\\p{N}])'

const TAILS = [
  new RegExp(`${BEFORE}(?:сезон|часть)\\s+${NUMBER}$`, 'u'),
  new RegExp(`${BEFORE}${NUMBER}\\s+(?:сезон|часть)$`, 'u'),
  new RegExp(`${BEFORE}(?:\\d+|${ROMAN})$`, 'u'),
]

/**
 * Название без хвоста — по нему узнаётся серия: без части после двоеточия,
 * без «сезон 2», «2 сезон», «часть вторая», цифры или римского числа в конце.
 *
 * Хвосты снимаются, пока снимаются: «Битва 2 сезон, часть 2» — это «Битва».
 * Осталось меньше `SERIES_MIN_LENGTH` знаков — название целиком: у «1984»
 * цифра и есть название.
 */
export function seriesKey(title: string): string {
  const whole = normalize(title)
  let left = trimEdge(whole.split(':', 1)[0] ?? '')
  for (;;) {
    const shorter = TAILS.reduce((text, tail) => trimEdge(text.replace(tail, '$1')), left)
    if (shorter === left) break
    left = shorter
  }
  return left.length < SERIES_MIN_LENGTH ? whole : left
}

/** Запятая, тире или скобка, которые остались от снятого хвоста. */
function trimEdge(text: string): string {
  return text.replace(/[\s.,;()[\]–—-]+$/, '')
}

/** Тип и название серии вместе: книга и фильм «Дюна» — разные серии. Пусто — названия нет. */
function seriesOf(entry: ContentEntry): string {
  const key = seriesKey(entry.title)
  return key && `${entry.type} ${key}`
}

/**
 * Позже ли начата `a`, чем `b`. Начаты одинаково — месяц без дня это обычное
 * дело (Р-25) — решают окончание, потом название: «2 сезон» после первого.
 */
function isLater(a: ContentEntry, b: ContentEntry): boolean {
  const order =
    (startOf(a) ?? '').localeCompare(startOf(b) ?? '') ||
    (a.end ?? '').localeCompare(b.end ?? '') ||
    a.title.localeCompare(b.title, 'ru', { numeric: true }) ||
    a.id.localeCompare(b.id)
  return order > 0
}

/** Последняя по началу законченная запись каждой серии. */
function lastOfSeries(entries: readonly ContentEntry[]): Map<string, ContentEntry> {
  const last = new Map<string, ContentEntry>()
  for (const entry of entries) {
    const key = isFinished(entry) ? seriesOf(entry) : ''
    if (!key) continue
    const known = last.get(key)
    if (known === undefined || isLater(entry, known)) last.set(key, entry)
  }
  return last
}

/** Серию бросили или последнюю оценили низко: продолжение не предлагается никак. */
function isDisliked(last: ContentEntry | undefined): boolean {
  if (last === undefined) return false
  const score = scoreOf(last)
  return last.status === 'dropped' || (score !== null && score < DISLIKED_BELOW)
}

// ─── Любимый тип ───────────────────────────────────────────────────────────

export type TypeLead = {
  /** Средняя оценка типа и сколько оценок в ней (Р-38). */
  own: number
  ownCount: number
  /** То же у всех остальных типов вместе. */
  rest: number
  restCount: number
}

/**
 * На сколько тип любимее остальных. Null — оценок мало или разница невелика.
 *
 * Оценки — те же, что в «Итогах» за всё время: у живых записей с читаемой
 * датой начала, иначе числа на одном экране разошлись бы.
 */
export function typeLead(entries: readonly ContentEntry[], type: EntryType): TypeLead | null {
  const own = { sum: 0, count: 0 }
  const rest = { sum: 0, count: 0 }
  for (const entry of entries) {
    const score = scoreOf(entry)
    if (entry.deleted || score === null || startedOn(entry) === null) continue
    const side = entry.type === type ? own : rest
    side.sum += score
    side.count += 1
  }
  if (own.count < TYPE_MIN_SCORES || rest.count < TYPE_MIN_SCORES) return null

  const lead = { own: own.sum / own.count, ownCount: own.count, rest: rest.sum / rest.count, restCount: rest.count }
  // Дробные складываются неточно: 7,4 против 6,9 вышло бы чуть меньше половины балла.
  return lead.own - lead.rest >= TYPE_MIN_LEAD - 1e-9 ? lead : null
}

// ─── Предложения ───────────────────────────────────────────────────────────

/** Кто дольше всех в списке: все, внесённые в самый ранний день. */
function longestWaiting(
  pool: readonly ContentEntry[],
  day: DateStr,
): { entries: ContentEntry[]; since: DateStr } | null {
  let found: { entries: ContentEntry[]; since: DateStr } | null = null
  for (const entry of pool) {
    const since = addedOn(entry)
    if (since === null || daysBetween(since, day) < WAITS_FROM_DAYS) continue
    if (found === null || since < found.since) found = { entries: [entry], since }
    else if (since === found.since) found.entries.push(entry)
  }
  return found
}

/**
 * До трёх записей «к просмотру» — по одной на причину, в порядке причин:
 * та же серия, любимый тип, дольше всех ждёт. Для причины никого нет —
 * записей меньше; одна запись дважды не предлагается.
 *
 * `type` сужает, из кого выбирать, а не то, с чем сравнивать: у фильмов на
 * вечер серия и средние — по всем записям. Так же и не вышедшее (Р-115):
 * его не предлагают. `dates` — найденные даты выхода.
 */
export function suggestByReason(
  entries: readonly ContentEntry[],
  day: DateStr,
  type: EntryType | null = null,
  dates?: Dates,
): Offer[] {
  const live = entries.filter((entry) => !entry.deleted)
  const last = lastOfSeries(live)
  const lastOf = (entry: ContentEntry) => last.get(seriesOf(entry))

  let pool = live.filter(
    (entry) =>
      entry.status === 'planned' &&
      (type === null || entry.type === type) &&
      !isDisliked(lastOf(entry)) &&
      !isUnreleased(entry, day, dates),
  )
  const offers: Offer[] = []
  const offer = (fit: readonly ContentEntry[], reasonOf: (entry: ContentEntry) => Reason | null) => {
    const entry = pickOfDay(fit, day)
    const reason = entry && reasonOf(entry)
    if (!entry || !reason) return
    offers.push({ entry, reason })
    pool = pool.filter((each) => each !== entry)
  }

  const series = (entry: ContentEntry): Reason | null => {
    const before = lastOf(entry)
    const score = before === undefined || before.status !== 'done' ? null : scoreOf(before)
    return before === undefined || score === null || score < LIKED_FROM ? null : { kind: 'series', last: before, score }
  }
  offer(pool.filter((entry) => series(entry) !== null), series)

  const leads = new Map([...new Set(pool.map((entry) => entry.type))].map((each) => [each, typeLead(live, each)]))
  const favourite = (entry: ContentEntry): Reason | null => {
    const lead = leads.get(entry.type) ?? null
    return lead === null ? null : { kind: 'type', type: entry.type, lead }
  }
  offer(pool.filter((entry) => favourite(entry) !== null), favourite)

  const waiting = longestWaiting(pool, day)
  if (waiting !== null) offer(waiting.entries, () => ({ kind: 'waits', since: waiting.since }))

  return offers
}

/**
 * Одна запись для «Сейчас»: первая из предложенных, кроме тех, что уже стоят
 * там в «Выходит» (Р-115). Null — предложить некого.
 *
 * Убираются только «к просмотру»: просмотренное из «Выходит» — новый сезон —
 * остаётся, по нему считаются причины.
 */
export function suggestForToday(entries: readonly ContentEntry[], day: DateStr, dates?: Dates): Offer | null {
  const shown = new Set(upcoming(entries, day, dates).map((each) => each.entry))
  const rest = entries.filter((entry) => entry.status !== 'planned' || !shown.has(entry))
  return suggestByReason(rest, day, null, dates)[0] ?? null
}
