import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentEntry } from '../../app/model.ts'
import { addDays, type DateStr } from '../../shared/core/dates.ts'
import { editedEntry, finishPatch, reopenPatch, startPatch } from './content.ts'
import { releaseText, replacesText, WEEKDAYS } from './labels.ts'
import {
  isUnreleased,
  nearestWeekday,
  parseCount,
  RECENT_DAYS,
  releaseOf,
  releaseState,
  SEASON_WEEKS,
  sortPlanned,
  tappedWeekday,
  upcoming,
  UPCOMING_DAYS,
  weekdayOf,
  weeklyFrom,
  withCount,
  withRelease,
  type FoundEpisode,
  type Release,
} from './release.ts'

/** Четверг. Завтра, 25 декабря, — пятница. */
const DAY = '2026-12-24'
const FRIDAY = 4

function entry(release?: unknown, over: Partial<ContentEntry> = {}): ContentEntry {
  return {
    id: 'c1',
    updatedAt: '2026-12-01T00:00:00.000Z',
    type: 'series',
    title: 'Шогун',
    start: '2026-12',
    end: null,
    status: 'active',
    score: null,
    comment: 'с субтитрами',
    ...(release === undefined ? {} : { release: release as Release }),
    ...over,
  }
}

/** Строка на экране в этот день. Null — строки нет. */
function text(release: unknown, day: DateStr, over: Partial<ContentEntry> = {}): string | null {
  const state = releaseState(entry(release, over), day)
  return state === null ? null : releaseText(state, day)
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('ближайший день недели', () => {
  it('понедельник — 0, воскресенье — 6', () => {
    expect(weekdayOf('2026-12-21')).toBe(0)
    expect(weekdayOf(DAY)).toBe(3)
    expect(weekdayOf('2026-12-27')).toBe(6)
  })

  it('сегодня тот самый день — сегодня, иначе ближайший впереди', () => {
    expect(nearestWeekday('2026-12-25', FRIDAY)).toBe('2026-12-25')
    expect(nearestWeekday(DAY, FRIDAY)).toBe('2026-12-25')
    expect(nearestWeekday('2026-12-26', FRIDAY)).toBe('2027-01-01')
    WEEKDAYS.forEach((_, weekday) => expect(weekdayOf(nearestWeekday(DAY, weekday))).toBe(weekday))
  })
})

describe('недельное расписание', () => {
  const weekly = { date: '2026-12-25', weekly: true }

  it('впереди: сегодня, завтра, 6 дней — днём недели, 7 — датой', () => {
    expect(text(weekly, '2026-12-25')).toBe('новая серия сегодня')
    expect(text(weekly, '2026-12-24')).toBe('новая серия завтра')
    expect(text(weekly, '2026-12-19')).toBe('новая серия в пятницу')
    expect(text(weekly, '2026-12-18')).toBe('новая серия 25 декабря')
  })

  it('назавтра — «вышла вчера» и когда следующая, дальше — только следующая', () => {
    expect(text(weekly, '2026-12-26')).toBe('вышла вчера, следующая в пятницу')
    expect(text(weekly, '2026-12-27')).toBe('новая серия в пятницу')
    expect(text(weekly, '2026-12-31')).toBe('новая серия завтра')
  })

  it('через год — без сбоя', () => {
    expect(text(weekly, '2027-01-01')).toBe('новая серия сегодня')
    expect(text(weekly, '2027-01-02')).toBe('вышла вчера, следующая в пятницу')
  })

  it('через перевод часов — день недели тот же', () => {
    // Европа: 28 марта и 31 октября 2027 — сутки в 23 и 25 часов.
    vi.stubEnv('TZ', 'Europe/Berlin')
    expect(new Date(2027, 2, 27).getTimezoneOffset()).not.toBe(new Date(2027, 2, 29).getTimezoneOffset())
    for (const [date, after] of [
      ['2027-03-26', '2027-04-02'],
      ['2027-10-29', '2027-11-05'],
    ] as const) {
      expect(text({ date, weekly: true }, addDays(after, -1))).toBe('новая серия завтра')
      expect(text({ date, weekly: true }, after)).toBe('новая серия сегодня')
      expect(text({ date, weekly: true }, addDays(after, 1))).toBe('вышла вчера, следующая в пятницу')
    }
  })

  it('последняя серия при `count`: «вышла» — неделю, дальше молчит', () => {
    const three = { ...weekly, count: 3 }
    expect(text(three, '2027-01-02')).toBe('вышла вчера, следующая в пятницу')
    expect(text(three, '2027-01-08')).toBe('новая серия сегодня')
    expect(text(three, '2027-01-09')).toBe('вышла вчера')
    expect(text(three, '2027-01-11')).toBe('вышла 3 дня назад')
    expect(text(three, '2027-01-15')).toBe('вышла 7 дней назад')
    expect(text(three, '2027-01-16')).toBeNull()
    expect(text({ ...weekly, count: 1 }, '2026-12-26')).toBe('вышла вчера')
  })

  it('без `count` живёт сезон, потом спрашивает', () => {
    const last = addDays(weekly.date, 7 * (SEASON_WEEKS - 1))
    expect(text(weekly, addDays(last, -1))).toBe('новая серия завтра')
    expect(text(weekly, last)).toBe('новая серия сегодня')
    // Следующую уже не обещает: через день расписание могло бы кончиться.
    expect(text(weekly, addDays(last, 1))).toBe('вышла вчера')
    expect(text(weekly, addDays(last, 6))).toBe('вышла 6 дней назад')
    expect(releaseState(entry(weekly), addDays(last, 7))).toEqual({ kind: 'over' })
    expect(text(weekly, addDays(last, 400))).toBe('расписание кончилось — обновить?')
  })

  it('число серий больше сезона — расписание живёт дольше сезона', () => {
    const long = { ...weekly, count: 30 }
    expect(text(long, addDays(weekly.date, 7 * SEASON_WEEKS))).toBe('новая серия сегодня')
  })
})

describe('одна дата', () => {
  const once = { date: '2027-04-12' }

  it('впереди: дата, ближе недели — день недели, завтра, сегодня', () => {
    expect(text(once, DAY)).toBe('выходит 12 апреля 2027')
    expect(text(once, '2027-01-01')).toBe('выходит 12 апреля')
    expect(text(once, '2027-04-05')).toBe('выходит 12 апреля')
    expect(text(once, '2027-04-06')).toBe('выходит в понедельник')
    expect(text(once, '2027-04-11')).toBe('выходит завтра')
    expect(text(once, '2027-04-12')).toBe('выходит сегодня')
  })

  it('позади: 1 и 7 дней — «вышла», на восьмой молчит', () => {
    expect(RECENT_DAYS).toBe(7)
    expect(text(once, '2027-04-13')).toBe('вышла вчера')
    expect(text(once, '2027-04-14')).toBe('вышла 2 дня назад')
    expect(text(once, '2027-04-19')).toBe('вышла 7 дней назад')
    expect(text(once, '2027-04-20')).toBeNull()
  })

  it('месяц без дня: пока не кончился — «выходит в», «вышла» не говорится', () => {
    const month = { date: '2027-04' }
    expect(text(month, DAY)).toBe('выходит в апреле 2027')
    expect(text(month, '2027-01-01')).toBe('выходит в апреле')
    expect(text(month, '2027-04-30')).toBe('выходит в апреле')
    expect(text(month, '2027-05-01')).toBeNull()
  })
})

describe('ещё не вышло — Р-115', () => {
  const ahead = (release: unknown, day: DateStr = DAY, days?: DateStr[]) =>
    isUnreleased(
      entry(release, { status: 'planned', start: null }),
      day,
      days && new Map([['c1', days.map((each) => ({ day: each, season: 1, number: null }))]]),
    )

  it('день: завтра и позже — да; сегодня и раньше — нет', () => {
    expect(ahead({ date: '2026-12-25' })).toBe(true)
    expect(ahead({ date: '2027-04-12' })).toBe(true)
    expect(ahead({ date: DAY })).toBe(false)
    expect(ahead({ date: '2026-12-23' })).toBe(false)
  })

  it('месяц — пока не кончился', () => {
    expect(ahead({ date: '2027-01' })).toBe(true)
    expect(ahead({ date: '2026-12' })).toBe(true)
    expect(ahead({ date: '2026-12' }, '2026-12-31')).toBe(true)
    expect(ahead({ date: '2026-12' }, '2027-01-01')).toBe(false)
  })

  it('каждую неделю — по первой серии, хотя следующая впереди', () => {
    const weekly = { date: '2026-12-25', weekly: true }
    expect(ahead(weekly)).toBe(true)
    expect(ahead(weekly, '2026-12-25')).toBe(false)
    expect(ahead(weekly, '2026-12-27')).toBe(false)
    expect(releaseState(entry(weekly), '2026-12-27')?.kind).toBe('ahead')
  })

  it('найденное: ни одной вышедшей — да; есть прошлая или сегодняшняя — нет', () => {
    expect(ahead(undefined, DAY, ['2027-01-12'])).toBe(true)
    expect(ahead(undefined, DAY, ['2026-12-18', '2026-12-25'])).toBe(false)
    expect(ahead(undefined, DAY, [DAY])).toBe(false)
    expect(ahead(undefined, DAY, ['2024-03-01'])).toBe(false)
    expect(ahead(undefined, DAY, [])).toBe(false)
  })

  it('введённое главнее найденного, кривое — как будто его нет', () => {
    expect(ahead({ date: '2026-12-20' }, DAY, ['2027-01-12'])).toBe(false)
    expect(ahead({ date: '2027-04' }, DAY, ['2026-12-18'])).toBe(true)
    expect(ahead({ date: 'скоро' }, DAY, ['2027-01-12'])).toBe(true)
    expect(ahead({ date: 'скоро' })).toBe(false)
    expect(ahead(undefined)).toBe(false)
  })
})

describe('блок «Выходит» — Р-110', () => {
  const planned = (title: string, release?: unknown, over: Partial<ContentEntry> = {}) =>
    entry(release, { id: title, title, status: 'planned', start: null, ...over })
  /** Строки блока: «название: когда». */
  const rows = (entries: ContentEntry[], day: DateStr = DAY) =>
    upcoming(entries, day).map((each) => `${each.entry.title}: ${releaseText(each.state, day)}`)

  it('за 7 дней до даты и 7 после; на восьмой в обе стороны — нет', () => {
    expect(UPCOMING_DAYS).toBe(7)
    const once = [planned('Дюна', { date: '2027-04-12' })]
    expect(rows(once, '2027-04-04')).toEqual([])
    expect(rows(once, '2027-04-05')).toEqual(['Дюна: выходит 12 апреля'])
    expect(rows(once, '2027-04-11')).toEqual(['Дюна: выходит завтра'])
    expect(rows(once, '2027-04-12')).toEqual(['Дюна: выходит сегодня'])
    expect(rows(once, '2027-04-15')).toEqual(['Дюна: вышла 3 дня назад'])
    expect(rows(once, '2027-04-19')).toEqual(['Дюна: вышла 7 дней назад'])
    expect(rows(once, '2027-04-20')).toEqual([])
  })

  it('месяц без дня — весь этот месяц и только он', () => {
    const month = [planned('Дюна', { date: '2027-04' })]
    expect(rows(month, '2027-03-31')).toEqual([])
    expect(rows(month, '2027-04-01')).toEqual(['Дюна: выходит в апреле'])
    expect(rows(month, '2027-04-30')).toEqual(['Дюна: выходит в апреле'])
    expect(rows(month, '2027-05-01')).toEqual([])
  })

  describe('сезон в «к просмотру» — начало и конец, без середины — Р-120', () => {
    const FIRST = '2026-12-25'
    /** Строка блока через столько дней после первой серии; null — записи нет. */
    const after = (days: number, count?: number, over: Partial<ContentEntry> = {}) => {
      const release = { date: FIRST, weekly: true, ...(count === undefined ? {} : { count }) }
      const shown = rows([planned('Шогун', release, over)], addDays(FIRST, days))
      expect(shown.length).toBeLessThanOrEqual(1)
      return shown[0] ?? null
    }
    /** Дни от первой серии, в которые запись стоит в блоке. */
    const daysShown = (count?: number, until = 400) =>
      Array.from({ length: until + 20 }, (_, i) => i - 20).filter((days) => after(days, count) !== null)
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

    it('начало: за 7 дней до первой серии и 7 после, прежними словами', () => {
      for (const count of [undefined, 12]) {
        expect(after(-8, count)).toBeNull()
        expect(after(-7, count)).toBe('Шогун: новая серия 25 декабря')
        expect(after(0, count)).toBe('Шогун: новая серия сегодня')
        expect(after(1, count)).toBe('Шогун: вышла вчера, следующая в пятницу')
        expect(after(7, count)).toBe('Шогун: новая серия сегодня')
        expect(after(8, count)).toBeNull()
      }
    })

    it('середина: в блоке нет, а строка в карточке и место в списке — есть', () => {
      const list = [planned('Аватар'), planned('Шогун', { date: FIRST, weekly: true, count: 12 })]
      for (const days of range(8, 76)) {
        const day = addDays(FIRST, days)
        expect(rows(list, day)).toEqual([])
        expect(text(list[1]?.release, day, { status: 'planned' })).toMatch(/^(новая серия|вышла вчера, следующая)/)
        expect(sortPlanned(list, day)[0]?.title).toBe('Шогун')
      }
    })

    it('конец: день последней серии и 7 дней после, в карточке — те же слова', () => {
      const last = 7 * 11
      expect(after(last - 1, 12)).toBeNull()
      expect(after(last, 12)).toBe('Шогун: новая серия сегодня')
      for (const days of range(1, 7)) expect(after(last + days, 12)).toBe('Шогун: сезон вышел целиком')
      expect(after(last + 8, 12)).toBeNull()
      const release = { date: FIRST, weekly: true, count: 12 }
      expect(text(release, addDays(FIRST, last + 1), { status: 'planned' })).toBe('сезон вышел целиком')
      expect(text(release, addDays(FIRST, last + 8), { status: 'planned' })).toBeNull()
    })

    it('одна и две серии: начало и конец рядом, без пропуска', () => {
      expect(daysShown(1)).toEqual(range(-7, 7))
      expect(after(0, 1)).toBe('Шогун: новая серия сегодня')
      expect(after(1, 1)).toBe('Шогун: сезон вышел целиком')
      expect(daysShown(2)).toEqual(range(-7, 14))
      expect(after(7, 2)).toBe('Шогун: новая серия сегодня')
      expect(after(8, 2)).toBe('Шогун: сезон вышел целиком')
      expect(daysShown(12)).toEqual([...range(-7, 7), ...range(77, 84)])
    })

    it('числа серий нет — только начало; о целом сезоне не говорится нигде', () => {
      expect(daysShown()).toEqual(range(-7, 7))
      const thirteenth = 7 * (SEASON_WEEKS - 1)
      for (const days of range(thirteenth, thirteenth + 8)) {
        expect(after(days)).toBeNull()
        expect(text({ date: FIRST, weekly: true }, addDays(FIRST, days), { status: 'planned' })).not.toContain('целиком')
      }
    })

    it('«смотрю»: последняя серия — прежнее «вышла вчера»', () => {
      expect(text({ date: FIRST, weekly: true, count: 1 }, addDays(FIRST, 1))).toBe('вышла вчера')
      expect(after(1, 1, { status: 'active' })).toBeNull()
    })

    it('найденная: первая и без номера — как раньше; вторая — только неделю после первой', () => {
      const found = (episode: Partial<FoundEpisode>, day = DAY) => {
        const one: FoundEpisode = { day: '2026-12-26', season: 1, number: null, ...episode }
        return upcoming([planned('Шогун')], day, new Map([['Шогун', [one]]])).map((each) => releaseText(each.state, day))
      }
      expect(found({ number: 1 })).toEqual(['1-й сезон — в субботу'])
      expect(found({})).toEqual(['новая серия в субботу'])
      expect(found({ number: 2 })).toEqual([])
      expect(found({ number: 2, began: '2026-12-19' })).toEqual(['2-я серия — в субботу'])
      expect(found({ number: 2, began: '2026-12-17' })).toEqual(['2-я серия — в субботу'])
      expect(found({ number: 3, began: '2026-12-16' })).toEqual([])
      // Впереди база ничего не знает: последняя вышла — как раньше.
      expect(found({ number: 12, day: '2026-12-23' })).toEqual(['12-я серия вышла вчера'])
      expect(found({ day: '2026-12-23' })).toEqual(['вышла вчера'])
    })
  })

  it('ближайшая сверху, при равных — предстоящая; месяц в конце', () => {
    expect(
      rows([
        planned('Месяц', { date: '2026-12' }),
        planned('Через пять', { date: '2026-12-29' }),
        planned('Вчера', { date: '2026-12-23' }),
        planned('Три назад', { date: '2026-12-21' }),
        planned('Завтра', { date: '2026-12-25' }),
        planned('Аниме сегодня', { date: DAY }),
      ]),
    ).toEqual([
      'Аниме сегодня: выходит сегодня',
      'Завтра: выходит завтра',
      'Вчера: вышла вчера',
      'Три назад: вышла 3 дня назад',
      'Через пять: выходит во вторник',
      'Месяц: выходит в декабре',
    ])
  })

  it('только «к просмотру»: «смотрю», законченное, удалённое и без даты — нет', () => {
    const date = '2026-12-25'
    expect(
      rows([
        planned('Смотрю', { date }, { status: 'active' }),
        planned('Готово', { date }, { status: 'done' }),
        planned('Удалено', { date }, { deleted: true }),
        planned('Без даты'),
        planned('Кривая', { date: 'скоро' }),
      ]),
    ).toEqual([])
  })

  it('«к просмотру» в «Записях»: дата впереди — сверху, ближайшая первой, остальные по алфавиту', () => {
    const list = [
      planned('Ясон'),
      planned('Берсерк', { date: '2026-12-20' }),
      planned('Месяц', { date: '2027-04' }),
      planned('День', { date: '2027-04-12' }),
      planned('Аватар', undefined, { start: '2020-01' }),
      planned('Эхо', { date: '2026-12-25', weekly: true }),
    ]
    expect(sortPlanned(list, DAY).map((each) => each.title)).toEqual([
      'Эхо',
      'День',
      'Месяц',
      'Аватар',
      'Берсерк',
      'Ясон',
    ])
    expect(list[0]?.title).toBe('Ясон')
  })
})

describe('кто показывает и что поле переживает', () => {
  const weekly = { date: '2026-12-25', weekly: true }

  it('«к просмотру» — как «смотрю»; законченное, удалённое и без поля — ничего', () => {
    expect(text(weekly, DAY, { status: 'planned', start: null })).toBe('новая серия завтра')
    expect(text(weekly, DAY, { status: 'done' })).toBeNull()
    expect(text(weekly, DAY, { status: 'dropped' })).toBeNull()
    expect(text(weekly, DAY, { deleted: true })).toBeNull()
    expect(text(undefined, DAY)).toBeNull()
  })

  it('«Досмотрел», «Бросил», «Отменить», «Начал» и правка названия поле не трогают', () => {
    const before = entry(weekly)
    for (const status of ['done', 'dropped'] as const) {
      const closed = editedEntry(before, finishPatch(before, status, DAY))
      expect(closed.release).toEqual(weekly)
      expect(editedEntry(closed, reopenPatch({ end: null, score: null }, closed))).toEqual(before)
    }
    const planned = entry(weekly, { status: 'planned', start: null })
    expect(editedEntry(planned, startPatch(planned, DAY)).release).toEqual(weekly)
    expect(editedEntry(before, { title: 'Сёгун' })).toEqual({ ...before, title: 'Сёгун' })
  })

  it('правка расписания не трогает остального, «Убрать» — поля нет совсем', () => {
    const before = entry(weekly)
    expect(withRelease(before, { date: '2027-04' })).toEqual({ ...before, release: { date: '2027-04' } })
    expect(withRelease(before, null)).toEqual(entry())
    expect('release' in withRelease(before, null)).toBe(false)
    expect(before.release).toEqual(weekly)
  })
})

describe('кривое поле — как будто его нет', () => {
  it.each([
    ['null', null],
    ['строка', 'по пятницам'],
    ['число', 5],
    ['список', ['2026-12-25']],
    ['пустой объект', {}],
    ['дата не строкой', { date: 20261225 }],
    ['несуществующий день', { date: '2026-02-30' }],
    ['тринадцатый месяц', { date: '2026-13' }],
    ['каждую неделю без дня', { date: '2026-12', weekly: true }],
    ['weekly не true', { date: '2026-12-25', weekly: 'да' }],
    ['ноль серий', { date: '2026-12-25', weekly: true, count: 0 }],
    ['полторы серии', { date: '2026-12-25', weekly: true, count: 1.5 }],
    ['число серий строкой', { date: '2026-12-25', weekly: true, count: '12' }],
  ])('%s', (_name, release) => {
    expect(releaseOf(entry(release))).toBeNull()
    expect(text(release, DAY)).toBeNull()
  })

  it('огромное число серий ничего не роняет', () => {
    const release = { date: '2026-12-25', weekly: true, count: Number.MAX_SAFE_INTEGER }
    expect(text(release, '2030-01-01')).toMatch(/^новая серия/)
  })
})

describe('ввод', () => {
  it('тап по дню недели — каждую неделю с ближайшего', () => {
    expect(weeklyFrom(null, FRIDAY, DAY)).toEqual({ date: '2026-12-25', weekly: true })
    expect(weeklyFrom(null, FRIDAY, '2026-12-25')).toEqual({ date: '2026-12-25', weekly: true })
  })

  it('названа дата впереди — с неё; прошедшая не в счёт', () => {
    expect(weeklyFrom({ date: '2027-04-12' }, 0, DAY).date).toBe('2027-04-12')
    expect(weeklyFrom({ date: '2027-04-12' }, FRIDAY, DAY).date).toBe('2027-04-16')
    expect(weeklyFrom({ date: '2027-04' }, FRIDAY, DAY).date).toBe('2027-04-02')
    expect(weeklyFrom({ date: '2026-12' }, FRIDAY, DAY).date).toBe('2026-12-25')
    expect(weeklyFrom({ date: '2026-11-01' }, FRIDAY, DAY).date).toBe('2026-12-25')
  })

  it('ошибся днём недели — следующий тап ставит нужный в ту же неделю', () => {
    const wrong = weeklyFrom(null, FRIDAY, DAY)
    expect(weeklyFrom(wrong, 3, DAY).date).toBe(DAY)
    const april = weeklyFrom({ date: '2027-04-12' }, 1, DAY)
    expect(april.date).toBe('2027-04-13')
    expect(weeklyFrom(april, 0, DAY).date).toBe('2027-04-12')
  })

  it('сменили день недели — число серий становится оставшимся', () => {
    const current: Release = { date: '2026-12-04', weekly: true, count: 12 }
    // 4, 11 и 18 декабря вышли, осталось девять.
    expect(weeklyFrom(current, 5, DAY)).toEqual({ date: '2026-12-26', weekly: true, count: 9 })
    // Сегодняшняя ещё не в счёт вышедших.
    expect(weeklyFrom(current, FRIDAY, '2026-12-25')).toEqual({ date: '2026-12-25', weekly: true, count: 9 })
    expect(weeklyFrom({ ...current, count: 3 }, FRIDAY, DAY)).toEqual({ date: '2026-12-25', weekly: true })
  })

  it('выбрана и не записана дата — отсчёт с ближайшего такого дня не раньше неё — Р-113', () => {
    // 12 апреля 2027 — понедельник, 2 ноября 2026 — тоже.
    expect(tappedWeekday(null, '2027-04-12', FRIDAY, DAY)).toEqual({ date: '2027-04-16', weekly: true })
    expect(tappedWeekday(null, '2027-04-12', 0, DAY)).toEqual({ date: '2027-04-12', weekly: true })
    expect(tappedWeekday(null, '2026-11-02', FRIDAY, DAY)).toEqual({ date: '2026-11-06', weekly: true })
    // Записанная до этого не в счёт: в поле — другая.
    expect(tappedWeekday({ date: '2027-04-12' }, '2027-05-03', 0, DAY)).toEqual({ date: '2027-05-03', weekly: true })
  })

  it('выбрана дата у недельного — число серий, сколько их с неё осталось — Р-113', () => {
    const current: Release = { date: '2026-12-04', weekly: true, count: 12 }
    expect(tappedWeekday(current, '2027-01-14', FRIDAY, DAY)).toEqual({ date: '2027-01-15', weekly: true, count: 9 })
    expect(tappedWeekday(current, '2026-12-04', FRIDAY, DAY)).toEqual(current)
  })

  it('выбран только месяц или дата кривая — тап дня не пишет ничего — Р-113', () => {
    for (const typed of ['2027-04', '0202-04-12', '2027-02-31', '12027-04-12', '']) {
      expect(tappedWeekday(null, typed, FRIDAY, DAY)).toBe('unwritten')
      expect(tappedWeekday({ date: '2026-12-04', weekly: true }, typed, FRIDAY, DAY)).toBe('unwritten')
    }
  })

  it('дата не тронута — как раньше; стёртая записанная в счёт не идёт — Р-113', () => {
    const weekly: Release = { date: '2026-12-04', weekly: true, count: 12 }
    for (const current of [null, weekly, { date: '2027-04-12' }, { date: '2027-04' }]) {
      expect(tappedWeekday(current, undefined, FRIDAY, DAY)).toEqual(weeklyFrom(current, FRIDAY, DAY))
    }
    // Вернули в поле то, что записано, — всё равно что не трогали.
    expect(tappedWeekday({ date: '2027-04' }, '2027-04', FRIDAY, DAY)).toEqual({ date: '2027-04-02', weekly: true })
    expect(tappedWeekday({ date: '2027-04-12' }, null, FRIDAY, DAY)).toEqual({ date: '2026-12-25', weekly: true })
    expect(tappedWeekday(weekly, null, FRIDAY, DAY)).toEqual(weeklyFrom(weekly, FRIDAY, DAY))
  })

  it('под «Записать дату» сказано, что она заменит, — Р-113', () => {
    expect(replacesText(null)).toBeNull()
    expect(replacesText({ date: '2027-04-12' })).toBeNull()
    expect(replacesText({ date: '2026-12-25', weekly: true })).toBe('Дата заменит расписание по дням недели')
    expect(replacesText({ date: '2026-12-25', weekly: true, count: 12 })).toBe(
      'Дата заменит расписание по дням недели и число серий',
    )
  })

  it('число серий меняется, не трогая день; пустое — убирается', () => {
    const current: Release = { date: '2026-12-04', weekly: true, count: 12 }
    expect(withCount(current, 8)).toEqual({ ...current, count: 8 })
    expect(withCount(current, null)).toEqual({ date: '2026-12-04', weekly: true })
  })

  it('число серий — целое от одной', () => {
    for (const good of ['12', ' 12 ', '12 серий']) expect(parseCount(good)).toBe(12)
    expect(parseCount('1')).toBe(1)
    expect(parseCount('')).toBeNull()
    expect(parseCount('  ')).toBeNull()
    for (const bad of ['0', '-3', '1,5', '12/24', 'много', '99999999999999999999']) {
      expect(parseCount(bad)).toBe('bad')
    }
  })
})
