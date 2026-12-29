import { describe, expect, it } from 'vitest'
import {
  contentInPeriod,
  finishedInPeriod,
  contentStats,
  editedEntry,
  END_UNKNOWN_DAYS,
  entryChanges,
  filterEntries,
  finishPatch,
  freshUnrated,
  groupByMonth,
  hasUndated,
  isBack,
  isPlannedFilm,
  keepAvailable,
  lastSign,
  monthRanges,
  monthsOf,
  parseScore,
  placedEntries,
  reopenPatch,
  returnedEntry,
  SCORE_NUMBERS,
  scoreAfterHalf,
  scoreAfterNumber,
  scoreBucket,
  scoreMarks,
  sameTitle,
  searchEntries,
  SIMILAR_FROM,
  SIMILAR_LIMIT,
  similarTitles,
  sortEntries,
  scoreOf,
  scoreRejected,
  staleDays,
  staleWatching,
  startForStatus,
  startOf,
  startPatch,
  statusForMonth,
  SUGGEST_COUNT,
  suggestPlanned,
  unrated,
  unratedWith,
  watching,
  watchingWith,
  yearsOf,
} from './content.ts'
import type { ContentEntry } from '../../app/model.ts'

const T = '2026-09-07T00:00:00.000Z'

function entry(over: Partial<ContentEntry> = {}): ContentEntry {
  return {
    id: 'c1',
    updatedAt: T,
    type: 'anime',
    title: 'Магическая битва 3',
    start: '2026-01',
    end: null,
    status: 'done',
    score: 7,
    ...over,
  }
}

describe('«Что посмотреть?»', () => {
  const planned = (id: string) => entry({ id, title: id, status: 'planned', start: null, score: null })
  const ids = (list: ContentEntry[]) => list.map((each) => each.id).sort()

  it('только «к просмотру», без удалённых', () => {
    const list = [
      planned('a'),
      planned('b'),
      entry({ id: 'c', status: 'active' }),
      entry({ id: 'd', status: 'done' }),
      entry({ id: 'e', status: 'dropped' }),
      { ...planned('f'), deleted: true },
    ]
    expect(ids(suggestPlanned(list))).toEqual(['a', 'b'])
  })

  it(`больше ${SUGGEST_COUNT} — ровно ${SUGGEST_COUNT} разных`, () => {
    const list = ['a', 'b', 'c', 'd', 'e', 'f'].map(planned)
    for (let run = 0; run < 50; run += 1) {
      expect(new Set(ids(suggestPlanned(list))).size).toBe(SUGGEST_COUNT)
    }
  })

  it('пусто — пусто', () => {
    expect(suggestPlanned([entry({ status: 'done' })])).toEqual([])
  })

  it('выбор задаёт случайность', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map(planned)
    expect(ids(suggestPlanned(list, [], () => 0))).toEqual(['a', 'b', 'c'])
    expect(ids(suggestPlanned(list, [], () => 0.999))).not.toEqual(['a', 'b', 'c'])
  })

  it('прошлый набор не повторяется, когда есть из чего', () => {
    const list = ['a', 'b', 'c', 'd'].map(planned)
    const next = suggestPlanned(list, ['a', 'b', 'c'], () => 0)
    expect(next).toHaveLength(SUGGEST_COUNT)
    expect(ids(next)).not.toEqual(['a', 'b', 'c'])
    expect(new Set(ids(next)).size).toBe(SUGGEST_COUNT)
  })

  it('не из чего выбрать другое — тот же набор', () => {
    const list = ['a', 'b'].map(planned)
    expect(ids(suggestPlanned(list, ['a', 'b']))).toEqual(['a', 'b'])
  })
})

describe('зависшее в «смотрю» — Р-58', () => {
  const TODAY = '2026-09-11'
  const OLD = '2026-01-01T10:00:00.000Z'
  const active = (over: Partial<ContentEntry>) => entry({ status: 'active', score: null, updatedAt: OLD, ...over })

  it('месячная дата начала — последним днём месяца', () => {
    expect(lastSign(active({ start: '2026-05' }))).toBe('2026-05-31')
  })

  it('поздняя правка главнее начала', () => {
    expect(lastSign(active({ start: '2026-01', updatedAt: '2026-08-20T10:00:00.000Z' }))).toBe('2026-08-20')
  })

  it('нечитаемое начало — остаётся правка', () => {
    expect(lastSign(active({ start: 'чепуха' }))).toBe('2026-01-01')
  })

  it.each(['anime', 'series', 'film'] as const)('%s — через 30 дней включительно — Р-110', (type) => {
    expect(staleDays(active({ type, start: '2026-08-13' }), TODAY)).toBeNull()
    expect(staleDays(active({ type, start: '2026-08-12' }), TODAY)).toBe(30)
  })

  it.each(['game', 'book', 'course'] as const)('%s — через 90 дней включительно — Р-110', (type) => {
    expect(staleDays(active({ type, start: '2026-06-14' }), TODAY)).toBeNull()
    expect(staleDays(active({ type, start: '2026-06-13' }), TODAY)).toBe(90)
  })

  it('начато месяцем — тридцать дней с его последнего дня', () => {
    const series = active({ type: 'series', start: '2026-08' })
    expect(staleDays(series, '2026-09-29')).toBeNull()
    expect(staleDays(series, '2026-09-30')).toBe(30)
  })

  it('серия впереди — молчит, сколько бы ни прошло; то же до премьеры и в её месяц', () => {
    const old = { type: 'series', start: '2026-01' } as const
    const tomorrow = '2026-09-12'
    expect(staleDays(active(old), TODAY)).toBe(223)
    expect(staleDays(active({ ...old, release: { date: '2026-07-04', weekly: true } }), TODAY)).toBeNull()
    expect(staleDays(active({ ...old, release: { date: tomorrow } }), TODAY)).toBeNull()
    expect(staleDays(active({ ...old, release: { date: TODAY } }), TODAY)).toBeNull()
    expect(staleDays(active({ ...old, release: { date: '2026-09' } }), TODAY)).toBeNull()
    expect(staleDays(active({ ...old, type: 'game', release: { date: tomorrow } }), TODAY)).toBeNull()
  })

  it('серии кончились — отсчёт от последней вышедшей', () => {
    const watched = (release: ContentEntry['release']) =>
      staleDays(active({ type: 'series', start: '2026-01', ...(release && { release }) }), TODAY)
    // Три серии: последняя через две недели после первой — 13 и 12 августа.
    expect(watched({ date: '2026-07-30', weekly: true, count: 3 })).toBeNull()
    expect(watched({ date: '2026-07-29', weekly: true, count: 3 })).toBe(30)
    // Число серий не задано — последней считается тринадцатая.
    expect(watched({ date: '2026-05-21', weekly: true })).toBeNull()
    expect(watched({ date: '2026-05-20', weekly: true })).toBe(30)
    expect(watched({ date: '2026-08-13' })).toBeNull()
    expect(watched({ date: '2026-08-12' })).toBe(30)
    // Месяц без дня — последним днём (Р-25).
    expect(watched({ date: '2026-08' })).toBeNull()
    expect(watched({ date: '2026-07' })).toBe(42)
  })

  it('правка позже последней серии — отсчёт от правки', () => {
    const release = { date: '2026-07-01' }
    const edited = active({ type: 'series', start: '2026-01', release, updatedAt: '2026-08-20T10:00:00.000Z' })
    expect(staleDays(edited, TODAY)).toBeNull()
    expect(staleDays(edited, '2026-09-19')).toBe(30)
  })

  it('месяц начала считается в пользу записи: май — 103 дня, а не 133', () => {
    expect(staleDays(active({ start: '2026-05' }), TODAY)).toBe(103)
  })

  it('спрашивают только о «смотрю» и только о живых', () => {
    expect(staleDays(active({ start: '2026-01', status: 'done' }), TODAY)).toBeNull()
    expect(staleDays(active({ start: '2026-01', deleted: true }), TODAY)).toBeNull()
  })

  it('самые давние первыми, свежие не попадают', () => {
    const list = staleWatching(
      [
        active({ id: 'may', start: '2026-05' }),
        active({ id: 'jan', start: '2026-01' }),
        active({ id: 'aug', start: '2026-08' }),
      ],
      TODAY,
    )
    expect(list.map((each) => each.entry.id)).toEqual(['jan', 'may'])
  })
})

describe('«Досмотрел» и «Бросил» — Р-103', () => {
  const TODAY = '2026-09-11'
  const OLD = '2026-01-01T10:00:00.000Z'
  const active = (over: Partial<ContentEntry>) => entry({ status: 'active', score: null, updatedAt: OLD, ...over })
  // Порог — ровно END_UNKNOWN_DAYS: с 13 июня 90 дней, с 14-го — 89.
  const fresh = active({ start: '2026-06-14' })
  const stale = active({ start: '2026-06-13' })

  it('«Досмотрел» у независшей — окончание сегодня, днём', () => {
    expect(finishPatch(fresh, 'done', TODAY)).toEqual({ status: 'done', end: TODAY })
  })

  it('прежнее окончание у независшей заменяется на сегодня', () => {
    const dated = { ...fresh, end: '2026-07' }
    expect({ ...dated, ...finishPatch(dated, 'done', TODAY) }).toMatchObject({ status: 'done', end: TODAY })
  })

  it('«Досмотрел» у зависшей даты не ставит, прежняя остаётся', () => {
    expect(staleDays(stale, TODAY)).toBe(END_UNKNOWN_DAYS)
    expect(finishPatch(stale, 'done', TODAY)).toEqual({ status: 'done' })
    const dated = { ...stale, end: '2026-07' }
    expect({ ...dated, ...finishPatch(dated, 'done', TODAY) }).toMatchObject({ status: 'done', end: '2026-07' })
  })

  it('про сериал уже спрашивают, а «Досмотрел» ещё пишет сегодня: 45-й день — да, 90-й — нет — Р-110', () => {
    const series = active({ type: 'series', start: '2026-07-28' })
    expect(staleDays(series, TODAY)).toBe(45)
    expect(finishPatch(series, 'done', TODAY)).toEqual({ status: 'done', end: TODAY })
    expect(finishPatch(active({ type: 'series', start: '2026-06-13' }), 'done', TODAY)).toEqual({ status: 'done' })
  })

  it('«Бросил» — сегодня и у зависшей', () => {
    expect(finishPatch(stale, 'dropped', TODAY)).toEqual({ status: 'dropped', end: TODAY })
  })
})

describe('просмотренное без оценки', () => {
  const done = (id: string, updatedAt: string, over: Partial<ContentEntry> = {}) =>
    entry({ id, title: id, score: null, updatedAt, ...over })

  it('только живые «просмотрено» без оценки', () => {
    const list = [
      done('a', T),
      done('scored', T, { score: 8 }),
      done('gone', T, { deleted: true }),
      done('dropped', T, { status: 'dropped' }),
      done('active', T, { status: 'active' }),
      done('planned', T, { status: 'planned' }),
      done('broken', T, { score: 42 }),
    ]
    expect(unrated(list).map((each) => each.id)).toEqual(['a', 'broken'])
  })

  it('свежие правки сверху', () => {
    const list = [
      done('old', '2026-01-01T10:00:00.000Z'),
      done('new', '2026-09-01T10:00:00.000Z'),
      done('mid', '2026-05-01T10:00:00.000Z'),
    ]
    expect(unrated(list).map((each) => each.id)).toEqual(['new', 'mid', 'old'])
  })

  it('оценённая здесь стоит на прежнем месте, удалённая и ушедшая из «просмотрено» — нет — Р-107', () => {
    const list = [
      done('new', '2026-09-01T10:00:00.000Z'),
      done('mid', '2026-05-01T10:00:00.000Z'),
      done('old', '2026-01-01T10:00:00.000Z'),
    ]
    const rated = new Map([['mid', list[1]!]])
    // Оценка — тоже правка: по времени записи карточка уехала бы наверх.
    const now = (over: Partial<ContentEntry>) =>
      list.map((each) => (each.id === 'mid' ? { ...each, score: 8, updatedAt: '2026-09-11T10:00:00.000Z', ...over } : each))
    const ids = (entries: ContentEntry[]) => entries.map((each) => each.id)

    expect(ids(unratedWith(now({}), rated))).toEqual(['new', 'mid', 'old'])
    // Оценку убрали обратно — место то же.
    expect(ids(unratedWith(now({ score: null }), rated))).toEqual(['new', 'mid', 'old'])
    expect(ids(unratedWith(now({ deleted: true }), rated))).toEqual(['new', 'old'])
    expect(ids(unratedWith(now({ status: 'active' }), rated))).toEqual(['new', 'old'])
    // В числе у заголовка её нет, и после ухода с экрана — тоже.
    expect(ids(unrated(now({})))).toEqual(['new', 'old'])
  })

  it('закрытая здесь стоит наверху, а не в «Без оценки»; ушла сверху — появляется — Р-113', () => {
    const list = [done('new', '2026-09-01T10:00:00.000Z'), done('old', '2026-01-01T10:00:00.000Z')]
    const closed = new Set(['new'])
    const ids = (entries: ContentEntry[]) => entries.map((each) => each.id)

    expect(ids(watchingWith(list, closed))).toEqual(['new'])
    expect(ids(unratedWith(list, new Map(), closed))).toEqual(['old'])
    expect(ids(unrated(list, closed))).toEqual(['old'])
    // Оценённая внизу раньше, потом возвращённая и закрытая наверху, — тоже одна.
    expect(ids(unratedWith(list, new Map([['new', list[0]!]]), closed))).toEqual(['old'])

    expect(ids(unratedWith(list, new Map(), new Set()))).toEqual(['new', 'old'])
  })

  it('напоминание — только о правленном не раньше дня включения', () => {
    const list = [
      done('before', '2026-09-09T10:00:00.000Z'),
      done('same', '2026-09-10T10:00:00.000Z'),
      done('after', '2026-09-11T10:00:00.000Z'),
      done('scored', '2026-09-11T10:00:00.000Z', { score: 6 }),
      done('broken', 'не время'),
    ]
    expect(freshUnrated(list, '2026-09-10').map((each) => each.id)).toEqual(['after', 'same'])
  })
})

describe('startOf', () => {
  it('берёт и месяц, и полный день — Р-25', () => {
    expect(startOf(entry({ start: '2026-01' }))).toBe('2026-01')
    expect(startOf(entry({ start: '2026-01-05' }))).toBe('2026-01-05')
  })

  it('пустая и испорченная дата — null, а не выдуманный день', () => {
    expect(startOf(entry({ start: null }))).toBeNull()
    expect(startOf(entry({ start: 'когда-то весной' }))).toBeNull()
    expect(startOf(entry({ start: '2026-13' }))).toBeNull()
  })
})

describe('sortEntries', () => {
  it('новые сверху, разная точность даты порядок не ломает', () => {
    const list = sortEntries([
      entry({ id: 'c', start: '2026-01' }),
      entry({ id: 'a', start: '2026-02' }),
      entry({ id: 'b', start: '2026-01-05' }),
    ])
    expect(list.map((each) => each.id)).toEqual(['a', 'b', 'c'])
  })

  it('запись без даты уходит вниз, а не считается самой старой', () => {
    const list = sortEntries([
      entry({ id: 'нет даты', start: null }),
      entry({ id: 'есть', start: '2020-01' }),
    ])
    expect(list.map((each) => each.id)).toEqual(['есть', 'нет даты'])
  })

  it('при одной дате — по названию', () => {
    const list = sortEntries([
      entry({ id: 'я', title: 'Ясон' }),
      entry({ id: 'а', title: 'Аниме' }),
    ])
    expect(list.map((each) => each.id)).toEqual(['а', 'я'])
  })

  it('«к просмотру» выходит по алфавиту само собой: даты у намерений нет', () => {
    const list = sortEntries([
      entry({ id: 'б', status: 'planned', start: null, title: 'Берсерк' }),
      entry({ id: 'а', status: 'planned', start: null, title: 'Аватар' }),
    ])
    expect(list.map((each) => each.title)).toEqual(['Аватар', 'Берсерк'])
  })

  it('исходный список не трогается', () => {
    const all = [entry({ id: 'б', start: '2026-01' }), entry({ id: 'а', start: '2026-02' })]
    sortEntries(all)
    expect(all.map((each) => each.id)).toEqual(['б', 'а'])
  })
})

describe('sameTitle — запись с таким названием уже есть', () => {
  const list = [
    entry({ id: 'a', title: 'Фрирен', titleOrig: 'Sousou no Frieren' }),
    entry({ id: 'b', title: 'Берсерк' }),
    entry({ id: 'c', title: 'Фрирен', deleted: true }),
  ]

  it('регистр, «ё/е» и лишние пробелы не в счёт', () => {
    expect(sameTitle(list, '  фРИРЕН ').map((each) => each.id)).toEqual(['a'])
    expect(sameTitle([entry({ id: 'e', title: 'Тёмный рыцарь' })], 'темный  рыцарь')).toHaveLength(1)
  })

  it('новое название — совпадений нет', () => {
    expect(sameTitle(list, 'Монстр')).toEqual([])
  })

  it('оригинальное название не сравнивается', () => {
    expect(sameTitle(list, 'Sousou no Frieren')).toEqual([])
  })

  it('надгробия не в счёт', () => {
    expect(sameTitle([list[2]!], 'Фрирен')).toEqual([])
  })

  it('правимая запись о себе не предупреждает', () => {
    expect(sameTitle(list, 'Фрирен', 'a')).toEqual([])
  })

  it('пустое название ни с чем не совпадает', () => {
    expect(sameTitle([entry({ title: '' })], '  ')).toEqual([])
  })
})

describe('searchEntries — лупа в шапке, Р-133', () => {
  const ids = (list: ContentEntry[]) => list.map((each) => each.id)

  it('находит в любом статусе, типе и годе', () => {
    const list = [
      entry({ id: 'done', title: 'Маяк', status: 'done', start: '2026-03' }),
      entry({ id: 'active', title: 'Маяк', status: 'active', type: 'game', start: '2026-02' }),
      entry({ id: 'dropped', title: 'Маяк', status: 'dropped', type: 'book', start: '2024-11-05' }),
      entry({ id: 'planned', title: 'Маяк', status: 'planned', type: 'film', start: null }),
      entry({ id: 'мимо', title: 'Гавань' }),
      { ...entry({ id: 'удалена', title: 'Маяк' }), deleted: true as const },
    ]
    expect(ids(searchEntries(list, 'маяк'))).toEqual(['done', 'active', 'dropped', 'planned'])
  })

  it('регистр, «ё» и «е», лишние пробелы не в счёт; ищется и оригинальное название', () => {
    const list = [entry({ id: 'ё', title: 'Ёлки  2', titleOrig: 'Fir Trees' })]
    expect(ids(searchEntries(list, '  ЕЛКИ 2 '))).toEqual(['ё'])
    expect(ids(searchEntries([entry({ id: 'е', title: 'Елки' })], 'ёлки'))).toEqual(['е'])
    expect(ids(searchEntries(list, 'fir'))).toEqual(['ё'])
    expect(ids(searchEntries(list, 'trees'))).toEqual(['ё'])
  })

  it('сначала начинающиеся с набранного; внутри новые раньше, без даты — последними', () => {
    const list = [
      entry({ id: 'внутри-без-даты', title: 'Старая битва', status: 'planned', start: null }),
      entry({ id: 'внутри-новая', title: 'Магическая битва', start: '2026-05-02' }),
      entry({ id: 'с-начала-без-даты', title: 'Битва', status: 'planned', start: null }),
      entry({ id: 'с-начала-старая', title: 'Битва 1', start: '2020-01' }),
      entry({ id: 'с-начала-новая', title: 'Прочее', titleOrig: 'Битва 2', start: '2021-01-09' }),
    ]
    expect(ids(searchEntries(list, 'битва'))).toEqual([
      'с-начала-новая',
      'с-начала-старая',
      'с-начала-без-даты',
      'внутри-новая',
      'внутри-без-даты',
    ])
  })

  it('пустой запрос — пусто, а не весь список; одной буквы довольно', () => {
    expect(searchEntries([entry()], '')).toEqual([])
    expect(searchEntries([entry()], '   ')).toEqual([])
    expect(searchEntries([entry()], 'м')).toHaveLength(1)
  })
})

describe('similarTitles — «Похожие уже есть», Р-101', () => {
  const ids = (list: ContentEntry[]) => list.map((each) => each.id)

  it('регистр, «ё/е» и лишние пробелы не в счёт', () => {
    const list = [entry({ id: 'ё', title: 'Ёлки 2' })]
    expect(ids(similarTitles(list, 'ЕЛКИ'))).toEqual(['ё'])
    expect(ids(similarTitles(list, '  ёлки   2 '))).toEqual(['ё'])
    expect(ids(similarTitles([entry({ id: 'е', title: 'Елки' })], 'Ёлки'))).toEqual(['е'])
  })

  it('ищет внутри названия и оригинального названия', () => {
    const list = [
      entry({ id: 'ф', title: 'Фрирен', titleOrig: 'Sousou no Frieren' }),
      entry({ id: 'б', title: 'Берсерк' }),
    ]
    expect(ids(similarTitles(list, 'frieren'))).toEqual(['ф'])
    expect(ids(similarTitles(list, 'рир'))).toEqual(['ф'])
    expect(similarTitles(list, 'Монстр')).toEqual([])
  })

  it('сначала начинающиеся с введённого, внутри — свежие правки выше', () => {
    const list = [
      entry({ id: 'внутри-новая', title: 'Новая Битва', updatedAt: '2026-12-01T00:00:00.000Z' }),
      entry({ id: 'с-начала-старая', title: 'Битва героев', updatedAt: '2026-01-01T00:00:00.000Z' }),
      entry({ id: 'с-начала-новая', title: 'Битва 2', updatedAt: '2026-06-01T00:00:00.000Z' }),
      entry({ id: 'внутри-старая', title: 'Магическая битва', updatedAt: '2025-01-01T00:00:00.000Z' }),
    ]
    expect(ids(similarTitles(list, 'битва'))).toEqual([
      'с-начала-новая',
      'с-начала-старая',
      'внутри-новая',
      'внутри-старая',
    ])
  })

  it(`не больше ${SIMILAR_LIMIT}`, () => {
    const many = Array.from({ length: SIMILAR_LIMIT + 3 }, (_, i) =>
      entry({ id: `n${i}`, title: `Наруто ${i}` }),
    )
    expect(similarTitles(many, 'наруто')).toHaveLength(SIMILAR_LIMIT)
    expect(similarTitles(many, 'наруто', undefined, 2)).toHaveLength(2)
  })

  it(`меньше ${SIMILAR_FROM} знаков — пусто`, () => {
    const list = [entry({ id: 'д', title: 'Дюна' })]
    expect(similarTitles(list, 'д'.repeat(SIMILAR_FROM - 1))).toEqual([])
    expect(similarTitles(list, ' Д ')).toEqual([])
    expect(ids(similarTitles(list, 'дю'))).toEqual(['д'])
  })

  it('точное совпадение тоже входит', () => {
    expect(ids(similarTitles([entry({ id: 'д', title: 'Дюна' })], 'дюна'))).toEqual(['д'])
  })

  it('удалённые и сама правимая запись не входят', () => {
    const list = [
      entry({ id: 'я', title: 'Дюна' }),
      entry({ id: 'дубль', title: 'Дюна 2' }),
      entry({ id: 'удалена', title: 'Дюна 3', deleted: true }),
    ]
    expect(ids(similarTitles(list, 'дюна', 'я'))).toEqual(['дубль'])
  })
})

describe('watching', () => {
  const all = [
    entry({ id: 'смотрю', status: 'active', score: null }),
    entry({ id: 'хочу', status: 'planned', start: null, score: null }),
    entry({ id: 'бросил', status: 'dropped' }),
    entry({ id: 'посмотрел', status: 'done' }),
  ]

  it('только active', () => {
    expect(watching(all).map((each) => each.id)).toEqual(['смотрю'])
  })

  it('надгробия не попадают', () => {
    expect(watching([entry({ status: 'active', deleted: true })])).toHaveLength(0)
  })
})

describe('«Смотрю сейчас» с закрытыми здесь — Р-104', () => {
  const active = (id: string, start: string) => entry({ id, title: id, start, status: 'active', score: null })
  const all = [active('старая', '2026-01'), active('новая', '2026-03'), active('средняя', '2026-02')]
  const put = (over: Partial<ContentEntry>) =>
    all.map((each) => (each.id === 'средняя' ? { ...each, ...over } : each))
  const ids = (list: ContentEntry[]) => list.map((each) => each.id)
  const closed = new Set(['средняя'])

  it('закрытая здесь — на прежнем месте, досмотрена она или брошена', () => {
    const before = ids(watching(all))
    expect(before).toEqual(['новая', 'средняя', 'старая'])
    expect(ids(watchingWith(put({ status: 'done', end: '2026-09-11' }), closed))).toEqual(before)
    expect(ids(watchingWith(put({ status: 'dropped', end: '2026-09-11' }), closed))).toEqual(before)
  })

  it('удалённая — нет', () => {
    expect(ids(watchingWith(put({ status: 'done', deleted: true }), closed))).toEqual(['новая', 'старая'])
  })

  it('вернувшаяся в «смотрю» — один раз', () => {
    expect(ids(watchingWith(all, closed))).toEqual(['новая', 'средняя', 'старая'])
  })

  it('ушедшая в «к просмотру» — нет', () => {
    expect(ids(watchingWith(put({ status: 'planned' }), closed))).toEqual(['новая', 'старая'])
  })

  it('без закрытых — то же, что watching', () => {
    const list = put({ status: 'done' })
    expect(watchingWith(list, new Set())).toEqual(watching(list))
  })
})

describe('isBack — забыть ли закрытую здесь', () => {
  const [active, planned, done, dropped] = (['active', 'planned', 'done', 'dropped'] as const).map((status) =>
    entry({ status }),
  ) as [ContentEntry, ContentEntry, ContentEntry, ContentEntry]

  it('закрыта — помнить, снова «смотрю» — забыть', () => {
    expect(isBack(active, done, done)).toBe(false)
    expect(isBack(active, active, active)).toBe(true)
  })

  it('в карточке лупы открыли «Правку»: стоит по прежней «смотрю», но закрыта — помнить, Р-134', () => {
    expect(isBack(active, active, done)).toBe(false)
    expect(isBack(active, active, dropped)).toBe(false)
  })

  it('«Правка» открыта в закрытой, а «смотрю» вернули с другого устройства — помнить, пока форма стоит', () => {
    expect(isBack(active, done, active)).toBe(false)
  })

  it('из «к просмотру»: вернулась туда — забыть, хотя карточка стоит по другой', () => {
    expect(isBack(planned, planned, done)).toBe(false)
    expect(isBack(planned, done, planned)).toBe(true)
    expect(isBack(planned, active, active)).toBe(true)
  })

  it('записи больше нет — помнить незачем только у стоящей «смотрю»', () => {
    expect(isBack(active, active, undefined)).toBe(true)
    expect(isBack(active, undefined, undefined)).toBe(false)
  })
})

describe('«Отменить» — Р-104', () => {
  const TODAY = '2026-09-11'
  const undo = (before: ContentEntry, now: ContentEntry, rated?: { score: number | null }) => ({
    ...now,
    ...reopenPatch({ ...before, ...(rated === undefined ? {} : { rated: rated.score }) }, now),
  })

  it('возвращает «смотрю» и пустое окончание', () => {
    const before = entry({ status: 'active', start: '2026-09', updatedAt: `${TODAY}T08:00:00.000Z` })
    const closed = { ...before, ...finishPatch(before, 'done', TODAY) }
    expect(closed).toMatchObject({ status: 'done', end: TODAY })
    expect(undo(before, closed)).toEqual(before)
  })

  it('прежнее окончание возвращается тем же', () => {
    const before = entry({ status: 'active', start: '2026-09', end: '2026-07' })
    expect(undo(before, { ...before, ...finishPatch(before, 'dropped', TODAY) })).toEqual(before)
  })

  it('появившееся после тапа не трогает', () => {
    const before = entry({ status: 'active', start: '2026-09', score: null })
    const synced = {
      ...before,
      ...finishPatch(before, 'done', TODAY),
      score: 9,
      comment: 'с другого устройства',
      titleOrig: 'Jujutsu Kaisen',
    }
    expect(undo(before, synced)).toEqual({ ...synced, status: 'active', end: null })
  })

  it('оценка из этой же строки — к прежней, комментарий цел — Р-107', () => {
    for (const score of [null, 7.3]) {
      const before = entry({ status: 'active', start: '2026-09', score, comment: 'до середины' })
      const closed = { ...before, ...finishPatch(before, 'done', TODAY) }
      expect(undo(before, { ...closed, score: 8.5 }, { score: 8.5 })).toEqual(before)
      // Поставили и убрали там же — прежняя всё равно возвращается.
      expect(undo(before, { ...closed, score: null }, { score: null })).toEqual(before)
    }
  })

  it('оценку из строки успели поменять где-то ещё — остаётся та, что поменяли', () => {
    const before = entry({ status: 'active', start: '2026-09', score: null })
    const synced = { ...before, ...finishPatch(before, 'done', TODAY), score: 9 }
    expect(undo(before, synced, { score: 8 })).toEqual({ ...synced, status: 'active', end: null })
  })

  // ─ «Посмотрел» у фильма из «к просмотру» — Р-131
  const wish = entry({ type: 'film', status: 'planned', start: null, end: null, score: null })
  const seen = (before: ContentEntry) => ({ ...before, ...finishPatch(before, 'done', TODAY) })

  it('«Посмотрел» — «просмотрено», начало и окончание — сегодня, какая бы дата ни лежала', () => {
    for (const start of [null, '2026-05', '2020-01-14', 'весной']) {
      expect(seen({ ...wish, start })).toEqual({ ...wish, status: 'done', start: TODAY, end: TODAY })
    }
  })

  it('«Посмотрел» предлагается только фильму и только из «к просмотру»', () => {
    expect(isPlannedFilm(wish)).toBe(true)
    for (const type of ['anime', 'series', 'game', 'book', 'course'] as const) {
      expect(isPlannedFilm({ ...wish, type })).toBe(false)
    }
    for (const status of ['active', 'done', 'dropped'] as const) {
      expect(isPlannedFilm({ ...wish, status })).toBe(false)
    }
  })

  it('после «Посмотрел» возвращает «к просмотру», прежние даты и оценку; комментарий остаётся', () => {
    for (const over of [{}, { start: '2026-05', end: '2026-06', score: 6 }]) {
      const before = { ...wish, ...over }
      expect(undo(before, seen(before))).toEqual(before)
      expect(undo(before, { ...seen(before), score: 8.5, comment: 'приехал' }, { score: 8.5 })).toEqual({
        ...before,
        comment: 'приехал',
      })
    }
  })

  it('закрытый из «к просмотру» стоит среди «к просмотру», а в «Смотрю сейчас» и «Без оценки» не попадает', () => {
    const held = placedEntries([seen(wish)], new Map([[wish.id, wish]]))
    expect(held).toEqual([wish])
    expect(watchingWith(held, new Set([wish.id]))).toEqual([])
    expect(unrated(held)).toEqual([])
  })
})

describe('«Начал» — Р-107, Р-119', () => {
  const TODAY = '2026-09-11'
  const planned = entry({ status: 'planned', start: null, score: null })

  it('у «к просмотру» — сегодня, днём; дата прежнего импорта не в счёт: день, месяц и неразобранная', () => {
    for (const start of [null, '2026-05-14', '2026-05', 'весной']) {
      const before = { ...planned, start }
      expect(startPatch(before, TODAY)).toEqual({ status: 'active', start: TODAY })
    }
  })

  it('«Вернуть» возвращает и ту дату', () => {
    const before = { ...planned, start: '2026-05' }
    const started = editedEntry(before, startPatch(before, TODAY))
    expect(returnedEntry(before, started)).toEqual(before)
  })

  it('в другом статусе начало не меняется — ни дата, ни пустое', () => {
    for (const status of ['active', 'done', 'dropped'] as const) {
      for (const start of ['2026-05-14', '2026-05', 'весной', null]) {
        const before = entry({ status, start })
        expect(editedEntry(before, startPatch(before, TODAY)).start).toBe(start)
      }
    }
  })
})

describe('ряд оценок — Р-107', () => {
  it('кнопки — все целые шкалы', () => {
    expect(SCORE_NUMBERS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('что подсвечено и какая половинка рядом', () => {
    expect(scoreMarks(null)).toEqual({ picked: null, half: null, halfOn: false, exact: null })
    expect(scoreMarks(8)).toEqual({ picked: 8, half: 8.5, halfOn: false, exact: null })
    expect(scoreMarks(8.5)).toEqual({ picked: 8, half: 8.5, halfOn: true, exact: null })
    expect(scoreMarks(7.3)).toEqual({ picked: 7, half: null, halfOn: false, exact: 7.3 })
    expect(scoreMarks(10)).toEqual({ picked: 10, half: null, halfOn: false, exact: null })
  })

  it('тап по числу ставит его, по подсвеченному — убирает оценку', () => {
    expect(scoreAfterNumber(null, 8)).toBe(8)
    expect(scoreAfterNumber(8, 6)).toBe(6)
    expect(scoreAfterNumber(8, 8)).toBeNull()
    expect(scoreAfterNumber(8.5, 8)).toBeNull()
    expect(scoreAfterNumber(8.5, 9)).toBe(9)
    expect(scoreAfterNumber(7.3, 7)).toBeNull()
  })

  it('тап по половинке — туда и обратно', () => {
    expect(scoreAfterHalf(8)).toBe(8.5)
    expect(scoreAfterHalf(8.5)).toBe(8)
  })

  it('половинки нет — оценка прежняя', () => {
    for (const score of [null, 7.3, 10]) expect(scoreAfterHalf(score)).toBe(score)
  })
})

describe('правка записи', () => {
  const ext = { source: 'shikimori', id: '52991' }
  const before = entry({
    status: 'active',
    start: '2023-05-14',
    titleOrig: 'Jujutsu Kaisen',
    comment: 'до середины',
    refs: ['e1'],
    ext,
  })

  it('стёртое пропадает из записи совсем, остальное цело', () => {
    const after = editedEntry(before, { comment: '', titleOrig: '' })
    expect(after).not.toHaveProperty('comment')
    expect(after).not.toHaveProperty('titleOrig')
    expect(after).toEqual(entry({ status: 'active', start: '2023-05-14', refs: ['e1'], ext }))
  })

  it('стёрто одно — второе остаётся', () => {
    const after = editedEntry(before, { comment: '' })
    expect(after).not.toHaveProperty('comment')
    expect(after.titleOrig).toBe('Jujutsu Kaisen')
  })

  it('кнопки присылают статус и даты — текст, ссылки и внешний номер на месте', () => {
    const closed = editedEntry(before, finishPatch(before, 'dropped', '2026-09-11'))
    expect(closed).toEqual({ ...before, status: 'dropped', end: '2026-09-11' })
    expect(editedEntry(closed, reopenPatch(before, closed))).toEqual(before)
    expect(editedEntry(before, {})).toEqual(before)
  })
})

describe('что запишет форма', () => {
  const MONTH = '2026-09'
  const done = entry({ status: 'done', start: '2023-05-14', end: '2023-06-01' })

  it('статус туда и обратно — даты прежние, менять нечего', () => {
    const there = startForStatus('planned', done.start, done.start, MONTH)
    const back = startForStatus('done', there, done.start, MONTH)
    expect(back).toBe('2023-05-14')
    expect(entryChanges(done, { ...done, start: back }, [])).toEqual({})
  })

  it('сохранил «к просмотру» — дат у записи нет', () => {
    expect(entryChanges(done, { ...done, status: 'planned' }, ['status'])).toEqual({
      status: 'planned',
      start: null,
      end: null,
    })
  })

  it('вернул в «смотрю» — окончания нет, начало прежнее', () => {
    expect(entryChanges(done, { ...done, status: 'active' }, ['status'])).toEqual({
      status: 'active',
      end: null,
    })
  })

  it('начала не было — месяц подставляется, у «к просмотру» убирается', () => {
    expect(startForStatus('active', null, null, MONTH)).toBe(MONTH)
    expect(startForStatus('done', '2024-03', null, MONTH)).toBe('2024-03')
    expect(startForStatus('planned', MONTH, null, MONTH)).toBeNull()
  })

  it('статус не менялся — дата, которой в форме не видно, цела', () => {
    const odd = entry({ status: 'active', start: '2026-01', end: '2026-07' })
    expect(entryChanges(odd, { ...odd, title: 'Другое' }, ['title'])).toEqual({ title: 'Другое' })
    // Окончание набрали у «просмотрено» и вернули «смотрю»: набранное не пишется.
    expect(entryChanges(odd, { ...odd, end: '2026-08' }, ['end'])).toEqual({})
  })

  it('поправленная дата пишется', () => {
    expect(entryChanges(done, { ...done, end: null }, ['end'])).toEqual({ end: null })
  })
})

describe('место карточки, пока открыта форма', () => {
  it('статус сменился с другого устройства — в списке запись там же', () => {
    const opened = entry({ id: 'a', status: 'active' })
    const now = [entry({ id: 'a', status: 'done', score: null }), entry({ id: 'b', status: 'active' })]
    expect(watching(placedEntries(now, new Map([['a', opened]]))).map((each) => each.id)).toEqual(['a', 'b'])
    expect(placedEntries(now, new Map())).toEqual(now)
  })

  it('удалённая уходит: раскрытое «Когда выходит» её не держит', () => {
    const opened = entry({ id: 'a', status: 'active' })
    expect(placedEntries([], new Map([['a', opened]]))).toEqual([])
  })

  it('удалённая с открытой «Правкой» стоит, пока форма не закрыта — Р-128', () => {
    const opened = entry({ id: 'a', status: 'active' })
    const other = entry({ id: 'b', status: 'active' })
    expect(placedEntries([other], new Map([['a', opened]]), new Set(['a']))).toEqual([other, opened])
    // Жива — второй раз не встаёт.
    expect(placedEntries([opened], new Map([['a', opened]]), new Set(['a']))).toEqual([opened])
  })
})

describe('filterEntries', () => {
  const all = [
    entry({ id: 'а', type: 'anime', title: 'Фрирен', titleOrig: 'Frieren' }),
    entry({ id: 'и', type: 'game', title: 'Disco Elysium' }),
    entry({ id: 'к', type: 'book', title: 'Дюна' }),
  ]

  it('без фильтра отдаёт всё', () => {
    expect(filterEntries(all)).toHaveLength(3)
  })

  it('отбирает по типу', () => {
    expect(filterEntries(all, { type: 'game' }).map((each) => each.id)).toEqual(['и'])
  })

  it('ищет по названию без учёта регистра', () => {
    expect(filterEntries(all, { query: 'дюн' }).map((each) => each.id)).toEqual(['к'])
  })

  it('ищет и по оригинальному названию: «Frieren» и «Фрирен» — одна запись', () => {
    expect(filterEntries(all, { query: 'frier' }).map((each) => each.id)).toEqual(['а'])
    expect(filterEntries(all, { query: 'фрир' }).map((each) => each.id)).toEqual(['а'])
  })

  it('пробелы вокруг запроса не мешают', () => {
    expect(filterEntries(all, { query: '  дюна  ' })).toHaveLength(1)
  })

  it('«ё» и «е» не различаются — Р-101', () => {
    const list = [entry({ id: 'ё', title: 'Ёлки' }), entry({ id: 'д', title: 'Дюна' })]
    for (const query of ['елки', 'ЕЛКИ', ' ёлки ']) {
      expect(filterEntries(list, { query }).map((each) => each.id)).toEqual(['ё'])
    }
  })

  it('надгробия отсекаются до фильтра, а не в нём', () => {
    // `filterEntries` работает с тем, что ему дали: живые записи отбирает
    // `useContent`, и второй проверки здесь не нужно.
    expect(filterEntries([entry({ deleted: true })], {})).toHaveLength(1)
  })

  it('отбирает по статусу', () => {
    const mixed = [
      entry({ id: 'п', status: 'done' }),
      entry({ id: 'б', status: 'dropped' }),
      entry({ id: 'х', status: 'planned', start: null }),
    ]
    expect(filterEntries(mixed, { status: 'dropped' }).map((each) => each.id)).toEqual(['б'])
    expect(filterEntries(mixed, { status: 'planned' }).map((each) => each.id)).toEqual(['х'])
  })

  it('отбирает по году и по месяцу, любой точности даты', () => {
    const dated = [
      entry({ id: 'янв', start: '2026-01' }),
      entry({ id: 'апр', start: '2026-04-15' }),
      entry({ id: 'прошлый', start: '2025-04' }),
    ]
    expect(filterEntries(dated, { year: '2026' }).map((each) => each.id)).toEqual(['янв', 'апр'])
    expect(filterEntries(dated, { months: [4] }).map((each) => each.id)).toEqual(['апр', 'прошлый'])
    expect(filterEntries(dated, { year: '2026', months: [4] }).map((each) => each.id)).toEqual([
      'апр',
    ])
  })

  it('несколько месяцев разом — «что смотрел прошлой весной»', () => {
    const spring = [
      entry({ id: 'мар', start: '2026-03' }),
      entry({ id: 'апр', start: '2026-04' }),
      entry({ id: 'май', start: '2026-05' }),
      entry({ id: 'июн', start: '2026-06' }),
    ]
    const found = filterEntries(spring, { months: [3, 4, 5] })
    expect(found.map((each) => each.id)).toEqual(['мар', 'апр', 'май'])
  })

  it('пустой список месяцев означает «все», а не «ни одного»', () => {
    const dated = [entry({ id: 'янв', start: '2026-01' })]
    expect(filterEntries(dated, { months: [] })).toHaveLength(1)
  })

  it('запись без даты не попадает ни в один месяц и ни в один год', () => {
    const mixed = [entry({ id: 'есть', start: '2026-01' }), entry({ id: 'нет', start: null })]
    expect(filterEntries(mixed, { year: '2026' }).map((each) => each.id)).toEqual(['есть'])
    expect(filterEntries(mixed, { months: [1] }).map((each) => each.id)).toEqual(['есть'])
    // Без фильтра периода — на месте.
    expect(filterEntries(mixed, {})).toHaveLength(2)
  })

  it('фильтры складываются', () => {
    const mixed = [
      entry({ id: 'то', type: 'anime', start: '2026-01', title: 'Фрирен' }),
      entry({ id: 'не тот тип', type: 'game', start: '2026-01', title: 'Фрирен' }),
      entry({ id: 'не тот месяц', type: 'anime', start: '2026-05', title: 'Фрирен' }),
    ]
    const found = filterEntries(mixed, { type: 'anime', year: '2026', months: [1], query: 'фри' })
    expect(found.map((each) => each.id)).toEqual(['то'])
  })
})

describe('отбор записей без даты — Р-34', () => {
  const mixed = [
    entry({ id: 'норм', start: '2026-01' }),
    entry({ id: 'пусто', start: null }),
    entry({ id: 'мусор', start: '31.02.2026' }),
  ]

  it('находит и пустую дату, и нечитаемую', () => {
    expect(filterEntries(mixed, { undated: true }).map((each) => each.id)).toEqual([
      'пусто',
      'мусор',
    ])
  })

  it('складывается со статусом и типом', () => {
    const found = filterEntries(
      [...mixed, entry({ id: 'чужой статус', start: null, status: 'dropped' })],
      { undated: true, status: 'done' },
    )
    expect(found.map((each) => each.id)).toEqual(['пусто', 'мусор'])
  })

  it('hasUndated говорит, есть ли такие вообще', () => {
    expect(hasUndated(mixed)).toBe(true)
    expect(hasUndated([entry({ start: '2026-01' })])).toBe(false)
  })

  it('надгробие с битой датой чипа не заводит', () => {
    expect(hasUndated([entry({ start: null, deleted: true })])).toBe(false)
  })
})

describe('groupByMonth', () => {
  it('режет список на месяцы, новыми сверху', () => {
    const groups = groupByMonth([
      entry({ id: '1', start: '2026-03' }),
      entry({ id: '2', start: '2026-01-05' }),
      entry({ id: '3', start: '2026-01' }),
    ])
    expect(groups.map((each) => each.month)).toEqual(['2026-03', '2026-01'])
    expect(groups[1]?.entries.map((each) => each.id)).toEqual(['2', '3'])
  })

  it('день и месяц одного месяца попадают в одну группу — Р-25', () => {
    const groups = groupByMonth([
      entry({ id: 'день', start: '2026-01-05' }),
      entry({ id: 'месяц', start: '2026-01' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.entries).toHaveLength(2)
  })

  it('порядок внутри группы не трогается: список приходит отсортированным', () => {
    const groups = groupByMonth([
      entry({ id: 'я', start: '2026-01', title: 'Ясон' }),
      entry({ id: 'а', start: '2026-01', title: 'Аниме' }),
    ])
    expect(groups[0]?.entries.map((each) => each.id)).toEqual(['я', 'а'])
  })

  it('записи без даты — последней группой, а не первой', () => {
    const groups = groupByMonth([
      entry({ id: 'нет', start: null }),
      entry({ id: 'есть', start: '2020-01' }),
    ])
    expect(groups.map((each) => each.month)).toEqual(['2020-01', null])
  })

  it('пустой список даёт пустую разбивку', () => {
    expect(groupByMonth([])).toEqual([])
  })
})

describe('yearsOf', () => {
  it('годы новыми сверху, без повторов', () => {
    const years = yearsOf([
      entry({ id: '1', start: '2026-03' }),
      entry({ id: '2', start: '2025-12-31' }),
      entry({ id: '3', start: '2026-01' }),
    ])
    expect(years).toEqual(['2026', '2025'])
  })

  it('записи без даты года не дают', () => {
    expect(yearsOf([entry({ start: null }), entry({ id: '2', start: 'мусор' })])).toEqual([])
  })
})

describe('monthsOf', () => {
  const all = [
    entry({ id: '1', start: '2026-04' }),
    entry({ id: '2', start: '2026-01-05' }),
    entry({ id: '3', start: '2025-09' }),
    entry({ id: '4', start: '2026-04-20' }),
  ]

  it('месяцы по возрастанию — это календарь, а не лента', () => {
    expect(monthsOf(all, '2026')).toEqual([1, 4])
  })

  it('без года — месяцы по всем годам сразу', () => {
    expect(monthsOf(all)).toEqual([1, 4, 9])
  })

  it('повторы схлопываются', () => {
    expect(monthsOf([entry({ id: 'а', start: '2026-04' }), entry({ id: 'б', start: '2026-04' })])).toEqual([4])
  })

  it('записи без даты и надгробия месяцев не дают', () => {
    expect(monthsOf([entry({ start: null }), entry({ id: '2', start: 'мусор' })])).toEqual([])
    expect(monthsOf([entry({ start: '2026-04', deleted: true })])).toEqual([])
  })

  it('пустой год даёт пустой список — чипов не будет вовсе', () => {
    expect(monthsOf(all, '2019')).toEqual([])
  })
})

describe('keepAvailable', () => {
  it('оставляет пересечение, а не сбрасывает выбор целиком', () => {
    expect(keepAvailable([3, 4, 5], [1, 3, 7])).toEqual([3])
  })

  it('всё доступно — выбор не меняется', () => {
    expect(keepAvailable([3, 4], [3, 4, 5])).toEqual([3, 4])
  })

  it('ничего не осталось — пустой выбор, то есть все месяцы', () => {
    expect(keepAvailable([3, 4], [11, 12])).toEqual([])
  })

  it('порядок выбора сохраняется', () => {
    expect(keepAvailable([5, 3], [3, 5])).toEqual([5, 3])
  })
})

describe('statusForMonth', () => {
  const all = [
    entry({ id: '1', start: '2026-04', status: 'done' }),
    entry({ id: '2', start: '2026-04-12', status: 'dropped' }),
    entry({ id: '3', start: '2026-05', status: 'dropped' }),
    entry({ id: '4', start: '2026-06', status: 'active', score: null }),
    entry({ id: '5', start: '2025-07', status: 'done' }),
    entry({ id: '6', start: '2026-08', status: 'done', deleted: true }),
  ]

  it('нынешний статус остаётся, если месяцу есть что показать', () => {
    expect(statusForMonth(all, '2026', 4, 'dropped')).toBe('dropped')
    expect(statusForMonth(all, '2026', 4, 'done')).toBe('done')
  })

  it('пусто у нынешнего — первый статус, у которого есть', () => {
    expect(statusForMonth(all, '2026', 5, 'done')).toBe('dropped')
  })

  it('с «к просмотру» уходит на статус с датой: у намерений периода нет', () => {
    expect(statusForMonth(all, '2026', 4, 'planned')).toBe('done')
  })

  it('только «смотрю», чужой год, надгробие — показать нечего', () => {
    expect(statusForMonth(all, '2026', 6, 'done')).toBeNull()
    expect(statusForMonth(all, '2026', 7, 'done')).toBeNull()
    expect(statusForMonth(all, '2026', 8, 'done')).toBeNull()
  })
})

describe('monthRanges', () => {
  it('склеивает сплошные отрезки', () => {
    expect(monthRanges([1, 2, 3])).toEqual([[1, 3]])
  })

  it('разрыв разделяет отрезки', () => {
    expect(monthRanges([1, 2, 3, 5])).toEqual([
      [1, 3],
      [5, 5],
    ])
  })

  it('порядок на входе не важен, повторы схлопываются', () => {
    expect(monthRanges([5, 1, 3, 2, 3])).toEqual([
      [1, 3],
      [5, 5],
    ])
  })

  it('пусто на пустом', () => {
    expect(monthRanges([])).toEqual([])
  })
})

describe('оценки', () => {
  it('годная оценка проходит, дробная тоже — Р-26', () => {
    expect(scoreOf(entry({ score: 6.5 }))).toBe(6.5)
  })

  it('пустая, нечисловая и вне диапазона отбрасываются молча', () => {
    expect(scoreOf(entry({ score: null }))).toBeNull()
    expect(scoreOf(entry({ score: 0 }))).toBeNull()
    expect(scoreOf(entry({ score: 11 }))).toBeNull()
    expect(scoreOf(entry({ score: Number.NaN }))).toBeNull()
  })

  it('parseScore принимает запятую и пробелы', () => {
    expect(parseScore('7,5')).toBe(7.5)
    expect(parseScore('7.5')).toBe(7.5)
    expect(parseScore(' 8 ')).toBe(8)
  })

  it('parseScore на пустой строке даёт null: оценка необязательна', () => {
    expect(parseScore('')).toBeNull()
    expect(parseScore('   ')).toBeNull()
  })

  it('parseScore не подставляет число вместо мусора и не выпускает за диапазон', () => {
    expect(parseScore('отлично')).toBeNull()
    expect(parseScore('0')).toBeNull()
    expect(parseScore('10.5')).toBeNull()
    expect(parseScore('-7')).toBeNull()
  })

  it('scoreRejected отличает мусор от пустого поля', () => {
    for (const text of ['8/10', 'отлично', '0', '10,5', '-7']) expect(scoreRejected(text)).toBe(true)
    for (const text of ['', '   ', '7,5', '7.5', '1', '10']) expect(scoreRejected(text)).toBe(false)
  })

  it('parseScore округляет до шага 0.1, а не хранит хвост дроби', () => {
    expect(parseScore('7,55')).toBe(7.6)
    expect(parseScore('6,04')).toBe(6)
  })

  it('столбик распределения — округление вниз: 6,5 это шестёрка', () => {
    expect(scoreBucket(6)).toBe(5)
    expect(scoreBucket(6.5)).toBe(5)
    expect(scoreBucket(6.9)).toBe(5)
    expect(scoreBucket(7)).toBe(6)
  })

  it('десятка попадает в последний столбик, а не за него', () => {
    expect(scoreBucket(10)).toBe(9)
  })
})

describe('contentStats', () => {
  const year2026 = [
    entry({ id: '1', start: '2026-01', status: 'done', score: 7, type: 'anime' }),
    entry({ id: '2', start: '2026-02', status: 'done', score: 6.5, type: 'anime' }),
    entry({ id: '3', start: '2026-03', status: 'dropped', score: 4, type: 'series' }),
    entry({ id: '4', start: '2026-04', status: 'active', score: null, type: 'game' }),
    entry({ id: '5', start: '2025-11', status: 'done', score: 9, type: 'film' }),
    entry({ id: '6', start: null, status: 'planned', score: null, type: 'book' }),
  ]

  it('считает по году начала', () => {
    const stats = contentStats(year2026, '2026')
    expect(stats.started).toBe(4)
    expect(stats.done).toBe(2)
    expect(stats.dropped).toBe(1)
    expect(stats.active).toBe(1)
  })

  it('закончено — это done и dropped вместе, по статусу, а не по дате конца (Р-42)', () => {
    const stats = contentStats(year2026, '2026')
    expect(stats.finished).toBe(3)
    // Ни у одной записи `end` не заполнен — и это не мешает.
    expect(year2026.every((each) => each.end === null)).toBe(true)
  })

  it('«к просмотру» в итоги не входит даже за всё время: «начато» про него неправда', () => {
    const stats = contentStats(year2026, null)
    expect(stats.started).toBe(5)
    expect(stats.byType.some((each) => each.type === 'book')).toBe(false)
  })

  it('«к просмотру» с датой начала — из прежнего импорта — тоже не начато, и года под него нет — Р-112', () => {
    const dated = entry({ id: 'п', start: '2024-05', status: 'planned', score: 9 })
    expect(contentStats([...year2026, dated], null)).toEqual(contentStats(year2026, null))
    expect(contentStats([dated], '2024').started).toBe(0)
    expect(yearsOf([...year2026, dated])).toEqual(['2026', '2025'])
  })

  it('среднее идёт с числом оценённых — Р-38', () => {
    const stats = contentStats(year2026, '2026')
    // (7 + 6.5 + 4) / 3 = 5.833…
    expect(stats.averageScore).toBe(5.8)
    expect(stats.scored).toBe(3)
    expect(stats.started).toBe(4)
  })

  it('среднее не считается, когда оценок нет вовсе', () => {
    const stats = contentStats([entry({ status: 'active', score: null })], null)
    expect(stats.averageScore).toBeNull()
    expect(stats.scored).toBe(0)
  })

  it('распределение оценок — десять столбиков, дробные сгруппированы вниз', () => {
    const stats = contentStats(year2026, '2026')
    expect(stats.byScore).toHaveLength(10)
    expect(stats.byScore[3]).toBe(1) // четвёрка
    expect(stats.byScore[5]).toBe(1) // 6,5 — это шестёрка
    expect(stats.byScore[6]).toBe(1) // семёрка
    expect(stats.byScore.reduce((all, each) => all + each, 0)).toBe(stats.scored)
  })

  it('разбивка по месяцам — двенадцать чисел с января', () => {
    const stats = contentStats(year2026, '2026')
    expect(stats.byMonth).toHaveLength(12)
    expect(stats.byMonth[0]).toBe(1) // январь
    expect(stats.byMonth[3]).toBe(1) // апрель
    expect(stats.byMonth[10]).toBe(0) // ноябрь — он из 2025 года
    expect(stats.byMonth.reduce((all, each) => all + each, 0)).toBe(stats.started)
  })

  it('за всё время месяцы складываются по годам', () => {
    const stats = contentStats(
      [entry({ id: '1', start: '2026-04' }), entry({ id: '2', start: '2025-04' })],
      null,
    )
    expect(stats.byMonth[3]).toBe(2)
  })

  it('типы по убыванию частоты', () => {
    const stats = contentStats(year2026, '2026')
    expect(stats.byType[0]).toEqual({ type: 'anime', count: 2 })
    expect(stats.byType.map((each) => each.count).reduce((a, b) => a + b, 0)).toBe(stats.started)
  })

  it('лучшее — до трёх записей, по убыванию оценки', () => {
    const stats = contentStats(year2026, null)
    expect(stats.top.map((each) => each.id)).toEqual(['5', '1', '2'])
  })

  it('лучшего нет, когда оценок нет', () => {
    expect(contentStats([entry({ score: null })], null).top).toEqual([])
  })

  it('надгробия не считаются', () => {
    const stats = contentStats([entry({ score: 7, deleted: true })], null)
    expect(stats.started).toBe(0)
    expect(stats.scored).toBe(0)
  })

  it('пустой период не ломается', () => {
    const stats = contentStats(year2026, '2019')
    expect(stats.started).toBe(0)
    expect(stats.finished).toBe(0)
    expect(stats.averageScore).toBeNull()
    expect(stats.byType).toEqual([])
  })

  it('испорченная дата не роняет расчёт и в год не попадает', () => {
    const stats = contentStats([...year2026, entry({ id: 'битая', start: '31.02.2026' })], '2026')
    expect(stats.started).toBe(4)
  })
})

describe('contentInPeriod — Р-89', () => {
  // Неделя на стыке месяцев: 28 сентября — 4 октября 2026.
  const week = { from: '2026-09-28', to: '2026-10-04' }
  const september = { from: '2026-09-01', to: '2026-09-30' }

  it('день начала — в промежутке по дню; «досмотрено» и «брошено» — нынешний статус', () => {
    const result = contentInPeriod(
      [
        entry({ id: 'a', start: '2026-09-28', status: 'done' }),
        entry({ id: 'b', start: '2026-10-04', status: 'dropped' }),
        entry({ id: 'c', start: '2026-10-01', status: 'active' }),
        entry({ id: 'd', start: '2026-10-05', status: 'done' }),
      ],
      week,
    )
    expect(result).toEqual({ started: 3, done: 1, dropped: 1, monthOnly: 0 })
  })

  it('месячная дата в неделю не кладётся — отдельным счётом, и за оба задетых месяца', () => {
    const result = contentInPeriod(
      [
        entry({ id: 'a', start: '2026-09', status: 'done' }),
        entry({ id: 'b', start: '2026-10', status: 'done' }),
        entry({ id: 'c', start: '2026-08', status: 'done' }),
      ],
      week,
    )
    expect(result).toEqual({ started: 0, done: 0, dropped: 0, monthOnly: 2 })
  })

  it('в календарный месяц месячная дата кладётся точно — не первым числом и не «ещё N»', () => {
    const result = contentInPeriod(
      [
        entry({ id: 'a', start: '2026-09', status: 'done' }),
        entry({ id: 'b', start: '2026-09-30', status: 'active' }),
        entry({ id: 'c', start: '2026-10', status: 'done' }),
      ],
      september,
    )
    expect(result).toEqual({ started: 2, done: 1, dropped: 0, monthOnly: 0 })
  })

  it('«к просмотру», испорченная дата и надгробие — не в счёт', () => {
    const result = contentInPeriod(
      [
        entry({ id: 'a', start: null, status: 'planned' }),
        // С датой — из прежнего импорта: день, месяц и месяц, задевающий промежуток (Р-112).
        entry({ id: 'a1', start: '2026-09-10', status: 'planned' }),
        entry({ id: 'a2', start: '2026-09', status: 'planned' }),
        entry({ id: 'b', start: '31.09.2026' }),
        entry({ id: 'c', start: '2026-09-10', deleted: true }),
      ],
      september,
    )
    expect(result).toEqual({ started: 0, done: 0, dropped: 0, monthOnly: 0 })
    expect(contentInPeriod([entry({ start: '2026-09', status: 'planned' })], week).monthOnly).toBe(0)
  })
})

describe('finishedInPeriod — Р-105', () => {
  const week = { from: '2026-09-28', to: '2026-10-04' }
  const september = { from: '2026-09-01', to: '2026-09-30' }

  it('по дню окончания, края включены; начало — любое и никакого', () => {
    const entries = [
      entry({ id: 'a', start: '2025-03', end: '2026-09-28', status: 'done' }),
      entry({ id: 'b', start: null, end: '2026-10-04', status: 'done' }),
      entry({ id: 'c', start: '2026-09-28', end: '2026-10-05', status: 'done' }),
    ]
    expect(finishedInPeriod(entries, week)).toBe(2)
  })

  it('месяц окончания — только в промежуток, где лежит целиком', () => {
    const entries = [entry({ id: 'a', start: '2026-08', end: '2026-09', status: 'done' })]
    expect(finishedInPeriod(entries, september)).toBe(1)
    expect(finishedInPeriod(entries, week)).toBe(0)
  })

  it('брошенное, без окончания, с испорченным окончанием и надгробие — не в счёт', () => {
    const entries = [
      entry({ id: 'a', start: '2026-09-10', end: '2026-09-20', status: 'dropped' }),
      entry({ id: 'b', start: '2026-09-10', end: null, status: 'done' }),
      entry({ id: 'c', start: '2026-09-10', end: '31.09.2026', status: 'done' }),
      entry({ id: 'd', start: '2026-09-10', end: '2026-09-20', status: 'done', deleted: true }),
    ]
    expect(finishedInPeriod(entries, september)).toBe(0)
  })
})
