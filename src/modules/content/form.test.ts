import { describe, expect, it } from 'vitest'
import { entryChanges, type EntryFields, type EntryStatus } from './content.ts'
import {
  afterPick,
  editsOneDate,
  newEntryFields,
  oneDateEnd,
  pickedDates,
  withOneDate,
  type OwnChoice,
} from './form.ts'

const DAY = '2026-12-28'
const MONTH = '2026-12'
const untouched: OwnChoice = { day: DAY }

describe('новая запись: тип → статус и даты (Р-130)', () => {
  it('фильм — «просмотрено», начало и окончание — сегодня', () => {
    expect(newEntryFields('film', untouched)).toEqual({ status: 'done', start: DAY, end: DAY })
  })

  it.each(['anime', 'series', 'game', 'book', 'course'] as const)('%s — «смотрю» и месяц, как было', (type) => {
    expect(newEntryFields(type, untouched)).toEqual({ status: 'active', start: MONTH, end: null })
  })

  it('статус не выбирали: «Фильм» → «Сериал» возвращает «смотрю» и месяц', () => {
    const film = afterPick(untouched, DAY)
    expect(newEntryFields('film', film).status).toBe('done')
    expect(newEntryFields('series', afterPick(film, DAY))).toEqual({ status: 'active', start: MONTH, end: null })
  })

  it.each(['planned', 'active', 'dropped', 'done'] as const)('выбранный руками «%s» смена типа не перебивает', (status) => {
    const own = afterPick(untouched, DAY, status)
    expect(newEntryFields('film', afterPick(own, DAY)).status).toBe(status)
    expect(newEntryFields('series', afterPick(own, DAY)).status).toBe(status)
  })

  it('начатый и недосмотренный фильм — «смотрю» с одним началом', () => {
    expect(newEntryFields('film', afterPick(untouched, DAY, 'active'))).toEqual({
      status: 'active',
      start: MONTH,
      end: null,
    })
  })

  it('вписанная дата переживает смену типа и статуса туда и обратно', () => {
    let own = withOneDate(untouched, '2026-12-20')
    expect(newEntryFields('film', own)).toEqual({ status: 'done', start: '2026-12-20', end: '2026-12-20' })
    own = afterPick(own, DAY)
    expect(newEntryFields('series', own)).toEqual({ status: 'active', start: '2026-12-20', end: null })
    own = afterPick(afterPick(own, DAY, 'planned'), DAY, 'done')
    expect(newEntryFields('film', own)).toEqual({ status: 'done', start: '2026-12-20', end: '2026-12-20' })
  })

  it('у сериала вписали только окончание — у фильма это и есть его дата', () => {
    expect(newEntryFields('film', { day: DAY, end: '2026-11' })).toMatchObject({ start: '2026-11', end: '2026-11' })
  })

  it('вписали две разные даты — у фильма стоят обе', () => {
    const own: OwnChoice = { day: DAY, start: '2026-11', end: '2026-12-03' }
    expect(newEntryFields('film', own)).toMatchObject({ start: '2026-11', end: '2026-12-03' })
  })

  it('стёртая дата остаётся пустой, а со сменой статуса подставляется снова', () => {
    const own = withOneDate(untouched, null)
    expect(newEntryFields('film', own)).toEqual({ status: 'done', start: null, end: null })
    expect(newEntryFields('film', afterPick(own, DAY, 'done'))).toMatchObject({ start: DAY, end: DAY })
  })
})

describe('правка фильма: одна дата или две (Р-130)', () => {
  const film = (over: Partial<EntryFields> = {}): EntryFields => ({
    type: 'film',
    title: 'Проба',
    start: '2025-03',
    end: null,
    status: 'done',
    score: null,
    ...over,
  })

  it('одна — окончания нет или оно совпадает с началом', () => {
    expect(editsOneDate(film(), film())).toBe(true)
    const same = film({ start: DAY, end: DAY })
    expect(editsOneDate(same, same)).toBe(true)
  })

  it('две — начало и окончание разные; не «просмотрено»; не фильм', () => {
    for (const each of [
      film({ end: '2025-04' }),
      film({ status: 'active' }),
      film({ status: 'dropped' }),
      film({ type: 'series' }),
    ]) {
      expect(editsOneDate(each, each)).toBe(false)
    }
  })

  it('стёртое или выровненное окончание своего поля не убирает', () => {
    const record = film({ end: '2025-04' })
    expect(editsOneDate(record, { ...record, end: null })).toBe(false)
    expect(editsOneDate(record, { ...record, end: record.start })).toBe(false)
  })

  it('«просмотрено» выбрали в «Правке»: из «к просмотру» — одна дата, у начатого — две', () => {
    const planned = film({ status: 'planned', start: null })
    expect(editsOneDate(planned, film({ start: DAY }))).toBe(true)
    expect(editsOneDate(film({ status: 'active' }), film())).toBe(false)
  })

  it('окончание, вписанное, пока это был сериал, не прячется', () => {
    expect(editsOneDate(film({ type: 'series' }), film({ end: '2025-05' }))).toBe(false)
  })

  /** Что запишет форма, если в единственном поле стоит `start`. */
  const written = (record: EntryFields, start: string | null) =>
    entryChanges(record, { ...record, start, end: oneDateEnd(record, start) }, ['start', 'end'])

  it('без изменений или вернули прежнее — запись не меняется', () => {
    expect(written(film(), '2025-03')).toEqual({})
    expect(written(film({ start: DAY, end: DAY }), DAY)).toEqual({})
  })

  it('поправили дату — она и начало, и окончание', () => {
    expect(written(film(), '2025-03-14')).toEqual({ start: '2025-03-14', end: '2025-03-14' })
    expect(written(film({ start: DAY, end: DAY }), '2026-12-27')).toEqual({ start: '2026-12-27', end: '2026-12-27' })
  })
})

describe('правка фильма из «к просмотру»: дата не зависит от порядка нажатий (Р-131)', () => {
  const wish: EntryFields = { type: 'film', title: 'Проба', start: null, end: null, status: 'planned', score: null }

  type Step = { status: EntryStatus } | { date: string }

  /** Проходит нажатия, как форма, и отдаёт, что она запишет. */
  const written = (record: EntryFields, ...steps: Step[]) => {
    let own: OwnChoice = { day: DAY }
    let form = record
    for (const step of steps) {
      if ('status' in step) {
        own = afterPick(own, DAY, step.status)
        form = { ...form, status: step.status, ...pickedDates(record, form, step.status, own) }
      } else if (editsOneDate(record, form)) {
        own = withOneDate(own, step.date)
        form = { ...form, start: step.date, end: oneDateEnd(record, step.date) }
      } else {
        own = { ...own, start: step.date }
        form = { ...form, start: step.date }
      }
    }
    const end = editsOneDate(record, form) ? oneDateEnd(record, form.start) : form.end
    return entryChanges(record, { ...form, end }, ['status', 'start', 'end'])
  }
  const status = (each: EntryStatus): Step => ({ status: each })
  const today = { status: 'done', start: DAY, end: DAY }

  it('«просмотрено» сразу и после «смотрю» или «брошено» — сегодня', () => {
    expect(written(wish, status('done'))).toEqual(today)
    expect(written(wish, status('active'), status('done'))).toEqual(today)
    expect(written(wish, status('dropped'), status('done'))).toEqual(today)
    expect(written(wish, status('done'), status('active'), status('done'))).toEqual(today)
  })

  it('вписанная дата переживает «к просмотру» и пишется и началом, и окончанием', () => {
    const date = '2026-12-20'
    const both = { status: 'done', start: date, end: date }
    expect(written(wish, status('done'), { date }, status('planned'), status('done'))).toEqual(both)
    expect(written(wish, status('active'), { date }, status('planned'), status('done'))).toEqual(both)
    expect(written(wish, status('active'), { date: MONTH }, status('done'))).toEqual({ ...both, start: MONTH, end: MONTH })
  })

  it('выбрал и вернул «к просмотру» — менять нечего; «смотрю» — месяц, как было', () => {
    expect(written(wish, status('done'), { date: '2026-12-20' }, status('planned'))).toEqual({})
    expect(written(wish, status('done'), status('active'))).toEqual({ status: 'active', start: MONTH })
  })

  it('фильм, который уже «смотрю», и сериал — без перемены', () => {
    const begun: EntryFields = { ...wish, status: 'active', start: '2026-11' }
    expect(written(begun, status('done'))).toEqual({ status: 'done' })
    expect(written(begun, status('planned'), status('done'))).toEqual({ status: 'done' })
    const series: EntryFields = { ...wish, type: 'series' }
    expect(written(series, status('done'))).toEqual({ status: 'done', start: MONTH })
    expect(written(series, status('active'), { date: '2026-12-20' }, status('planned'), status('done'))).toEqual({
      status: 'done',
      start: MONTH,
    })
  })
})
