import { describe, expect, it } from 'vitest'
import { addDays } from '../../shared/core/dates.ts'
import { ulid } from '../../shared/core/id.ts'
import { contentStats, type EntryType } from './content.ts'
import { reasonText } from './labels.ts'
import {
  DISLIKED_BELOW,
  LIKED_FROM,
  seriesKey,
  suggestByReason,
  suggestForToday,
  TYPE_MIN_LEAD,
  TYPE_MIN_SCORES,
  typeLead,
  WAITS_FROM_DAYS,
} from './reasons.ts'
import { upcoming } from './release.ts'
import type { ContentEntry } from '../../app/model.ts'

/** Предложения с причиной (Р-108): правила серии, типа, ожидания и выбор дня. */

const DAY = '2026-09-25'

let n = 0

function entry(over: Partial<ContentEntry> = {}): ContentEntry {
  n += 1
  return {
    id: `e${n}`,
    updatedAt: '2026-09-07T00:00:00.000Z',
    type: 'anime',
    title: `Название ${'абвгдежзик'.charAt(n % 10)}${n}щ`,
    start: '2026-01',
    end: null,
    status: 'done',
    score: 7,
    ...over,
  }
}

const planned = (over: Partial<ContentEntry> = {}) => entry({ status: 'planned', start: null, score: null, ...over })

/** Номер записи, внесённой столько дней назад; полдень — чтобы день не уехал от пояса. */
function addedAgo(days: number, day = DAY): string {
  const [year, month, date] = addDays(day, -days).split('-').map(Number)
  return ulid(new Date(year!, month! - 1, date, 12).getTime() + (n += 1))
}

const scores = (type: EntryType, list: readonly number[]) => list.map((score) => entry({ type, score }))
const times = (count: number, score: number) => Array.from({ length: count }, () => score)
const kinds = (list: readonly ContentEntry[], day = DAY, type: EntryType | null = null) =>
  suggestByReason(list, day, type).map(({ entry: each, reason }) => `${reason.kind}: ${each.title}`)

describe('название без хвоста', () => {
  it.each([
    ['Дюна: Часть вторая', 'Дюна'],
    ['Дюна. Часть вторая', 'Дюна'],
    ['Дюна, часть 2', 'Дюна'],
    ['Дюна: Пророчество', 'Дюна'],
    ['Фрирен 2 сезон', 'Фрирен'],
    ['Фрирен (сезон 2)', 'ФРИРЕН'],
    ['Фрирен 2-й сезон', 'Фрирен'],
    ['Фрирен второй сезон', 'Фрирен'],
    ['Магическая битва 3', 'Магическая битва'],
    ['Магическая битва 2 сезон, часть 2', 'Магическая битва'],
    ['Рокки IV', 'Рокки'],
    ['Рокки IX', 'Рокки'],
    ['Кэйон!! 2', 'Кэйон!!'],
    ['Звёздный путь 2', 'Звездный  путь'],
  ])('«%s» и «%s» — одна серия', (a, b) => {
    expect(seriesKey(a)).toBe(seriesKey(b))
  })

  it.each([
    ['1984', '1984: Начало'],
    ['1984', '2012'],
    ['Мы', 'Мы 2'],
    ['Кэйон!', 'Кэйон!!'],
    ['Дом', 'Домовой'],
  ])('«%s» и «%s» — разные', (a, b) => {
    expect(seriesKey(a)).not.toBe(seriesKey(b))
  })

  it('хвост — отдельное слово, а не конец чужого', () => {
    expect(seriesKey('Такси')).toBe('такси')
    expect(seriesKey('Taxi')).toBe('taxi')
    expect(seriesKey('Ми6')).toBe('ми6')
    expect(seriesKey('Межсезонье')).toBe('межсезонье')
  })
})

describe('та же серия', () => {
  const next = planned({ title: 'Дюна: Часть вторая', type: 'film' })
  const first = (over: Partial<ContentEntry>) => entry({ title: 'Дюна', type: 'film', score: 9, ...over })

  it('последнюю оценил высоко — причина с её названием и оценкой', () => {
    const offers = suggestByReason([first({}), next], DAY)
    expect(offers.map((each) => each.entry.id)).toEqual([next.id])
    expect(reasonText(offers[0]!.reason, DAY)).toBe('та же серия, что «Дюна», — ты поставил 9')
  })

  it(`порог ${LIKED_FROM} включительно, дробная — как есть`, () => {
    expect(kinds([first({ score: LIKED_FROM }), next])).toHaveLength(1)
    expect(kinds([first({ score: LIKED_FROM - 0.1 }), next])).toEqual([])
    expect(reasonText(suggestByReason([first({ score: 8.5 }), next], DAY)[0]!.reason, DAY)).toContain('поставил 8,5')
  })

  it('другой тип — другая серия', () => {
    expect(kinds([first({ type: 'book' }), next])).toEqual([])
  })

  it('без оценки, с кривой оценкой и удалённая причины не дают', () => {
    expect(kinds([first({ score: null }), next])).toEqual([])
    expect(kinds([first({ score: 90 }), next])).toEqual([])
    expect(kinds([first({ deleted: true }), next])).toEqual([])
  })

  it('начатое, но не законченное — не в счёт', () => {
    expect(kinds([first({ status: 'active', start: '2026-05' }), first({}), next])).toHaveLength(1)
  })

  it('решает последняя по началу, а не лучшая', () => {
    const list = [first({ score: 9, start: '2024-03' }), first({ title: 'Дюна 2', score: 7, start: '2025-03' }), next]
    expect(kinds(list)).toEqual([])
    expect(kinds([...list].reverse())).toEqual([])
  })

  it('начаты в одном месяце — последней считается второй сезон', () => {
    const list = [first({ title: 'Дюна 2 сезон', score: 9 }), first({ score: 7 }), next]
    expect(suggestByReason(list, DAY)[0]?.reason).toMatchObject({ kind: 'series', last: { title: 'Дюна 2 сезон' } })
  })

  it('последнюю бросил или оценил низко — не предлагается ни по какой причине', () => {
    const old = planned({ id: addedAgo(100), title: 'Дюна 3', type: 'film' })
    const love = [...scores('film', times(TYPE_MIN_SCORES, 10)), ...scores('game', times(TYPE_MIN_SCORES, 5))]
    expect(kinds([...love, first({ start: '2020-01' }), old])).toEqual(['series: Дюна 3'])
    expect(kinds([...love, first({ start: '2020-01' }), first({ status: 'dropped', score: 9 }), old])).toEqual([])
    expect(kinds([...love, first({ score: DISLIKED_BELOW - 0.1 }), old])).toEqual([])
    expect(kinds([...love, first({ score: DISLIKED_BELOW }), old])).toEqual(['type: Дюна 3'])
  })
})

describe('любимый тип', () => {
  const next = planned({ title: 'Новое' })
  const enough = TYPE_MIN_SCORES

  it('своих и чужих оценок хватает, разрыв есть — оба средних и сколько за ними', () => {
    const list = [...scores('anime', [8, 8, 8, 8, 9]), ...scores('film', [7, 7]), ...scores('game', [7, 7, 6.5]), next]
    const offers = suggestByReason(list, DAY)
    expect(offers.map(({ reason }) => reasonText(reason, DAY))).toEqual([
      'аниме — твоя средняя 8,2 против 6,9 у остального (оценок 5 и 5)',
    ])
  })

  it(`${enough - 1} оценки — мало, ${enough} — хватает, и у типа, и у остальных`, () => {
    const list = (own: number, rest: number) => [...scores('anime', times(own, 9)), ...scores('film', times(rest, 5))]
    expect(kinds([...list(enough, enough), next])).toEqual(['type: Новое'])
    expect(kinds([...list(enough - 1, enough), next])).toEqual([])
    expect(kinds([...list(enough, enough - 1), next])).toEqual([])
  })

  it('разница 0,4 — мало, 0,5 — хватает, и дробями тоже', () => {
    expect(TYPE_MIN_LEAD).toBe(0.5)
    const list = (own: number, rest: number) => [...scores('anime', times(enough, own)), ...scores('film', times(enough, rest))]
    for (const rest of [6, 6.1, 6.4, 6.7, 6.9, 7.3]) {
      const up = (by: number) => Math.round((rest + by) * 10) / 10
      expect(kinds([...list(up(0.5), rest), next])).toEqual(['type: Новое'])
      expect(kinds([...list(up(0.4), rest), next])).toEqual([])
    }
  })

  it('оценки те же, что в «Итогах» за всё время: кривые, удалённые и без даты начала — мимо', () => {
    const list = [
      ...scores('anime', [8, 8.3, 9, 9, 7.6]),
      ...scores('film', [6, 6, 7, 5.5, 6]),
      entry({ score: 99 }),
      entry({ score: 1, deleted: true }),
      entry({ score: 1, start: 'весной' }),
    ]
    const lead = typeLead(list, 'anime')!
    const stats = (keep: (each: ContentEntry) => boolean) => contentStats(list.filter(keep))
    const own = stats((each) => each.type === 'anime')
    const rest = stats((each) => each.type !== 'anime')
    expect([lead.ownCount, lead.restCount]).toEqual([own.scored, rest.scored])
    expect(lead.own).toBeCloseTo(own.averageScore!, 1)
    expect(lead.rest).toBeCloseTo(rest.averageScore!, 1)
  })
})

describe('ждёт', () => {
  it(`${WAITS_FROM_DAYS - 1} дней — рано, ${WAITS_FROM_DAYS} — пора`, () => {
    expect(kinds([planned({ id: addedAgo(WAITS_FROM_DAYS - 1), title: 'Свежее' })])).toEqual([])
    expect(kinds([planned({ id: addedAgo(WAITS_FROM_DAYS), title: 'Давнее' })])).toEqual(['waits: Давнее'])
  })

  it('дольше всех — и с месяцем; прошлый год назван', () => {
    const list = [
      planned({ id: addedAgo(40), title: 'Позже' }),
      planned({ id: addedAgo(190), title: 'Раньше' }),
      planned({ id: addedAgo(60), title: 'Между' }),
    ]
    const offers = suggestByReason(list, DAY)
    expect(offers.map((each) => each.entry.title)).toEqual(['Раньше'])
    expect(reasonText(offers[0]!.reason, DAY)).toBe('ждёт в списке с марта')
    const old = suggestByReason([planned({ id: addedAgo(300) })], DAY)
    expect(reasonText(old[0]!.reason, DAY)).toBe('ждёт в списке с ноября 2025')
  })

  it('день добавления не читается — причины нет', () => {
    expect(kinds([planned({ id: 'import-1' })])).toEqual([])
  })
})

describe('вместе', () => {
  const liked = [...scores('film', times(TYPE_MIN_SCORES, 9)), ...scores('game', times(TYPE_MIN_SCORES, 6))]
  const series = planned({ id: addedAgo(10), title: 'Фрирен 2 сезон' })
  const film = planned({ id: addedAgo(10), title: 'Фильм на вечер', type: 'film' })
  const waits = planned({ id: addedAgo(90), title: 'Старый курс', type: 'course' })
  const before = entry({ title: 'Фрирен', score: 9 })
  const all = [...liked, before, waits, film, series]

  it('порядок причин — серия, тип, ждёт; по одной записи на причину', () => {
    expect(kinds(all)).toEqual(['series: Фрирен 2 сезон', 'type: Фильм на вечер', 'waits: Старый курс'])
  })

  it('одна запись подходит под всё — она одна, без повтора', () => {
    const one = planned({ id: addedAgo(90), title: 'Дюна 2', type: 'film' })
    expect(kinds([...liked, entry({ title: 'Дюна', type: 'film', score: 9 }), one])).toEqual(['series: Дюна 2'])
  })

  it('чип типа сужает выбор, а не сравнение', () => {
    expect(kinds(all, DAY, 'film')).toEqual(['type: Фильм на вечер'])
    expect(kinds(all, DAY, 'course')).toEqual(['waits: Старый курс'])
    expect(kinds(all, DAY, 'book')).toEqual([])
  })

  it('удалённые, начатые и законченные не предлагаются', () => {
    const gone = [
      { ...waits, deleted: true },
      { ...film, status: 'active' as const },
      { ...series, status: 'done' as const },
    ]
    expect(kinds([...liked, before, ...gone])).toEqual([])
  })

  it('ни одной оценки — остаётся «ждёт»; всё внесено вчера — ничего', () => {
    expect(kinds([series, film, waits])).toEqual(['waits: Старый курс'])
    expect(kinds([planned({ id: addedAgo(1) }), planned({ id: addedAgo(1) })])).toEqual([])
    expect(kinds([])).toEqual([])
  })
})

describe('ещё не вышло и «Выходит» — Р-115', () => {
  const liked = [...scores('film', times(TYPE_MIN_SCORES, 9)), ...scores('game', times(TYPE_MIN_SCORES, 6))]
  const before = entry({ title: 'Фрирен', score: 9 })
  const series = planned({ title: 'Фрирен 2 сезон' })
  const film = planned({ title: 'Фильм на вечер', type: 'film' })
  const waits = planned({ id: addedAgo(90), title: 'Старый курс', type: 'course' })
  const ahead = { release: { date: '2026-10' } }
  const yesterday = { release: { date: addDays(DAY, -1) } }

  it('дата впереди — не предлагается ни по одной причине', () => {
    expect(kinds([...liked, before, waits, film, series])).toHaveLength(3)
    expect(kinds([...liked, before, { ...waits, ...ahead }, { ...film, ...ahead }, { ...series, ...ahead }])).toEqual([])
  })

  it('впереди — берётся другая, кому подходит та же причина', () => {
    expect(kinds([before, { ...series, ...ahead }, planned({ title: 'Фрирен 3 сезон' })])).toEqual(['series: Фрирен 3 сезон'])
  })

  it('найденная дата: ни одной вышедшей — нет, есть прошлая — предлагается', () => {
    const found = (...days: string[]) => new Map([[series.id, days.map((day) => ({ day, season: 2, number: null }))]])
    const next = addDays(DAY, 5)
    expect(suggestByReason([before, series], DAY, null, found(next))).toEqual([])
    expect(suggestByReason([before, series], DAY, null, found(addDays(DAY, -2), next))).toHaveLength(1)
  })

  it('на «Сейчас» — без тех, кто в «Выходит»: следующая по причине, а других нет — ничего', () => {
    const out = { ...series, ...yesterday }
    const title = (list: readonly ContentEntry[]) => suggestForToday(list, DAY)?.entry.title ?? null
    expect(title([before, waits, series])).toBe('Фрирен 2 сезон')
    expect(kinds([before, waits, out])[0]).toBe('series: Фрирен 2 сезон')
    expect(title([before, waits, out])).toBe('Старый курс')
    expect(title([before, out])).toBeNull()
    // Та же причина, другая запись — какой бы жребий ни выпал стоящей в «Выходит».
    const others = [3, 4, 5].map((season) => planned({ title: `Фрирен ${season} сезон` }))
    for (const each of others) {
      const list = others.map((other) => (other === each ? other : { ...other, ...yesterday }))
      expect(title([before, waits, ...list])).toBe(each.title)
    }
  })

  it('просмотренное в «Выходит» — новый сезон — причину даёт по-прежнему', () => {
    const found = new Map([[before.id, [{ day: addDays(DAY, 10), season: 2, number: 1 }]]])
    expect(upcoming([before, series], DAY, found).map((each) => each.entry)).toEqual([before])
    expect(suggestForToday([before, series], DAY, found)?.entry).toBe(series)
  })
})

describe('выбор дня', () => {
  const before = entry({ title: 'Фрирен', score: 9 })
  const same = addedAgo(60).slice(0, 10)
  const list = [
    before,
    ...['1', '2', '3', '4', '5', '6', '7', '8'].map((digit) =>
      planned({ id: `${same}${digit.repeat(16)}`, title: `Внесено разом ${digit}щ`, type: 'game' }),
    ),
    ...[2, 3, 4, 5].map((season) => planned({ title: `Фрирен ${season} сезон` })),
  ]
  const pick = (day: string, from: readonly ContentEntry[] = list) =>
    suggestByReason(from, day).map((each) => each.entry.id)

  it('тот же день — тот же ответ при другом порядке записей', () => {
    expect(pick(DAY)).toHaveLength(2)
    expect(pick(DAY)).toEqual(pick(DAY))
    expect(pick(DAY, [...list].reverse())).toEqual(pick(DAY))
    expect(pick(DAY, [...list.slice(5), ...list.slice(0, 5)])).toEqual(pick(DAY))
  })

  it('в другой день — могут быть другие, и у серии, и у внесённых разом', () => {
    const week = Array.from({ length: 14 }, (_, shift) => pick(addDays(DAY, shift)))
    expect(new Set(week.map(([series]) => series)).size).toBeGreaterThan(1)
    expect(new Set(week.map(([, waits]) => waits)).size).toBeGreaterThan(1)
  })

  it('ушла не показанная запись — показанные те же', () => {
    const shown = pick(DAY)
    for (const each of list) {
      if (each === before || shown.includes(each.id)) continue
      expect(pick(DAY, list.filter((other) => other !== each))).toEqual(shown)
    }
  })
})
