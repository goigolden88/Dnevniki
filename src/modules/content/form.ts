/**
 * Правило формы записи: какой статус и какие даты в ней стоят.
 *
 * Просмотренный фильм — одно событие, а не начало и конец (Р-130): дата
 * у него одна и пишется и началом, и окончанием. У остального — как было:
 * начало месяцем (Р-25), окончание — у законченного.
 *
 * Чистые функции; хук и разметка — в `EntryForm.tsx`.
 */

import type { DateStr } from '../../shared/core/dates.ts'
import { startForStatus, type EntryFields, type EntryStatus, type EntryType } from './content.ts'

type Dates = Pick<EntryFields, 'start' | 'end'>

export function isWatchedFilm(type: EntryType, status: EntryStatus): boolean {
  return type === 'film' && status === 'done'
}

// ─── Новая запись ──────────────────────────────────────────────────────────

/**
 * Что человек выбрал и вписал в новой записи сам. Остального здесь нет —
 * его подставляет `newEntryFields`, и смена типа меняет только его.
 */
export type OwnChoice = {
  status?: EntryStatus | undefined
  /** null — дату стёрли: поле остаётся пустым до смены типа или статуса. */
  start?: string | null | undefined
  end?: string | null | undefined
  /** День, от которого считаются подставленные даты: не сдвигается полночью сам. */
  day: DateStr
}

/** Статус и даты новой записи: своё — как выбрано, остальное — по типу. */
export function newEntryFields(type: EntryType, own: OwnChoice): Dates & { status: EntryStatus } {
  const status = own.status ?? (type === 'film' ? 'done' : 'active')
  const { start, end } = own

  if (isWatchedFilm(type, status)) {
    // Вписали две разные даты, а потом выбрали «Фильм»: ни одна не пропадает.
    if (start !== undefined && end !== undefined) return { status, start, end }
    const day = start !== undefined ? start : end !== undefined ? end : own.day
    return { status, start: day, end: day }
  }
  // «К просмотру» даты не спрашивает (Р-21), и сохранение их уберёт; вписанное
  // ждёт здесь — статус можно вернуть.
  return { status, start: start !== undefined ? start : own.day.slice(0, 7), end: end ?? null }
}

/** Сменили тип или статус: вписанное остаётся, стёртая дата снова подставляется (Р-34). */
export function afterPick(own: OwnChoice, day: DateStr, status = own.status): OwnChoice {
  return { status, start: own.start ?? undefined, end: own.end ?? undefined, day }
}

/** Вписали единственную дату фильма: своего окончания у него больше нет. */
export function withOneDate(own: OwnChoice, value: string | null): OwnChoice {
  return { ...own, start: value, end: undefined }
}

// ─── Правка ────────────────────────────────────────────────────────────────

/**
 * Даты в «Правке» после выбора статуса. `own` — вписанное в этой форме сам.
 *
 * У фильма из «к просмотру» своих дат нет, и считаются они, как у нового
 * (Р-131): вписанное остаётся, подставленное меняется вместе со статусом —
 * от порядка нажатий дата не зависит. Единственная дата идёт одним началом:
 * окончание к ней допишет сохранение (`oneDateEnd`).
 *
 * У остального — `startForStatus`, а окончание остаётся каким было.
 */
export function pickedDates(
  record: Pick<EntryFields, 'start' | 'end' | 'status'>,
  form: Pick<EntryFields, 'type' | 'start'>,
  status: EntryStatus,
  own: OwnChoice,
): Partial<Dates> {
  const { day } = own
  const watched = isWatchedFilm(form.type, status)
  if (form.type !== 'film' || record.status !== 'planned' || record.start !== null) {
    return { start: startForStatus(status, form.start, record.start, watched ? day : day.slice(0, 7)) }
  }
  if (status === 'planned') return { start: null, end: record.end }
  const { start, end } = newEntryFields('film', { ...own, status })
  return { start, end: watched && start === end ? record.end : end }
}

/**
 * Одна ли дата у записи в «Правке»: просмотренный фильм, у которого начало
 * и окончание совпадают или окончания нет. Решает запись, а не поля формы:
 * иначе стёртое окончание убирало бы своё поле из-под пальца.
 *
 * Начатый фильм, которому «просмотрено» выбирают здесь же, — с двумя датами:
 * начало у него уже есть, и день, когда досмотрен, — другой.
 */
export function editsOneDate(
  record: Pick<EntryFields, 'start' | 'end' | 'status'>,
  form: Pick<EntryFields, 'type' | 'status' | 'start' | 'end'>,
): boolean {
  if (!isWatchedFilm(form.type, form.status)) return false
  // Окончание вписали отдельно, пока тип был другим, — прятать его нельзя.
  if (form.end !== record.end && form.end !== form.start) return false
  if (record.end !== null) return record.end === record.start
  const begun = record.status === 'active' || record.status === 'dropped'
  return !begun || record.start === null
}

/**
 * Окончание при единственной дате: та же, что в поле. Дату не трогали или
 * вернули прежнюю — окончание какое было: у старых записей его нет (Р-42),
 * и само оно не появляется.
 */
export function oneDateEnd(record: Dates, start: string | null): string | null {
  return start === record.start ? record.end : start
}
