import { describe, expect, it } from 'vitest'
import { addDays } from './shared/core/dates.ts'
import { buildSummary, checkSummary } from './shared/core/summary.ts'
import { summary, type SummaryData } from './summary.ts'
import type { ContentEntry, CycleEvent, CycleItem } from './app/model.ts'

/**
 * Планы вперёд в срезе (Р-124). Смотрятся уже прошедшими ядро: кривой план
 * оно выбрасывает молча, и проверка одной формы этого не заметила бы.
 */

const T = '2026-12-20T10:00:00.000Z'
// Пятница.
const DAY = '2026-12-25'

function dataOf(over: Partial<SummaryData>): SummaryData {
  return {
    items: [],
    categories: [],
    tags: [],
    templates: [],
    cycleEvents: [],
    episodes: [],
    measures: [],
    sessions: [],
    content: [],
    ...over,
  }
}

function plans(over: Partial<SummaryData>, day = DAY) {
  const data = dataOf(over)
  const { ahead } = checkSummary(buildSummary(summary(data, day), data, day))
  if (ahead === undefined) throw new Error('в срезе нет планов')
  return ahead.items
}

describe('циклы', () => {
  const INTERVAL = 300

  /** Позиция с ручным интервалом и отметкой, от которой срок — `next`. */
  function cycle(next: string | null, over: Partial<CycleItem> = {}): Partial<SummaryData> {
    const item: CycleItem = { id: 'i1', updatedAt: T, name: 'Фильтр воды', cat: 'Дом', intervalDays: INTERVAL, ...over }
    const mark = (date: string): CycleEvent => ({ id: 'e1', updatedAt: T, itemId: item.id, date })
    return { items: [item], cycleEvents: next === null ? [] : [mark(addDays(next, -INTERVAL))] }
  }
  const days = (over: Partial<SummaryData>, day = DAY) => plans(over, day).map((each) => each.when)

  it('название, день и ссылка на позицию', () => {
    expect(plans(cycle('2027-02-04'))).toEqual([
      { key: 'cycle.i1', name: 'Фильтр воды', when: '2027-02-04', link: '/cycle/i1' },
    ])
  })

  it('срок сегодня и завтра — да, дальше «Скоро» — тоже; через семь месяцев — нет', () => {
    expect(days(cycle(DAY))).toEqual([DAY])
    expect(days(cycle('2026-12-26'))).toEqual(['2026-12-26'])
    expect(days(cycle('2027-05-20'))).toEqual(['2027-05-20'])
    expect(days(cycle('2027-07-25'))).toEqual([])
  })

  it('просроченная, без отметок, без срока, в архиве и удалённая — нет', () => {
    expect(days(cycle('2026-12-24'))).toEqual([])
    expect(days(cycle(null))).toEqual([])
    expect(days(cycle('2027-02-04', { intervalDays: null }))).toEqual([])
    expect(days(cycle('2027-02-04', { archived: true }))).toEqual([])
    expect(days(cycle('2027-02-04', { deleted: true }))).toEqual([])
  })

  it('срок по истории — та же медиана, что на экране', () => {
    const { items } = cycle(null, { intervalDays: null })
    const cycleEvents = ['2026-09-26', '2026-10-26', '2026-11-25', '2026-12-25'].map(
      (date, i): CycleEvent => ({ id: `e${i}`, updatedAt: T, itemId: 'i1', date }),
    )
    expect(days({ items: items!, cycleEvents })).toEqual(['2027-01-24'])
  })

  it('отложенная — днём, до которого отложена; срок позже — сроком', () => {
    expect(days(cycle('2026-12-01', { pausedUntil: '2027-03-01' }))).toEqual(['2027-03-01'])
    expect(days(cycle('2027-02-04', { pausedUntil: '2027-01-10' }))).toEqual(['2027-02-04'])
    // День настал — срок сегодня; прошёл — просрочена.
    expect(days(cycle('2026-12-01', { pausedUntil: DAY }))).toEqual([DAY])
    expect(days(cycle('2026-12-01', { pausedUntil: '2026-12-24' }))).toEqual([])
  })

  it('кривые даты — отметки и откладывания — срез не роняют', () => {
    const broken = cycle('2027-02-04', { pausedUntil: 'весной' })
    expect(days(broken)).toEqual(['2027-02-04'])
    expect(days({ ...broken, cycleEvents: broken.cycleEvents!.map((each) => ({ ...each, date: '2026-13-40' })) })).toEqual([])
  })

  it('о здоровье — ни строкой, ни счётом: по названию, по категории, по группе', () => {
    const about: Partial<CycleItem>[] = [
      { name: 'Витамин D' },
      { name: 'Стоматолог' },
      { name: 'Омепразол', cat: 'Лекарства' },
      { name: 'Омепразол', group: 'Таблетки' },
    ]
    for (const over of about) {
      const data = dataOf(cycle('2027-02-04', over))
      const read = checkSummary(buildSummary(summary(data, DAY), data, DAY))
      expect(read.ahead).toEqual({ items: [], rest: 0 })
      expect(JSON.stringify(read)).not.toContain(over.name)
    }
  })

  it('обычное о себе — да: «Стрижка» в «Гигиене»', () => {
    expect(plans(cycle('2027-01-10', { name: 'Стрижка', cat: 'Гигиена', group: 'Волосы' }))[0]?.name).toBe('Стрижка')
  })
})

describe('контент', () => {
  function entry(over: Partial<ContentEntry>): Partial<SummaryData> {
    const base: ContentEntry = {
      id: 'c1', updatedAt: T, type: 'film', title: 'Дюна: часть третья', start: null, end: null, status: 'planned', score: null,
    }
    return { content: [{ ...base, ...over }] }
  }
  const when = (over: Partial<ContentEntry>, day = DAY) => plans(entry(over), day).map((each) => each.when)

  it('«к просмотру»: день — днём, месяц — месяцем', () => {
    expect(plans(entry({ release: { date: '2027-03-12' } }))).toEqual([
      { key: 'release.c1', name: 'Дюна: часть третья', when: '2027-03-12', link: '/content' },
    ])
    expect(when({ release: { date: DAY } })).toEqual([DAY])
    expect(when({ release: { date: '2026-12' } })).toEqual(['2026-12'])
    expect(when({ release: { date: '2027-03' } })).toEqual(['2027-03'])
  })

  it('«к просмотру»: день или месяц прошёл, даты нет — нет', () => {
    expect(when({ release: { date: '2026-12-24' } })).toEqual([])
    expect(when({ release: { date: '2026-11' } })).toEqual([])
    expect(when({})).toEqual([])
  })

  it('«к просмотру» по серии: до первой — её день, посреди сезона — нет', () => {
    const release = { date: '2026-12-28', weekly: true, count: 12 } as const
    expect(when({ type: 'series', release })).toEqual(['2026-12-28'])
    expect(when({ type: 'series', release }, '2027-01-12')).toEqual([])
  })

  const active = { type: 'series', status: 'active', start: '2026-12-01' } as const

  it('«смотрю»: ближайшая серия, одна на запись', () => {
    // Понедельники с 7 декабря: вышли 7, 14 и 21, следующая — 28-го.
    expect(when({ ...active, release: { date: '2026-12-07', weekly: true, count: 12 } })).toEqual(['2026-12-28'])
    // Пятницы: серия сегодня.
    expect(when({ ...active, release: { date: '2026-12-04', weekly: true } })).toEqual([DAY])
    expect(when({ ...active, release: { date: '2027-01' } })).toEqual(['2027-01'])
  })

  it('«смотрю»: сезон кончился или угаданный сезон прошёл — нет', () => {
    expect(when({ ...active, release: { date: '2026-12-07', weekly: true, count: 3 } })).toEqual([])
    expect(when({ ...active, release: { date: '2026-08-03', weekly: true } })).toEqual([])
  })

  it('законченное, брошенное и удалённое — нет', () => {
    const release = { date: '2027-03-12' }
    expect(when({ status: 'done', release })).toEqual([])
    expect(when({ status: 'dropped', release })).toEqual([])
    expect(when({ deleted: true, release })).toEqual([])
    expect(when({ ...active, deleted: true, release })).toEqual([])
  })

  it('кривая дата или расписание — нет, срез не падает', () => {
    for (const status of ['planned', 'active'] as const) {
      expect(when({ status, release: { date: 'весной' } })).toEqual([])
      expect(when({ status, release: { date: '2027-02-30' } })).toEqual([])
      expect(when({ status, release: { date: '2027-03', weekly: true } })).toEqual([])
    }
  })

  it('привязанный к базе дат без введённой — нет: найденное лежит на устройстве', () => {
    expect(when({ ...active, ext: { source: 'tvmaze', id: '82' } })).toEqual([])
  })

  it('название на здоровье не проверяется: «Доктор Хаус» — не приём у врача', () => {
    expect(plans(entry({ title: 'Доктор Хаус', release: { date: '2027-03-12' } }))[0]?.name).toBe('Доктор Хаус')
  })
})

describe('раздел целиком', () => {
  const full = (): Partial<SummaryData> => ({
    items: [
      { id: 'i1', updatedAt: T, name: 'Фильтр воды', cat: 'Дом', intervalDays: 60 },
      { id: 'i2', updatedAt: T, name: 'Стрижка', cat: 'Гигиена', intervalDays: 30 },
    ],
    cycleEvents: [
      { id: 'e1', updatedAt: T, itemId: 'i1', date: '2026-12-06' },
      { id: 'e2', updatedAt: T, itemId: 'i2', date: '2026-12-10' },
    ],
    content: [
      { id: 'c1', updatedAt: T, type: 'film', title: 'Дюна', start: null, end: null, status: 'planned', score: null, release: { date: '2026-12' } },
    ],
  })

  it('пусто — пустой список, а не отсутствие поля', () => {
    expect(summary(dataOf({}), DAY).ahead).toEqual([])
    expect(plans({})).toEqual([])
  })

  it('циклы и премьеры вместе; одни записи — один текст при любом порядке чтения', () => {
    expect(plans(full()).map(({ name, when }) => [name, when])).toEqual([
      ['Дюна', '2026-12'],
      ['Стрижка', '2027-01-09'],
      ['Фильтр воды', '2027-02-04'],
    ])
    const text = (over: Partial<SummaryData>) => {
      const data = dataOf(over)
      return JSON.stringify(buildSummary(summary(data, DAY), data, DAY))
    }
    const { items, cycleEvents, content } = full()
    expect(text(full())).toBe(text(full()))
    expect(text({ items: [...items!].reverse(), cycleEvents: [...cycleEvents!].reverse(), content: content! })).toBe(text(full()))
  })

  it('болезни, измерения и тренировки — никогда, даже с датой впереди', () => {
    expect(
      plans({
        episodes: [{ id: 'ep', updatedAt: T, title: 'Простуда', source: 'self', start: '2027-01-10', end: '2027-01-15', symptoms: [] }],
        sessions: [{ id: 's', updatedAt: T, activity: 'tag-a', date: '2027-01-10' }],
        measures: [{ id: 'm', updatedAt: T, metric: 'weight', date: '2027-01-10', value: 70 }],
      }),
    ).toEqual([])
  })
})
