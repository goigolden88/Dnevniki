import { describe, expect, it } from 'vitest'
import type { ContentEntry, CycleEvent, CycleItem, Episode, Session } from '../app/model.ts'
import { cycleStates } from '../modules/cycles/cycles.ts'
import type { Dates } from '../modules/content/release.ts'
import { addDays, monthPeriod, periodDays, type DateStr } from '../shared/core/dates.ts'
import { chooseHeadline } from '../shared/core/headline.ts'
import { ulid } from '../shared/core/id.ts'
import { demo } from './demo.ts'
import { lastEntryDay, todayFacts, type TodayFact } from './facts.ts'

const DAY = '2026-12-22'
const at = '2026-12-01T08:00:00.000Z'

type Records = {
  episodes?: Episode[]
  sessions?: Session[]
  items?: CycleItem[]
  events?: CycleEvent[]
  entries?: ContentEntry[]
  dates?: Dates
}

/** Факты на день — тем же путём, что на экране: состояния циклов считает `cycleStates`. */
function factsOn(day: DateStr, records: Records): TodayFact[] {
  const { episodes = [], sessions = [], items = [], events = [], entries = [], dates } = records
  return todayFacts({ episodes, sessions, cycles: cycleStates(items, events, day), entries, dates }, day)
}

const titles = (day: DateStr, records: Records) => factsOn(day, records).map((fact) => fact.title)
const ids = (day: DateStr, records: Records) => factsOn(day, records).map((fact) => fact.id)

const episode = (over: Partial<Episode> = {}): Episode => ({
  id: 'e1',
  updatedAt: at,
  title: 'Простуда',
  source: 'self',
  start: '2026-12-17',
  end: null,
  symptoms: [],
  ...over,
})

const item = (over: Partial<CycleItem> = {}): CycleItem => ({
  id: 'i1',
  updatedAt: at,
  name: 'Мойка',
  cat: 'Авто',
  intervalDays: 30,
  ...over,
})

const mark = (date: string, over: Partial<CycleEvent> = {}): CycleEvent => ({
  id: `m-${date}`,
  updatedAt: at,
  itemId: 'i1',
  date,
  ...over,
})

const entry = (over: Partial<ContentEntry> = {}): ContentEntry => ({
  // День внесения берётся из id: свежая — причины «ждёт в списке» у неё нет.
  id: ulid(Date.parse(at)),
  updatedAt: at,
  type: 'film',
  title: 'Ночной экспресс',
  start: null,
  end: null,
  status: 'planned',
  score: null,
  ...over,
})

const session = (date: string, over: Partial<Session> = {}): Session => ({
  id: `s-${date}`,
  updatedAt: at,
  activity: 'run',
  date,
  ...over,
})

describe('болезнь', () => {
  it('со второго дня, с кнопкой; в первый день и после выздоровления — нет', () => {
    const [fact] = factsOn(DAY, { episodes: [episode()] })
    expect(fact).toMatchObject({
      id: 'episode:e1',
      kind: 'due',
      weight: 2,
      title: 'Простуда: 6-й день',
      num: '6-й',
      unit: 'день',
      text: 'Простуда',
      link: '/episode/e1',
      actions: [{ id: 'recover', label: 'Выздоровел' }],
      episode: episode(),
    })
    expect(titles('2026-12-16', { episodes: [episode()] })).toEqual([])
    expect(titles('2026-12-17', { episodes: [episode()] })).toEqual([])
    expect(titles('2026-12-18', { episodes: [episode()] })).toEqual(['Простуда: 2-й день'])
    expect(titles(DAY, { episodes: [episode({ end: DAY })] })).toEqual([])
  })

  it('id назавтра тот же', () => {
    expect(ids(addDays(DAY, 1), { episodes: [episode()] })).toEqual(ids(DAY, { episodes: [episode()] }))
  })

  it('удалённая и с нечитаемым началом — не факт', () => {
    expect(titles(DAY, { episodes: [episode({ deleted: true }), episode({ id: 'e2', start: '17.12' })] })).toEqual([])
  })
})

describe('срок цикла', () => {
  const records = { items: [item()], events: [mark('2026-11-22')] }

  it('в день срока и после; за день до — нет', () => {
    expect(titles('2026-12-21', records)).toEqual([])
    expect(titles(DAY, records)).toEqual(['Сегодня срок: Мойка'])
    expect(factsOn('2026-12-30', records)[0]).toMatchObject({
      id: 'cycle:i1',
      kind: 'due',
      weight: 1,
      since: DAY,
      title: 'Пора: Мойка',
      num: '38',
      unit: 'дней',
      text: 'Мойка, срок — 30',
      link: '/cycle/i1',
      actions: [{ id: 'mark', label: 'Отметить' }],
      item: item(),
    })
  })

  it('id назавтра тот же', () => {
    expect(ids(DAY, records)).toEqual(ids(addDays(DAY, 1), records))
  })

  it('отмеченная сегодня — уже не факт', () => {
    expect(titles('2026-12-30', { ...records, events: [mark('2026-11-22'), mark('2026-12-30')] })).toEqual([])
  })

  it('архивная, удалённая, отложенная и с кривой датой отметки — не факт', () => {
    const late = '2026-12-30'
    expect(titles(late, { ...records, items: [item({ archived: true })] })).toEqual([])
    expect(titles(late, { ...records, items: [item({ deleted: true })] })).toEqual([])
    expect(titles(late, { ...records, items: [item({ pausedUntil: '2026-12-31' })] })).toEqual([])
    expect(titles('2026-12-31', { ...records, items: [item({ pausedUntil: '2026-12-31' })] })).toEqual([
      'Сегодня срок: Мойка',
    ])
    expect(titles(late, { ...records, events: [mark('22.11.2026')] })).toEqual([])
    expect(titles(late, { ...records, events: [mark('2026-11-22', { deleted: true })] })).toEqual([])
  })
})

describe('выходит', () => {
  const records = { entries: [entry({ release: { date: '2026-12-23' } })] }

  it('накануне и в день выхода; раньше и позже — нет', () => {
    expect(titles('2026-12-21', records)).toEqual([])
    expect(titles(DAY, records)).toEqual(['Завтра выходит «Ночной экспресс»'])
    expect(titles('2026-12-23', records)).toEqual(['Сегодня выходит «Ночной экспресс»'])
    expect(titles('2026-12-24', records)).toEqual([])
  })

  it('«завтра» и «сегодня» — разные новости; «Начал» — только в день выхода', () => {
    const [before] = factsOn(DAY, records)
    const [now] = factsOn('2026-12-23', records)
    expect(before).toMatchObject({ kind: 'event', weight: 1 })
    expect(before?.id).not.toBe(now?.id)
    expect(before?.actions).toBeUndefined()
    expect(now?.actions).toEqual([{ id: 'start', label: 'Начал' }])
    expect(now?.entry).toEqual(records.entries[0])
  })

  it('удалённое, без дня и с кривой датой — не факт', () => {
    const entries = [
      entry({ release: { date: '2026-12-23' }, deleted: true }),
      entry({ release: { date: '2026-12' } }),
      entry({ release: { date: '23.12.2026' } }),
    ]
    expect(titles(DAY, { entries })).toEqual([])
  })

  it('середины сезона нет, как и в «Выходит», — Р-120', () => {
    const entries = [entry({ type: 'series', release: { date: '2026-12-02', weekly: true, count: 12 } })]
    expect(titles(DAY, { entries })).toEqual([])
  })

  it('новый сезон просмотренного — без «Начал» — Р-111', () => {
    const seen = entry({ type: 'series', title: 'Северный маяк', status: 'done', score: 9 })
    const dates: Dates = new Map([[seen.id, [{ day: DAY, season: 2, number: 1 }]]])
    const [fact] = factsOn(DAY, { entries: [seen], dates })
    expect(fact?.title).toBe('Сегодня выходит «Северный маяк»')
    expect(fact?.actions).toBeUndefined()
  })
})

describe('новая серия того, что смотришь', () => {
  const show = entry({
    type: 'series',
    title: 'Почтальон',
    status: 'active',
    start: '2026-12-01',
    release: { date: '2026-12-16', weekly: true, count: 3 },
  })

  it('накануне и в день серии, всегда мелко и без кнопки', () => {
    expect(titles('2026-12-21', { entries: [show] })).toEqual([])
    const [fact] = factsOn(DAY, { entries: [show] })
    expect(fact).toMatchObject({ kind: 'event', small: true, title: 'Завтра новая серия: «Почтальон»' })
    expect(fact?.actions).toBeUndefined()
    expect(titles('2026-12-23', { entries: [show] })).toEqual(['Сегодня новая серия: «Почтальон»'])
    expect(titles('2026-12-24', { entries: [show] })).toEqual([])
  })

  it('одна дата — не серия; удалённая — не факт', () => {
    expect(titles(DAY, { entries: [{ ...show, release: { date: '2026-12-23' } }, { ...show, deleted: true }] })).toEqual([])
  })
})

describe('«Что посмотреть»', () => {
  // Внесена 22 ноября: тридцатый день — 22 декабря.
  const waits = entry({ id: ulid(Date.parse('2026-11-22T12:00:00.000Z')), title: 'Сад камней' })

  it('крупно — с причиной под фразой, строкой — причина рядом; без причины — нет', () => {
    expect(titles('2026-12-21', { entries: [waits] })).toEqual([])
    expect(factsOn(DAY, { entries: [waits] })[0]).toMatchObject({
      kind: 'insight',
      title: 'Можно начать «Сад камней»',
      detail: 'ждёт в списке с ноября',
      text: '«Сад камней»: ждёт в списке с ноября',
      actions: [{ id: 'start', label: 'Начал' }],
      entry: waits,
    })
  })

  it('как и блок: в «смотрю» не пусто — не предлагается; удалённое — тоже — Р-108', () => {
    const active = entry({ status: 'active', start: '2026-12-20' })
    expect(titles(DAY, { entries: [waits, active] })).toEqual([])
    expect(titles(DAY, { entries: [{ ...waits, deleted: true }] })).toEqual([])
  })
})

describe('запасные', () => {
  it('без болезней — со следующего дня после выздоровления; пока болеешь — нет', () => {
    const past = episode({ start: '2026-11-01', end: '2026-11-04' })
    expect(titles('2026-11-04', { episodes: [past] })).toEqual([])
    expect(titles(DAY, { episodes: [past] })).toEqual(['Не болел 48 дней'])
    expect(titles(DAY, { episodes: [past, episode({ id: 'e2', start: DAY })] })).toEqual([])
    expect(titles(DAY, { episodes: [past, episode({ id: 'e2', start: 'кривая' })] })).toEqual([])
    expect(titles(DAY, { episodes: [{ ...past, deleted: true }] })).toEqual([])
  })

  it('тренировки прошлого месяца — весь следующий месяц и только его', () => {
    const sessions = [
      session('2026-11-01'),
      session('2026-11-30'),
      session('2026-12-01'),
      session('2026-11-10', { deleted: true }),
      session('11 ноября'),
    ]
    expect(titles('2026-11-30', { sessions })).toEqual([])
    for (const day of ['2026-12-01', '2026-12-31']) {
      expect(titles(day, { sessions })).toEqual(['За ноябрь — 2 тренировки'])
    }
    expect(titles('2027-01-01', { sessions })).toEqual(['За декабрь — 1 тренировка'])
    expect(titles('2027-02-01', { sessions })).toEqual([])
  })

  it('досмотрено за прошлый месяц — и с датой до месяца; брошенное, удалённое и кривое — нет', () => {
    const done = (end: string, over: Partial<ContentEntry> = {}) => entry({ status: 'done', score: 5, end, ...over })
    const entries = [
      done('2026-11'),
      done('2026-11-30'),
      done('2026-12-01'),
      done('2026-11-05', { status: 'dropped' }),
      done('2026-11-05', { deleted: true }),
      done('5 ноября'),
    ]
    expect(titles('2026-11-30', { entries })).toEqual([])
    expect(titles('2026-12-01', { entries })).toEqual(['За ноябрь досмотрено: 2'])
    expect(titles('2026-12-31', { entries })).toEqual(['За ноябрь досмотрено: 2'])
    expect(titles('2027-01-01', { entries })).toEqual(['За декабрь досмотрено: 1'])
    expect(factsOn(DAY, { entries }).every((fact) => fact.kind === 'spare')).toBe(true)
  })
})

describe('всё вместе', () => {
  it('пустая база — пусто', () => {
    expect(factsOn(DAY, {})).toEqual([])
  })

  it.each(['2026-10-12', DAY, '2027-03-31'])('демо от %s: две недели подряд ни один id не крупно два дня кряду', (from) => {
    const data = demo(from)
    const leads: string[] = []
    let saved: unknown = null
    for (const day of periodDays({ from, to: addDays(from, 13) })) {
      const facts = factsOn(day, { ...data, events: data.cycleEvents, entries: data.content })
      expect(new Set(facts.map((fact) => fact.id)).size).toBe(facts.length)
      const { lead, state } = chooseHeadline(facts, day, saved)
      saved = state
      leads.push(lead?.id ?? '')
    }
    expect(leads).toHaveLength(14)
    expect(leads).not.toContain('')
    expect(leads.filter((id, index) => id === leads[index - 1])).toEqual([])
  })

  it('демо: в день входа крупно — премьера, строками — болезнь и просроченное', () => {
    const data = demo(DAY)
    const facts = factsOn(DAY, { ...data, events: data.cycleEvents, entries: data.content })
    const { lead, rows } = chooseHeadline(facts, DAY, null)
    expect(lead?.title).toBe('Завтра выходит «Ночной экспресс»')
    expect(rows.map((fact) => fact.id.split(':')[0])).toEqual(['series', 'episode', 'cycle'])
  })
})

describe('день последней записи', () => {
  it('самый поздний из всех списков; записей нет — null', () => {
    const noon = (day: DateStr) => ({ updatedAt: `${day}T12:00:00.000Z` })
    const { from, to } = monthPeriod('2026-11')
    expect(lastEntryDay([noon(from)], [], [noon(to), noon(from)])).toBe(to)
    expect(lastEntryDay([], [])).toBeNull()
  })
})
