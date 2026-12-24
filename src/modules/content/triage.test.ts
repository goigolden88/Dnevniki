import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { db } from '../../app/core.ts'
import { addDays } from '../../shared/core/dates.ts'
import { ulid } from '../../shared/core/id.ts'
import { returnedEntry, startPatch } from './content.ts'
import { answeredText, listedText, repeatText, triagedText } from './labels.ts'
import { repeatsOf, TRIAGE_NEW_DAYS, TRIAGE_WAIT_DAYS, triageQueue } from './triage.ts'
import type { ContentEntry } from '../../app/model.ts'

/** Разбор «к просмотру» (Р-112): очередь, повторы, «Вернуть». */

const DAY = '2026-09-25'

let n = 0

/** Полдень столько дней назад: день не уедет от пояса. */
function noon(back: number): number {
  const [year, month, date] = addDays(DAY, -back).split('-').map(Number)
  return new Date(year!, month! - 1, date, 12).getTime()
}

/** «К просмотру», внесена столько дней назад и с тех пор не тронута. */
function planned(back: number, over: Partial<ContentEntry> = {}): ContentEntry {
  n += 1
  const at = noon(back) + n
  return {
    id: ulid(at),
    updatedAt: new Date(at).toISOString(),
    type: 'film',
    title: `Название ${n}щ`,
    start: null,
    end: null,
    status: 'planned',
    score: null,
    ...over,
  }
}

const edited = (back: number) => new Date(noon(back)).toISOString()
const titles = (entries: readonly ContentEntry[], day = DAY) => triageQueue(entries, day).map((each) => each.title)
const isAsked = (entry: ContentEntry) => triageQueue([entry], DAY).length === 1

describe('кто попадает в разбор', () => {
  it('сроки — 14 и 90 дней', () => {
    expect([TRIAGE_NEW_DAYS, TRIAGE_WAIT_DAYS]).toEqual([14, 90])
  })

  it('не тронутая с добавления — с четырнадцатого дня', () => {
    expect(isAsked(planned(13))).toBe(false)
    expect(isAsked(planned(14))).toBe(true)
  })

  it('после правки или «Жду» — с девяностого дня', () => {
    expect(isAsked(planned(300, { updatedAt: edited(89) }))).toBe(false)
    expect(isAsked(planned(300, { updatedAt: edited(90) }))).toBe(true)
  })

  it('правка не позже минуты после добавления — ещё добавление', () => {
    const at = noon(20)
    const saved = (ms: number) => planned(20, { id: ulid(at), updatedAt: new Date(at + ms).toISOString() })
    expect(isAsked(saved(60_000))).toBe(true)
    expect(isAsked(saved(60_001))).toBe(false)
  })

  it('номер не читается — считается нетронутой, срок от правки', () => {
    expect(isAsked(planned(0, { id: 'старая', updatedAt: edited(13) }))).toBe(false)
    expect(isAsked(planned(0, { id: 'старая', updatedAt: edited(14) }))).toBe(true)
  })

  it('дата выхода впереди — не спрашивается, даже повтор; прошла — спрашивается', () => {
    expect(isAsked(planned(100, { release: { date: addDays(DAY, 1) } }))).toBe(false)
    expect(isAsked(planned(100, { release: { date: DAY.slice(0, 7) } }))).toBe(false)
    expect(isAsked(planned(100, { release: { date: addDays(DAY, -1) } }))).toBe(true)
    const twins = [
      planned(1, { title: 'Дюна', release: { date: addDays(DAY, 5) } }),
      planned(1, { title: 'Дюна', status: 'done' }),
    ]
    expect(titles(twins)).toEqual([])
  })

  it('только живые «к просмотру»', () => {
    const old = (over: Partial<ContentEntry>) => planned(100, over)
    expect(
      titles([old({ status: 'active' }), old({ status: 'done' }), old({ status: 'dropped' }), old({ deleted: true })]),
    ).toEqual([])
  })

  it('порядок: повторы, затем кто дольше в списке', () => {
    const list = [
      planned(20, { title: 'недавняя' }),
      planned(200, { title: 'давняя' }),
      planned(1, { title: 'Дюна' }),
      planned(50, { title: 'средняя' }),
      planned(400, { title: 'Дюна', status: 'done' }),
    ]
    expect(titles(list)).toEqual(['Дюна', 'давняя', 'средняя', 'недавняя'])
    expect(titles([...list].reverse())).toEqual(['Дюна', 'давняя', 'средняя', 'недавняя'])
  })
})

describe('повторы', () => {
  it('идут сразу, но тронутый молчит 90 дней, как все', () => {
    const seen = planned(400, { title: 'Дюна', status: 'done' })
    expect(titles([seen, planned(0, { title: 'дюна ' })])).toEqual(['дюна '])
    expect(titles([seen, planned(100, { title: 'Дюна', updatedAt: edited(89) })])).toEqual([])
  })

  it('по русскому и по оригинальному, в любом из двух полей; «ё» и регистр не в счёт', () => {
    const own = planned(1, { title: 'Ёлки', titleOrig: 'Fir Trees' })
    const same = [
      planned(1, { title: 'ЕЛКИ' }),
      planned(1, { title: 'Другое', titleOrig: 'fir  trees' }),
      planned(1, { title: 'Fir Trees' }),
    ]
    const other = [planned(1, { title: 'Ёлки 2' }), planned(1, { title: 'Другое', titleOrig: '' })]
    expect(repeatsOf([own, ...same, ...other], own)).toEqual(same)
  })

  it('другой тип и удалённая — не повтор', () => {
    const own = planned(1, { title: 'Дюна' })
    const list = [own, planned(1, { title: 'Дюна', type: 'book' }), planned(1, { title: 'Дюна', deleted: true })]
    expect(repeatsOf(list, own)).toEqual([])
    expect(titles(list)).toEqual([])
  })

  it('пустое оригинальное название ни с чем не совпадает', () => {
    const list = [planned(1, { titleOrig: '' }), planned(1, { titleOrig: ' ' })]
    expect(repeatsOf(list, list[0]!)).toEqual([])
  })

  it('две одинаковые «к просмотру»: убрал одну — вторая повтором не числится', () => {
    const [one, two] = [planned(2, { title: 'Дюна' }), planned(1, { title: 'Дюна' })]
    expect(triageQueue([one, two], DAY)).toEqual([one, two])
    expect(triageQueue([{ ...one, deleted: true }, two], DAY)).toEqual([])
  })
})

describe('«Вернуть»', () => {
  const full = () =>
    planned(100, {
      title: 'Дюна',
      titleOrig: 'Dune',
      comment: 'советовали',
      release: { date: '2026-01' },
      ext: { source: 'tvmaze', id: '7' },
    })

  it('удалённую — все поля прежние, и она переживает слияние со своим надгробием', async () => {
    const before = await db.put('content', full())
    await db.remove('content', before.id)
    const grave = (await db.getAll('content', { includeDeleted: true })).find((each) => each.id === before.id)!
    expect(grave.deleted).toBe(true)

    const back = await db.put('content', returnedEntry(before, null))
    expect(back).toEqual({ ...before, updatedAt: back.updatedAt })
    // Надгробие приехало обратно с сервера — победила поздняя правка (Р-07).
    expect(await db.merge('content', [grave], 'remote', 'server')).toBe(0)
    expect(await db.get('content', before.id)).toEqual(back)
  })

  it('после «Начал» — снова «к просмотру» без начала; приехавшее между тапами цело', () => {
    const before = full()
    const started = { ...before, ...startPatch(before, DAY) }
    expect(returnedEntry(before, started)).toEqual(before)
    expect(returnedEntry(before, { ...started, comment: 'новый' })).toEqual({ ...before, comment: 'новый' })
  })

  it('ушёл без ответа — считается тронутой: вопрос через 90 дней', () => {
    const back = { ...returnedEntry(planned(200), null), updatedAt: edited(0) }
    expect(triageQueue([back], addDays(DAY, 89))).toEqual([])
    expect(triageQueue([back], addDays(DAY, 90))).toEqual([back])
  })
})

describe('слова разбора', () => {
  it('«в списке с …»: день добавления; номер не читается — пусто', () => {
    expect(listedText(planned(17), DAY)).toBe('в списке с 8 сентября')
    expect(listedText(planned(17, { id: 'старая' }), DAY)).toBe('')
  })

  it('повтор: что это, в каком состоянии и с какой оценкой', () => {
    const seen = planned(1, { title: 'Дюна', status: 'done', score: 9 })
    const waits = planned(1, { title: 'Dune' })
    expect(repeatText([])).toBe('')
    expect(repeatText([seen])).toBe('Уже есть: «Дюна» — фильм, просмотрено, 9')
    expect(repeatText([seen, waits])).toBe('Уже есть: «Дюна» — фильм, просмотрено, 9; «Dune» — фильм, к просмотру')
  })

  it('итог и последнее действие', () => {
    expect(triagedText(0)).toBe('Ничего не убрано.')
    expect(triagedText(2)).toBe('Убрано: 2 записи.')
    expect(answeredText('removed', 'Дюна')).toBe('Убрано: «Дюна»')
  })
})
