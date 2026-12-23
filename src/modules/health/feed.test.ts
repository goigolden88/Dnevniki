import { describe, expect, it } from 'vitest'
import {
  episodeFeed,
  episodeMarkdown,
  measureFeed,
  measureMarkdown,
  sessionFeed,
  sessionMarkdown,
} from './feed.ts'
import type { Episode, Measure, Session, Tag } from '../../app/model.ts'

const at = '2026-09-07T00:00:00.000Z'
const day = '2026-09-10'

const tags: Tag[] = [
  { id: 't1', updatedAt: at, name: 'горло', scope: 'symptom' },
  { id: 't2', updatedAt: at, name: 'насморк', scope: 'symptom', deleted: true },
  { id: 'a1', updatedAt: at, name: 'бег', scope: 'activity' },
]

function episode(id: string, over: Partial<Episode> = {}): Episode {
  return {
    id,
    updatedAt: at,
    title: 'ОРВИ',
    source: 'self',
    start: '2026-09-01',
    end: '2026-09-05',
    symptoms: ['t1', 't2'],
    ...over,
  }
}

describe('episodeFeed', () => {
  const feed = episodeFeed(
    [episode('e1', { note: 'после дождя' }), episode('e2', { end: null, start: '2026-09-08' }), episode('e3', { deleted: true })],
    tags,
    day,
  )

  it('строка на живой эпизод, по дате начала', () => {
    expect(feed.map((each) => [each.id, each.date])).toEqual([
      ['e1', '2026-09-01'],
      ['e2', '2026-09-08'],
    ])
  })

  it('в подписи длительность и источник диагноза', () => {
    expect(feed[0]?.detail).toBe('5 дней · 01.09.2026 — 05.09.2026 · диагноз: сам')
    expect(feed[1]?.detail).toContain('идёт 3-й день')
  })

  it('симптомы ищутся, в том числе с удалённым тегом', () => {
    expect(feed[0]?.extra).toBe('горло насморк после дождя')
    expect(feed[0]?.link).toBe('/episode/e1')
  })

  it('markdown — хронология с симптомами', () => {
    const text = episodeMarkdown([episode('e1')], tags, day)
    expect(text).toContain('## Болезни')
    expect(text).toContain('- ОРВИ — 5 дней · 01.09.2026 — 05.09.2026; диагноз: сам; симптомы: горло, насморк')
    expect(episodeMarkdown([], tags, day)).toContain('Эпизодов нет.')
  })
})

/** Неделя 04–10.09.2026: первый и последний день — внутри. */
const week = { from: '2026-09-04', to: '2026-09-10' }

describe('markdown за период', () => {
  it('болезнь — задевшая период; идущая, начатая до него, — внутри', () => {
    const text = episodeMarkdown(
      [
        episode('e1', { title: 'Кончилась до', start: '2026-08-01', end: '2026-09-03' }),
        episode('e2', { title: 'Кончилась в первый день', start: '2026-08-01', end: '2026-09-04' }),
        episode('e3', { title: 'Идёт', start: '2026-07-01', end: null }),
        episode('e4', { title: 'Началась в последний день', start: '2026-09-10', end: '2026-09-12' }),
        episode('e5', { title: 'Кривая', start: 'летом', end: null }),
      ],
      tags,
      day,
      week,
    )
    expect(text).not.toContain('Кончилась до')
    expect(text).toContain('Кончилась в первый день')
    expect(text).toContain('Идёт')
    expect(text).toContain('Началась в последний день')
    expect(text).not.toContain('Кривая')
  })

  it('измерения — по дню, кривая дата в период не попадает', () => {
    const text = measureMarkdown(
      [
        { id: 'm1', updatedAt: at, metric: 'weight', date: '2026-09-03', value: 71 },
        { id: 'm2', updatedAt: at, metric: 'weight', date: '2026-09-04', value: 72 },
        { id: 'm3', updatedAt: at, metric: 'weight', date: '2026-09-10', value: 73 },
        { id: 'm4', updatedAt: at, metric: 'weight', date: 'вчера', value: 74 },
      ],
      week,
    )
    expect(text).not.toContain('71 кг')
    expect(text).toContain('- 04.09.2026 — 72 кг')
    expect(text).toContain('- 10.09.2026 — 73 кг')
    expect(text).not.toContain('74 кг')
  })

  it('тренировки — по дню', () => {
    const sessions: Session[] = [
      { id: 's1', updatedAt: at, activity: 'a1', date: '2026-09-03', durationMin: 10 },
      { id: 's2', updatedAt: at, activity: 'a1', date: '2026-09-04', durationMin: 20 },
      { id: 's3', updatedAt: at, activity: 'a1', date: '2026-09-10', durationMin: 30 },
    ]
    const text = sessionMarkdown(sessions, tags, week)
    expect(text).not.toContain('10 мин')
    expect(text).toContain('- 04.09.2026 — бег · 20 мин')
    expect(text).toContain('- 10.09.2026 — бег · 30 мин')
  })

  it('пусто за период — та же строка, что у пустого раздела', () => {
    const before = { from: '2020-01-01', to: '2020-01-07' }
    expect(episodeMarkdown([episode('e1')], tags, day, before)).toContain('Эпизодов нет.')
    expect(
      measureMarkdown([{ id: 'm1', updatedAt: at, metric: 'weight', date: day, value: 70 }], before),
    ).toContain('Измерений нет.')
    expect(
      sessionMarkdown([{ id: 's1', updatedAt: at, activity: 'a1', date: day }], tags, before),
    ).toContain('Тренировок нет.')
  })
})

describe('measureFeed', () => {
  const measures: Measure[] = [
    { id: 'm1', updatedAt: at, metric: 'weight', date: '2026-09-02', value: 75 },
    { id: 'm2', updatedAt: at, metric: 'bp', date: '2026-09-03', value: 120, value2: 80, note: 'утром' },
    { id: 'm3', updatedAt: at, metric: 'weight', date: '2026-08-01', value: 76, deleted: true },
  ]

  it('название — метрика со значением', () => {
    const feed = measureFeed(measures)
    expect(feed.map((each) => each.title)).toEqual(['Вес 75 кг', 'Давление 120/80'])
    expect(feed[1]?.detail).toBe('утром')
  })

  it('тап ведёт к самой записи — Р-97', () => {
    expect(measureFeed(measures).map((each) => each.link)).toEqual([
      '/health?open=m1',
      '/health?open=m2',
    ])
  })

  it('markdown — по метрикам', () => {
    const text = measureMarkdown(measures)
    expect(text).toContain('### Вес')
    expect(text).toContain('- 02.09.2026 — 75 кг')
    expect(text).toContain('- 03.09.2026 — 120/80 · утром')
    expect(text).not.toContain('76')
  })
})

describe('sessionFeed', () => {
  const sessions: Session[] = [
    { id: 's1', updatedAt: at, activity: 'a1', date: '2026-09-04', durationMin: 40, distanceKm: 7.5 },
    { id: 's2', updatedAt: at, activity: 'нет-такого', date: '2026-09-05' },
    { id: 's3', updatedAt: at, activity: 'a1', date: '2026-09-06', deleted: true },
  ]

  it('вид по тегу, длительность и дистанция в подписи', () => {
    const feed = sessionFeed(sessions, tags)
    expect(feed.map((each) => [each.title, each.detail])).toEqual([
      ['бег', '40 мин · 7,5 км'],
      ['Вид не найден', ''],
    ])
  })

  it('тап ведёт к самой записи — Р-97', () => {
    expect(sessionFeed(sessions, tags).map((each) => each.link)).toEqual([
      '/health?open=s1',
      '/health?open=s2',
    ])
  })

  it('markdown — новыми сверху', () => {
    const text = sessionMarkdown(sessions, tags)
    expect(text.indexOf('05.09.2026')).toBeLessThan(text.indexOf('04.09.2026'))
    expect(text).toContain('- 04.09.2026 — бег · 40 мин · 7,5 км')
  })
})
