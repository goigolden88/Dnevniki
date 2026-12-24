/**
 * Когда выходит: день новой серии или премьеры (Р-109).
 *
 * Чистые функции, как в `content.ts`: сегодняшний день подаётся снаружи,
 * русских строк здесь нет — слова в `labels.ts`.
 *
 * Хранится введённое, а не ближайшая серия: `date` стоит на месте, а какая
 * серия следующая, считается от неё и от сегодня. Иначе запись правилась бы
 * сама каждую неделю и на каждом устройстве.
 *
 * Найденные даты (Р-111) подаются рядом с записью, а не лежат в ней: `Dates`
 * собирает `found.ts`. Расчёт один на оба источника, введённое руками главнее.
 */

import {
  addDays,
  daysBetween,
  isDateOrMonth,
  isDateStr,
  isMonthStr,
  lastDayOf,
  weekStart,
  type DateStr,
  type MonthStr,
} from '../../shared/core/dates.ts'
import type { ContentEntry } from '../../app/model.ts'

export type Release = NonNullable<ContentEntry['release']>

const WEEK = 7

/** Сколько недель живёт расписание без числа серий: сезон. */
export const SEASON_WEEKS = 13

/** Сколько дней после выхода об этом ещё говорится. */
export const RECENT_DAYS = 7

/** У кого спрашивается и показывается: у законченного выхода не ждут. */
export function awaitsRelease(entry: Pick<ContentEntry, 'status'>): boolean {
  return entry.status === 'active' || entry.status === 'planned'
}

/** Годное число серий: целое от одной. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

/**
 * Расписание записи, если оно читается. Кривое — из файла, поправленного
 * руками, — то же, что никакого: null.
 */
export function releaseOf(entry: Pick<ContentEntry, 'release'>): Release | null {
  const value: unknown = entry.release
  if (typeof value !== 'object' || value === null) return null

  const { date, weekly, count } = value as Record<string, unknown>
  if (typeof date !== 'string' || !isDateOrMonth(date)) return null
  if (weekly !== undefined && (weekly !== true || isMonthStr(date))) return null
  if (count !== undefined && !isCount(count)) return null
  return {
    date,
    ...(weekly === true ? { weekly } : {}),
    ...(count === undefined ? {} : { count }),
  }
}

/** Запись с новым расписанием; null — без него. Остальные поля — как были. */
export function withRelease(entry: ContentEntry, release: Release | null): ContentEntry {
  const next: ContentEntry = { ...entry }
  if (release === null) delete next.release
  else next.release = release
  return next
}

// ─── Найденные даты (Р-111) ────────────────────────────────────────────────

/**
 * Серия с известным днём. Номера база знает не всегда. `began` — день первой
 * серии того же сезона: есть у второй и дальше, когда начало замечено.
 */
export type FoundEpisode = { day: DateStr; season: number | null; number: number | null; began?: DateStr }

/** Найденные серии по `id` записи: прошлая и ближайшая. */
export type Dates = ReadonlyMap<string, readonly FoundEpisode[]>

const NO_DATES: Dates = new Map()

// ─── Что сейчас ────────────────────────────────────────────────────────────

export type ReleaseState =
  /**
   * Впереди или сегодня. `cameYesterday` — предыдущая серия вышла вчера.
   * `episode` — какая серия: есть, когда день найден, а не введён.
   */
  | { kind: 'ahead'; date: DateStr; weekly: boolean; cameYesterday: boolean; episode?: FoundEpisode }
  /** Месяц без дня, ещё не кончился. */
  | { kind: 'month'; month: MonthStr }
  /**
   * Вышла столько дней назад — одна дата или последняя серия. `whole` — у «к
   * просмотру» вышел весь сезон (Р-120): число серий названо, а не угадано.
   */
  | { kind: 'out'; days: number; episode?: FoundEpisode; whole?: true }
  /** Число серий не задано, а сезон прошёл. */
  | { kind: 'over' }

/**
 * Что сказать о выходе в этот день. Null — нечего: дня никто не знает или
 * вышло давно.
 *
 * Введённое руками главнее найденного, пока ему есть что сказать: прошедшая
 * дата и кончившееся расписание найденного не заслоняют.
 */
export function releaseState(
  entry: ContentEntry,
  day: DateStr,
  dates: Dates = NO_DATES,
): ReleaseState | null {
  if (entry.deleted) return null
  const own = ownState(entry, day)
  if (own !== null && own.kind !== 'over') return own
  return foundState(dates.get(entry.id) ?? [], day) ?? own
}

/** Найден ли день, о котором речь, — тогда под ним называется источник. */
export function isFound(state: ReleaseState | null): boolean {
  return state !== null && 'episode' in state
}

function foundState(episodes: readonly FoundEpisode[], day: DateStr): ReleaseState | null {
  const byDay = [...episodes].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  const next = byDay.find((each) => each.day >= day)
  const last = byDay.filter((each) => each.day < day).at(-1)
  const passed = last === undefined ? Infinity : daysBetween(last.day, day)
  if (next !== undefined) {
    return { kind: 'ahead', date: next.day, weekly: true, cameYesterday: passed === 1, episode: next }
  }
  return last !== undefined && passed <= RECENT_DAYS ? { kind: 'out', days: passed, episode: last } : null
}

/** То же по введённому руками. */
function ownState(entry: ContentEntry, day: DateStr): ReleaseState | null {
  if (!awaitsRelease(entry)) return null
  const release = releaseOf(entry)
  if (release === null) return null

  const { date, count } = release
  // Месяц прошёл — вышло ли, неизвестно: дня никто не называл (Р-25).
  if (isMonthStr(date)) return date >= day.slice(0, 7) ? { kind: 'month', month: date } : null

  const weekly = release.weekly === true
  const passed = daysBetween(date, day)
  if (passed <= 0) return { kind: 'ahead', date, weekly, cameYesterday: false }
  if (!weekly) return recent(passed)

  const weeks = Math.floor(passed / WEEK)
  const into = passed % WEEK
  const total = count ?? SEASON_WEEKS
  if (weeks < total && into === 0) return { kind: 'ahead', date: day, weekly, cameYesterday: false }
  if (weeks + 1 < total) {
    return { kind: 'ahead', date: addDays(day, WEEK - into), weekly, cameYesterday: into === 1 }
  }
  if (count === undefined && weeks >= total) return { kind: 'over' }
  const last = recent(passed - WEEK * (total - 1))
  const whole = entry.status === 'planned' && count !== undefined
  return last !== null && whole ? { ...last, whole } : last
}

function recent(days: number): Extract<ReleaseState, { kind: 'out' }> | null {
  return days <= RECENT_DAYS ? { kind: 'out', days } : null
}

/**
 * День ближайшей серии или премьеры впереди, сегодняшняя — тоже. Месяц без
 * дня — его последним днём (Р-25). Null — впереди ничего нет.
 */
export function aheadDay(entry: ContentEntry, day: DateStr, dates: Dates = NO_DATES): DateStr | null {
  const state = releaseState(entry, day, dates)
  if (state?.kind === 'ahead') return state.date
  return state?.kind === 'month' ? lastDayOf(state.month) : null
}

/**
 * Ещё не вышло (Р-115): первая серия или премьера впереди — смотреть нечего.
 * Выходит сегодня — уже можно; у месяца день не объявлен, и ждут его конца.
 *
 * Не по `releaseState`: у недельного он называет следующую серию, а здесь
 * решает первая. Введённое руками главнее и прошедшее: человек назвал день,
 * и он настал. Из найденного хватает одной вышедшей серии.
 */
export function isUnreleased(entry: ContentEntry, day: DateStr, dates: Dates = NO_DATES): boolean {
  const release = releaseOf(entry)
  if (release !== null) return isMonthStr(release.date) ? release.date >= day.slice(0, 7) : release.date > day
  const found = dates.get(entry.id) ?? []
  return found.length > 0 && found.every((each) => each.day > day)
}

/**
 * День последней вышедшей серии, когда впереди ничего не осталось, — от него
 * считается «Ещё смотришь?» (Р-110). Null — выхода не знаем или он ещё идёт.
 * Есть и введённая, и найденная — поздняя из двух.
 */
export function lastReleased(entry: ContentEntry, day: DateStr, dates: Dates = NO_DATES): DateStr | null {
  if (entry.deleted || !awaitsRelease(entry) || aheadDay(entry, day, dates) !== null) return null
  const found = (dates.get(entry.id) ?? []).map((each) => each.day).filter((each) => each <= day)
  const own = lastOwn(entry)
  return [...found, ...(own === null ? [] : [own])].sort().at(-1) ?? null
}

/** День последней серии по введённому руками. */
function lastOwn(entry: ContentEntry): DateStr | null {
  const release = releaseOf(entry)
  if (release === null) return null
  const { date, weekly, count } = release
  if (isMonthStr(date)) return lastDayOf(date)
  return weekly === true ? addDays(date, WEEK * ((count ?? SEASON_WEEKS) - 1)) : date
}

// ─── «Выходит» на «Сейчас» и порядок «к просмотру» (Р-110) ─────────────────

/** За сколько дней до выхода запись появляется в блоке «Выходит». */
export const UPCOMING_DAYS = 7

/** То же для нового сезона просмотренного (Р-111). */
export const SEASON_AHEAD_DAYS = 30

export type Upcoming = { entry: ContentEntry; state: ReleaseState }

/** Сколько дней между сегодня и выходом. У месяца дня нет — такие в конце. */
function distance(state: ReleaseState, day: DateStr): number {
  if (state.kind === 'ahead') return daysBetween(day, state.date)
  return state.kind === 'out' ? state.days : Infinity
}

/** Показывать ли в блоке: близко, недавно вышла или выходит в этом месяце. */
function isNear(state: ReleaseState, day: DateStr, within: number): boolean {
  switch (state.kind) {
    case 'ahead':
      return daysBetween(day, state.date) <= within
    case 'month':
      return state.month === day.slice(0, 7)
    case 'out':
      return true // Дольше `RECENT_DAYS` это состояние не живёт.
    case 'over':
      return false
  }
}

/**
 * Середина сезона, который копят в «к просмотру» (Р-120): прошло больше
 * недели после первой серии, а последняя ещё не вышла или о ней не известно.
 *
 * У расписания без числа серий конец угадан (`SEASON_WEEKS`), поэтому и то,
 * что выглядит последней серией, — середина. У найденного конца база не
 * называет: нет серий впереди — говорится о вышедшей, как о любой другой.
 */
function isMidSeason(entry: ContentEntry, state: ReleaseState, day: DateStr): boolean {
  if (entry.status !== 'planned' || (state.kind !== 'ahead' && state.kind !== 'out')) return false

  if (state.episode !== undefined) {
    const { number, began } = state.episode
    if (state.kind === 'out' || number === null || number <= 1) return false
    return began === undefined || daysBetween(began, day) > RECENT_DAYS
  }

  const release = releaseOf(entry)
  if (release?.weekly !== true) return false
  const passed = daysBetween(release.date, day)
  if (passed <= RECENT_DAYS) return false
  if (state.kind === 'out') return state.whole !== true
  return release.count === undefined || passed !== WEEK * (release.count - 1)
}

/**
 * Что показать в «Выходит»: «к просмотру», которые выходят на днях или
 * только что вышли, — ближайшая к сегодня сверху. При равном расстоянии
 * предстоящая раньше вышедшей. «Смотрю» не входит: у них строка о выходе
 * уже есть в «Смотрю сейчас». У сезона — только начало и конец, без середины.
 *
 * И просмотренное, у которого скоро новый сезон (Р-111): кого и о чём —
 * решает `datesFor` в `found.ts`, введённой даты у законченного не бывает.
 */
export function upcoming(
  entries: readonly ContentEntry[],
  day: DateStr,
  dates: Dates = NO_DATES,
): Upcoming[] {
  const near: Upcoming[] = []
  for (const entry of entries) {
    if (entry.status !== 'planned' && entry.status !== 'done') continue
    const state = releaseState(entry, day, dates)
    const within = entry.status === 'done' ? SEASON_AHEAD_DAYS : UPCOMING_DAYS
    if (state === null || !isNear(state, day, within) || isMidSeason(entry, state, day)) continue
    near.push({ entry, state })
  }
  return near.sort((a, b) => {
    const first = distance(a.state, day)
    const second = distance(b.state, day)
    if (first !== second) return first < second ? -1 : 1
    if (a.state.kind !== b.state.kind) return a.state.kind === 'ahead' ? -1 : 1
    return byTitle(a.entry, b.entry)
  })
}

/** «К просмотру» в «Записях»: у кого дата впереди — сверху, ближайшая первой, остальные по алфавиту. */
export function sortPlanned(
  entries: readonly ContentEntry[],
  day: DateStr,
  dates: Dates = NO_DATES,
): ContentEntry[] {
  const ahead = new Map(entries.map((entry) => [entry, aheadDay(entry, day, dates)]))
  return [...entries].sort((a, b) => {
    const first = ahead.get(a) ?? null
    const second = ahead.get(b) ?? null
    if (first === second) return byTitle(a, b)
    if (first === null) return 1
    if (second === null) return -1
    return first < second ? -1 : 1
  })
}

function byTitle(a: ContentEntry, b: ContentEntry): number {
  return a.title.localeCompare(b.title, 'ru')
}

// ─── Ввод ──────────────────────────────────────────────────────────────────

/** День недели: 0 — понедельник, 6 — воскресенье. */
export function weekdayOf(day: DateStr): number {
  return daysBetween(weekStart(day), day)
}

/** Ближайший такой день недели, начиная с `day` — он и сам подходит. */
export function nearestWeekday(day: DateStr, weekday: number): DateStr {
  return addDays(day, (weekday - weekdayOf(day) + WEEK) % WEEK)
}

/**
 * Раньше какого дня серии точно нет. Обычно сегодня; названа дата впереди —
 * она: «12 апреля», а потом «по понедельникам» значит с двенадцатого, а не
 * с ближайшего. У недельного — с недели перед его первой серией, чтобы
 * ошибочный день недели можно было тут же поправить на любой другой.
 */
function notBefore(current: Release | null, day: DateStr): DateStr {
  if (current === null) return day
  const { date, weekly } = current
  const known = isMonthStr(date) ? `${date}-01` : weekly ? addDays(date, 1 - WEEK) : date
  return known > day ? known : day
}

/** Сколько серий осталось с сегодняшней. Null — числа нет или вышли все. */
function countLeft(current: Release | null, day: DateStr): number | null {
  if (!current?.weekly || current.count === undefined) return null
  const passed = daysBetween(current.date, day)
  const left = current.count - (passed <= 0 ? 0 : Math.ceil(passed / WEEK))
  return left >= 1 ? left : null
}

/**
 * Расписание после тапа по дню недели: каждую неделю с ближайшего такого
 * дня. `count` считается от `date`, поэтому вместе с ней сдвигается: было
 * двенадцать, пять вышло — осталось семь.
 */
export function weeklyFrom(current: Release | null, weekday: number, day: DateStr): Release {
  const count = countLeft(current, day)
  return {
    date: nearestWeekday(notBefore(current, day), weekday),
    weekly: true,
    ...(count === null ? {} : { count }),
  }
}

/** Недобранный год: поле даты отдаёт «0202», пока набирают «2027». */
const FIRST_YEAR = '1000'

/**
 * Что записать по тапу дня недели, когда в поле даты что-то есть (Р-113).
 *
 * `typed` — набранное и не записанное: undefined — поле не трогали, null —
 * стёрли. Выбран день — отсчёт с него, даже прошедшего: человек назвал первую
 * серию сам. Выбран месяц или дата не читается — 'unwritten', писать нечего:
 * иначе набранное пропало бы молча. Стёрли записанную дату — с неё не
 * считается: на экране её нет.
 */
export function tappedWeekday(
  current: Release | null,
  typed: string | null | undefined,
  weekday: number,
  day: DateStr,
): Release | 'unwritten' {
  const once = current !== null && current.weekly !== true
  if (typed === undefined || (once && typed === current.date)) return weeklyFrom(current, weekday, day)
  if (typed === null) return weeklyFrom(once ? null : current, weekday, day)
  if (!isDateStr(typed) || typed < FIRST_YEAR) return 'unwritten'

  // Названа прошедшая — серии после неё ещё не посчитаны вышедшими.
  const count = countLeft(current, typed < day ? typed : day)
  return {
    date: nearestWeekday(typed, weekday),
    weekly: true,
    ...(count === null ? {} : { count }),
  }
}

/** Недельное расписание с другим числом серий; null — без числа. */
export function withCount(current: Release, count: number | null): Release {
  return { date: current.date, weekly: true, ...(count === null ? {} : { count }) }
}

/**
 * Разбор числа серий: целое от одной, можно со словом — «12 серий». Пустое
 * поле — null, числа нет; остальное — 'bad', записывать нечего.
 */
export function parseCount(text: string): number | null | 'bad' {
  const clean = text.trim()
  if (!clean) return null
  const found = /^(\d+)\s*(?:серия|серии|серий)?$/i.exec(clean)
  const value = found ? Number(found[1]) : 0
  return isCount(value) ? value : 'bad'
}
