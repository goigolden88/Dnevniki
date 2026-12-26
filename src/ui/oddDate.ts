/**
 * Необычная дата — вопрос до записи, а не запрет (Р-129): опечатка в годе
 * подменяет «Сейчас» у измерений и растягивает болезнь на века, а редкая
 * законная дата остаётся возможной.
 *
 * Чистые функции. Спрашивает только форма и только о дате, которую человек
 * поменял; импорт и копия сюда не ходят.
 */

import { formatMonth, isDateStr, isMonthStr, type DateStr } from '../shared/core/dates.ts'
import { DATE_NOTE } from './notes.ts'

/** Раньше этого года — скорее опечатка, чем дата. */
export const OLDEST_YEAR = 2000

export type DateQuestion = {
  text: string
  /** Можно ли записать как есть. Год из одной-двух цифр — нет: такую дату приложение не прочитает. */
  writable: boolean
}

/** Заполненное поле дня или месяца, с любым годом. Пустое и кривое — не вопрос: о них говорит форма. */
const FILLED = /^\d{4,6}-\d{2}(-\d{2})?$/

const UNREADABLE = 'такой год приложение не прочитает'

/** `0026-12-24` → `24.12.0026`: год — как вписан, `formatDate` ядра его бы не показал. */
function shown(value: string): string {
  return isMonthStr(value) ? formatMonth(value) : value.split('-').reverse().join('.')
}

/**
 * О чём спросить; null — дата обычная. `past` — случилось ли это уже:
 * измерение и тренировка из будущего — опечатка, день ещё не наступил.
 */
export function oddDate(
  label: string,
  value: string | null,
  today: DateStr,
  { past = false }: { past?: boolean } = {},
): DateQuestion | null {
  if (value === null || !FILLED.test(value)) return null
  const day = isDateStr(value) ? value : `${value}-01`
  const what = `${label} — ${shown(value)}`
  if (!isDateStr(day)) return { text: `${what}: ${UNREADABLE}. Поправь дату.`, writable: false }
  if (Number(day.slice(0, 4)) < OLDEST_YEAR) {
    return { text: `${what}: это раньше ${OLDEST_YEAR} года. Похоже на опечатку.`, writable: true }
  }
  // Месяц сравнивается месяцем: нынешний уже идёт.
  if (past && value > today.slice(0, value.length)) {
    return { text: `${what}: этот день ещё не наступил. Похоже на опечатку.`, writable: true }
  }
  return null
}

/** Один вопрос на всю форму: необычных дат в ней бывает две. */
export function oneQuestion(...questions: (DateQuestion | null)[]): DateQuestion | null {
  const list = questions.filter((each) => each !== null)
  if (list.length === 0) return null
  return { text: list.map((each) => each.text).join(' '), writable: list.every((each) => each.writable) }
}

/** Замечание под датой, которую форма не прочитала: пустая она или год не тот. */
export function dateNote(value: string): string {
  return FILLED.test(value) ? `Дата — ${shown(value)}: ${UNREADABLE}` : DATE_NOTE
}
