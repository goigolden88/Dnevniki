/**
 * Разбор «к просмотру» (Р-112): кого спросить и в каком порядке.
 *
 * Чистые функции, как в `content.ts`: день подаётся снаружи, слова — в
 * `labels.ts`. Ничего не хранится: «Жду» — правка без изменений, и по
 * `updatedAt` очередь одна и та же на всех устройствах.
 */

import { daysBetween, toDateStr, type DateStr } from '../../shared/core/dates.ts'
import { ulidTime } from '../../shared/core/id.ts'
import type { ContentEntry } from '../../app/model.ts'
import { titlesOf } from './content.ts'
import { aheadDay, type Dates } from './release.ts'

/** Сколько дней новую запись не спрашивать. Повторов это не касается. */
export const TRIAGE_NEW_DAYS = 14

/** Сколько дней молчать после «Жду» и любой другой правки. */
export const TRIAGE_WAIT_DAYS = 90

/** Правка не позже этого после добавления — ещё само добавление. */
const ADDING_MS = 60_000

// ─── Повторы ───────────────────────────────────────────────────────────────

/** Названия записи вместе с типом: книга и фильм «Дюна» — не повтор. */
function keysOf(entry: ContentEntry): string[] {
  return [...new Set(titlesOf(entry).filter(Boolean))].map((title) => `${entry.type} ${title}`)
}

/**
 * Другие живые записи того же типа с тем же названием — русским или
 * оригинальным, в любом из двух полей. Подсказка, а не приговор: у второго
 * сезона оригинальное название бывает тем же.
 */
export function repeatsOf(entries: readonly ContentEntry[], entry: ContentEntry): ContentEntry[] {
  const keys = keysOf(entry)
  return entries.filter(
    (each) => !each.deleted && each.id !== entry.id && keysOf(each).some((key) => keys.includes(key)),
  )
}

// ─── Очередь ───────────────────────────────────────────────────────────────

/** С какого времени запись в списке. Номер не читается — с последней правки. */
function listedAt(entry: ContentEntry): number {
  return ulidTime(entry.id) ?? Date.parse(entry.updatedAt)
}

/** Не тронута ли запись с добавления. Время не читается — считается нетронутой. */
function isUntouched(entry: ContentEntry): boolean {
  const added = ulidTime(entry.id)
  const edited = Date.parse(entry.updatedAt)
  return added === null || Number.isNaN(edited) || edited <= added + ADDING_MS
}

/** Прошло ли столько дней. Время не читается — прошло: спросить не вредно. */
function passed(since: number, day: DateStr, days: number): boolean {
  return Number.isNaN(since) || daysBetween(toDateStr(new Date(since)), day) >= days
}

/**
 * Кого показать в разборе и в каком порядке: повторы, затем остальные; внутри
 * обеих частей — кто дольше в списке.
 *
 * Тронутая запись — «Жду», «Вернуть» или правка руками — молчит
 * `TRIAGE_WAIT_DAYS` дней, повтор тоже. Нетронутый повтор идёт сразу,
 * остальные — через `TRIAGE_NEW_DAYS`. Кто ждёт своей даты выхода, не
 * спрашивается, пока она впереди.
 */
export function triageQueue(entries: readonly ContentEntry[], day: DateStr, dates?: Dates): ContentEntry[] {
  // Сколько живых записей под каждым названием: сравнивать всех со всеми дорого.
  const counts = new Map<string, number>()
  for (const entry of entries) {
    if (entry.deleted) continue
    for (const key of keysOf(entry)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  const asked: { entry: ContentEntry; repeat: boolean; since: number }[] = []
  for (const entry of entries) {
    if (entry.deleted || entry.status !== 'planned' || aheadDay(entry, day, dates) !== null) continue
    const repeat = keysOf(entry).some((key) => (counts.get(key) ?? 0) > 1)
    const since = listedAt(entry)
    const due = isUntouched(entry)
      ? repeat || passed(since, day, TRIAGE_NEW_DAYS)
      : passed(Date.parse(entry.updatedAt), day, TRIAGE_WAIT_DAYS)
    if (due) asked.push({ entry, repeat, since: Number.isNaN(since) ? Infinity : since })
  }

  return asked
    .sort(
      (a, b) =>
        Number(b.repeat) - Number(a.repeat) ||
        (a.since === b.since ? 0 : a.since - b.since) ||
        a.entry.title.localeCompare(b.entry.title, 'ru') ||
        a.entry.id.localeCompare(b.entry.id),
    )
    .map(({ entry }) => entry)
}
