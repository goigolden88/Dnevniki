import { describe, expect, it } from 'vitest'
import type { ContentEntry, CycleEvent, CycleItem, Episode, Session } from '../app/model.ts'
import { cycleStates } from '../modules/cycles/cycles.ts'
import { WATCH_STALE_DAYS } from '../modules/content/content.ts'
import type { Dates } from '../modules/content/release.ts'
import { TRIAGE_NEW_DAYS, triageQueue } from '../modules/content/triage.ts'
import { addDays, monthPeriod, periodDays, type DateStr } from '../shared/core/dates.ts'
import { ASK_LATER_DAYS, chooseHeadline, putOff } from '../shared/core/headline.ts'
import { ulid } from '../shared/core/id.ts'
import { demo } from './demo.ts'
import { headlineFacts, lastEntryDay, questionOfDay, todayFacts, type TodayFact } from './facts.ts'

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
  /** Только о выходе: вышедшую и без даты спросит ещё и «Ещё ждёшь?». */
  const news = (day: DateStr, entries: ContentEntry[]) =>
    factsOn(day, { entries }).filter((fact) => fact.kind === 'event').map((fact) => fact.title)

  it('накануне и в день выхода; раньше и позже — нет', () => {
    expect(titles('2026-12-21', records)).toEqual([])
    expect(titles(DAY, records)).toEqual(['Завтра выходит «Ночной экспресс»'])
    expect(titles('2026-12-23', records)).toEqual(['Сегодня выходит «Ночной экспресс»'])
    expect(news('2026-12-24', records.entries)).toEqual([])
  })

  it('«завтра» и «сегодня» — разные новости; кнопка — только в день выхода: у фильма «Посмотрел» — Р-132', () => {
    const [before] = factsOn(DAY, records)
    const [now] = factsOn('2026-12-23', records)
    expect(before).toMatchObject({ kind: 'event', weight: 1 })
    expect(before?.id).not.toBe(now?.id)
    expect(before?.actions).toBeUndefined()
    expect(now?.actions).toEqual([{ id: 'finish', label: 'Посмотрел' }])
    expect(now?.entry).toEqual(records.entries[0])
  })

  it('у сериала в день выхода — «Начал»', () => {
    const [fact] = factsOn(DAY, { entries: [entry({ type: 'series', release: { date: DAY } })] })
    expect(fact?.title).toBe('Сегодня выходит «Ночной экспресс»')
    expect(fact?.actions).toEqual([{ id: 'start', label: 'Начал' }])
  })

  it('удалённое, без дня и с кривой датой — не факт', () => {
    const entries = [
      entry({ release: { date: '2026-12-23' }, deleted: true }),
      entry({ release: { date: '2026-12' } }),
      entry({ release: { date: '23.12.2026' } }),
    ]
    expect(news(DAY, entries)).toEqual([])
  })

  it('середины сезона нет, как и в «Выходит», — Р-120', () => {
    const entries = [entry({ type: 'series', release: { date: '2026-12-02', weekly: true, count: 12 } })]
    expect(titles(DAY, { entries })).toEqual([])
  })

  it('новый сезон просмотренного — без кнопки — Р-111', () => {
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
      title: 'Можно посмотреть «Сад камней»',
      detail: 'ждёт в списке с ноября',
      text: '«Сад камней»: ждёт в списке с ноября',
      actions: [{ id: 'finish', label: 'Посмотрел' }],
      entry: waits,
    })
  })

  it.each(['anime', 'series', 'game', 'book', 'course'] as const)('не фильм (%s) — «Можно начать» и «Начал» — Р-132', (type) => {
    expect(factsOn(DAY, { entries: [{ ...waits, type }] })[0]).toMatchObject({
      title: 'Можно начать «Сад камней»',
      actions: [{ id: 'start', label: 'Начал' }],
    })
  })

  it('как и блок: в «смотрю» не пусто — не предлагается; удалённое — тоже — Р-108', () => {
    const active = entry({ status: 'active', start: '2026-12-20' })
    expect(titles(DAY, { entries: [waits, active] })).toEqual([])
    expect(titles(DAY, { entries: [{ ...waits, deleted: true }] })).toEqual([])
  })
})

/** Запись, которую с этого дня не трогали. */
const quiet = (since: DateStr, over: Partial<ContentEntry> = {}): ContentEntry => {
  const noon = `${since}T12:00:00.000Z`
  return entry({ id: ulid(Date.parse(noon)), updatedAt: noon, ...over })
}
const stale = (since: DateStr, over: Partial<ContentEntry> = {}) =>
  quiet(since, { type: 'series', title: 'Старый сериал', status: 'active', start: since, ...over })

describe('«Ещё смотришь?»', () => {
  const old = stale('2026-11-12')

  it('зависшая — с числом дней, вопросом и ответами', () => {
    expect(factsOn(DAY, { entries: [old] })).toEqual([
      {
        id: `stale:${old.id}`,
        kind: 'due',
        weight: 1.5,
        title: '«Старый сериал» не трогали 40 дней',
        num: '40',
        unit: 'дней',
        text: 'без новостей: «Старый сериал»',
        link: `/content?open=${old.id}`,
        ask: 'Ещё смотришь?',
        actions: [
          { id: 'finish', label: 'Досмотрел' },
          { id: 'drop', label: 'Бросил' },
          { id: 'touch', label: 'Смотрю', final: true },
        ],
        entry: old,
      },
    ])
  })

  it('за день до порога — нет; id назавтра тот же', () => {
    expect(ids(addDays('2026-11-12', WATCH_STALE_DAYS - 1), { entries: [old] })).toEqual([])
    const first = ids(addDays('2026-11-12', WATCH_STALE_DAYS), { entries: [old] })
    expect(first).toEqual([`stale:${old.id}`])
    expect(ids(DAY, { entries: [old] })).toEqual(first)
  })

  it('больше двух — две, которые молчат дольше', () => {
    const [a, b, c] = [stale('2026-11-10'), stale('2026-10-01'), stale('2026-10-20')]
    expect(ids(DAY, { entries: [a, b, c] })).toEqual([`stale:${b.id}`, `stale:${c.id}`])
  })

  it('тронутая, удалённая и ждущая даты выхода — введённой или найденной — не факт', () => {
    const waits = { ...old, release: { date: '2027-01-15' } }
    const found: Dates = new Map([[old.id, [{ day: '2027-01-15', season: 2, number: 1 }]]])
    expect(ids(DAY, { entries: [{ ...old, updatedAt: `${DAY}T08:00:00.000Z` }] })).toEqual([])
    expect(ids(DAY, { entries: [{ ...old, deleted: true }] })).toEqual([])
    expect(ids(DAY, { entries: [waits] })).toEqual([])
    expect(ids(DAY, { entries: [old], dates: found })).toEqual([])
  })
})

describe('«Ещё ждёшь?»', () => {
  // Свежая «смотрю»: иначе те же записи предложит и «Что посмотреть».
  const busy = entry({ title: 'Тихая гавань', status: 'active', start: '2026-12-20' })
  const planned = quiet('2026-05-10')

  it('первая из очереди — с месяцем, вопросом и ответами, всегда мелко', () => {
    expect(factsOn(DAY, { entries: [busy, planned] })).toEqual([
      {
        id: `triage:${planned.id}`,
        kind: 'due',
        weight: 1.5,
        small: true,
        title: 'В списке с мая: «Ночной экспресс»',
        link: `/content?open=${planned.id}`,
        ask: 'Ещё ждёшь?',
        actions: [
          { id: 'touch', label: 'Жду', final: true },
          { id: 'remove', label: 'Убрать' },
          { id: 'finish', label: 'Посмотрел' },
        ],
        entry: planned,
      },
    ])
    expect(titles(DAY, { entries: [busy, quiet('2025-05-10')] })).toEqual(['В списке с мая 2025: «Ночной экспресс»'])
  })

  it('у сериала ответы прежние: «Жду», «Убрать», «Начал»', () => {
    const [fact] = factsOn(DAY, { entries: [busy, { ...planned, type: 'series' }] })
    expect(fact?.actions).toEqual([
      { id: 'touch', label: 'Жду', final: true },
      { id: 'remove', label: 'Убрать' },
      { id: 'start', label: 'Начал' },
    ])
  })

  it('та же, что первой покажет разбор: повтор раньше давней', () => {
    const twins = [quiet('2026-10-01', { title: 'Дюна' }), quiet('2026-11-01', { title: 'Дюна' })]
    const entries = [busy, planned, ...twins]
    expect(ids(DAY, { entries })).toEqual([`triage:${triageQueue(entries, DAY)[0]?.id}`])
    expect(ids(DAY, { entries })).toEqual([`triage:${twins[0]?.id}`])
  })

  it('время добавления не читается — фраза без месяца', () => {
    expect(titles(DAY, { entries: [busy, { ...planned, id: 'кривой' }] })).toEqual([
      'В списке «к просмотру»: «Ночной экспресс»',
    ])
  })

  it('новая, тронутая, удалённая и ждущая даты выхода — не факт', () => {
    const none = (each: ContentEntry) => expect(ids(DAY, { entries: [busy, each] })).toEqual([])
    none(quiet(addDays(DAY, 1 - TRIAGE_NEW_DAYS)))
    none({ ...planned, updatedAt: `${DAY}T08:00:00.000Z` })
    none({ ...planned, deleted: true })
    none({ ...planned, release: { date: '2027-01-15' } })
  })
})

describe('один вопрос в день', () => {
  const old = stale('2026-11-12')
  const planned = quiet('2026-05-10')
  const items = ['i1', 'i2', 'i3'].map((id) => item({ id, name: `Позиция ${id}` }))
  const events = items.map(({ id }) => mark('2026-11-01', { id: `m-${id}`, itemId: id }))
  const facts = (day: DateStr, entries: ContentEntry[]) => factsOn(day, { items, events, entries })
  const touched = (each: ContentEntry) => ({ ...each, updatedAt: `${DAY}T09:00:00.000Z` })
  const tomorrow = addDays(DAY, 1)

  it('три просроченных цикла не прячут вопрос; назавтра без ответа — другой', () => {
    const today = chooseHeadline(facts(DAY, [old, planned]), DAY, null)
    expect(today.rest).toEqual([])
    expect([today.lead, ...today.rows].map((fact) => fact?.id)).toContain(today.ask)
    expect(today.ask).toBe(`stale:${old.id}`)

    const next = chooseHeadline(facts(tomorrow, [old, planned]), tomorrow, today.state)
    expect([next.lead, ...next.rows].map((fact) => fact?.id)).toContain(next.ask)
    expect(next.ask).toBe(`triage:${planned.id}`)
  })

  it('ответили — второго сегодня нет, назавтра спросит о другой', () => {
    const { state } = chooseHeadline(facts(DAY, [old, planned]), DAY, null)
    const after = chooseHeadline(facts(DAY, [touched(old), planned]), DAY, state)
    expect(after.rows.map((fact) => fact.id)).toContain(`triage:${planned.id}`)
    expect(after.ask).toBeNull()
    expect(chooseHeadline(facts(tomorrow, [touched(old), planned]), tomorrow, after.state).ask).toBe(
      `triage:${planned.id}`,
    )
  })

  it('«Не сейчас» — неделя тишины, и следующая из списка на её место не встаёт', () => {
    const entries = [planned, quiet('2026-06-10', { title: 'Сад камней' })]
    const { ask, state } = chooseHeadline(facts(DAY, entries), DAY, null)
    expect(ask).toBe(`triage:${planned.id}`)

    let saved: unknown = putOff(state, DAY, `triage:${planned.id}`, true)
    for (let ago = 1; ago < ASK_LATER_DAYS; ago += 1) {
      const day = addDays(DAY, ago)
      const now = chooseHeadline(facts(day, entries), day, saved)
      expect(now.ask).toBeNull()
      saved = now.state
    }
    const day = addDays(DAY, ASK_LATER_DAYS)
    expect(chooseHeadline(facts(day, entries), day, saved).ask).toBe(`triage:${planned.id}`)
  })

  it('«Ещё ждёшь?» крупно не становится, пока есть что сказать', () => {
    const { lead } = chooseHeadline(facts(DAY, [planned]), DAY, null)
    expect(lead?.id).not.toBe(`triage:${planned.id}`)
  })
})

describe('одна запись — один раз (Р-129)', () => {
  const first = quiet('2026-05-10', { title: 'Сад камней' })
  const second = quiet('2026-06-10', { title: 'Тихая гавань' })
  const third = quiet('2026-07-10', { title: 'Долгий свет' })
  const tomorrow = addDays(DAY, 1)

  /** День так, как его видит экран: вопрос выбран по памяти показа, факты — без повторов. */
  function shown(entries: ContentEntry[], day: DateStr, saved: unknown, pinned?: string | null) {
    const data = { episodes: [], sessions: [], cycles: [], entries }
    const question = pinned ?? questionOfDay(todayFacts(data, day), day, saved)
    const { lead, rows, ask, state } = chooseHeadline(headlineFacts(data, day, question), day, saved)
    return { question, ids: [lead, ...rows].flatMap((fact) => fact?.id ?? []), ask, state }
  }

  it('вопрос и предложение про одну запись — предлагается следующая', () => {
    expect(ids(DAY, { entries: [first, second] })).toEqual([`triage:${first.id}`, `suggest:${first.id}`])
    const now = shown([first, second], DAY, null)
    expect(now.ids).toEqual([`suggest:${second.id}`, `triage:${first.id}`])
    expect(now.ask).toBe(`triage:${first.id}`)
  })

  it('единственная запись — остаётся вопрос, предложения нет', () => {
    const now = shown([first], DAY, null)
    expect(now.ids).toEqual([`triage:${first.id}`])
    expect(now.ask).toBe(`triage:${first.id}`)
  })

  it('про разные — оба на месте', () => {
    // Свежая вторая часть понравившегося: разбор о ней ещё не спрашивает, а предложить есть почему.
    const seen = entry({ title: 'Дюна', status: 'done', start: '2026-01', score: 9 })
    const sequel = quiet(addDays(DAY, -3), { title: 'Дюна 2' })
    const entries = [seen, sequel, first]
    expect(ids(DAY, { entries })).toEqual([`triage:${first.id}`, `suggest:${sequel.id}`])
    expect(shown(entries, DAY, null).ids).toEqual([`suggest:${sequel.id}`, `triage:${first.id}`])
  })

  it('ответили «Жду» или «Убрать» — предложение до завтра то же, а новая первая из разбора его не повторяет', () => {
    const { question, state } = shown([first, second, third], DAY, null)
    const touched = { ...first, updatedAt: `${DAY}T09:00:00.000Z` }
    for (const after of [[touched, second, third], [second, third]]) {
      // На том же экране вопрос помнит он сам, после возврата — память показа.
      for (const pinned of [question, undefined]) {
        const now = shown(after, DAY, state, pinned)
        expect(now.ids).toEqual([`suggest:${second.id}`])
        expect(now.ask).toBeNull()
      }
    }
  })

  it('«Не сейчас» — сегодня запись не предлагается; назавтра вопроса нет, и предложить её можно', () => {
    const { state } = shown([first, second], DAY, null)
    const saved = putOff(state, DAY, `triage:${first.id}`, true)
    expect(shown([first, second], DAY, saved).ids).toEqual([`suggest:${second.id}`])
    const next = shown([first, second], tomorrow, saved)
    expect(next.question).toBeNull()
    expect(next.ids).toEqual([`suggest:${first.id}`])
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

  it('демо: в день входа крупно — премьера, строками — болезнь, вопрос и просроченное', () => {
    const data = demo(DAY)
    const facts = factsOn(DAY, { ...data, events: data.cycleEvents, entries: data.content })
    const { lead, rows } = chooseHeadline(facts, DAY, null)
    expect(lead?.title).toBe('Завтра выходит «Ночной экспресс»')
    expect(rows.map((fact) => fact.id.split(':')[0])).toEqual(['series', 'episode', 'triage', 'cycle'])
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
