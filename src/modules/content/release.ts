/**
 * Когда выходит: день новой серии или премьеры (Р-109).
 *
 * Чистые функции, как в `content.ts`: сегодняшний день подаётся снаружи,
 * русских строк здесь нет — слова в `labels.ts`.
 *
 * Хранится введённое, а не ближайшая серия: `date` стоит на месте, а какая
 * серия следующая, считается от неё и от сегодня. Иначе запись правилась бы
 * сама каждую неделю и на каждом устройстве.
 */

import {
  addDays,
  daysBetween,
  isDateOrMonth,
  isMonthStr,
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

// ─── Что сейчас ────────────────────────────────────────────────────────────

export type ReleaseState =
  /** Впереди или сегодня. `cameYesterday` — предыдущая серия вышла вчера. */
  | { kind: 'ahead'; date: DateStr; weekly: boolean; cameYesterday: boolean }
  /** Месяц без дня, ещё не кончился. */
  | { kind: 'month'; month: MonthStr }
  /** Вышла столько дней назад — одна дата или последняя серия. */
  | { kind: 'out'; days: number }
  /** Число серий не задано, а сезон прошёл. */
  | { kind: 'over' }

/** Что сказать о выходе в этот день. Null — нечего: нет поля, закончена, давно вышла. */
export function releaseState(entry: ContentEntry, day: DateStr): ReleaseState | null {
  if (entry.deleted || !awaitsRelease(entry)) return null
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
  return recent(passed - WEEK * (total - 1))
}

function recent(days: number): ReleaseState | null {
  return days <= RECENT_DAYS ? { kind: 'out', days } : null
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
