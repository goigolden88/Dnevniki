import { describe, expect, it } from 'vitest'
import { DAY_KEYS, REMINDER_TAG } from './shared/notify.ts'
import { addDays } from './shared/core/dates.ts'
import type { ContentEntry, CycleEvent, CycleItem, Episode } from './app/model.ts'
import { cycleStates } from './modules/cycles/cycles.ts'
import { openEpisodes } from './modules/health/health.ts'
import {
  CONTENT_EVERY_DAYS,
  CONTENT_KEYS,
  contentDue,
  contentTopic,
  dueMoments,
  dueNow,
  ILLNESS_KEYS,
  illnessTopic,
  LEGACY_REMINDER_TAG,
  overdueTopic,
  TOPIC,
  UNRATED_SINCE_KEY,
} from './notify.ts'

// Механика напоминаний и её тесты — ядра (`shared/notify.test.ts`, Р-82):
// окно со звуком, пробуждение, журнал. Здесь — имена, которые лежат
// на устройствах «Дневников», и своё правило «раз в неделю».
describe('имена напоминаний на устройствах — не меняются никогда', () => {
  it('фоновая проверка — ядра; прежнее имя снимается при включении — Р-85', () => {
    expect(REMINDER_TAG).toBe('remind')
    expect(LEGACY_REMINDER_TAG).toBe('overdue')
  })

  it('дни просроченного — прежние ключи, они же ядра — Р-50, Р-57', () => {
    expect(DAY_KEYS).toEqual({ loud: 'reminderLastDay', quiet: 'reminderQuietDay' })
  })

  it('дни болезни и «Ещё смотришь?» — свои; громкий «Ещё смотришь?» — прежний ключ — Р-85', () => {
    expect(ILLNESS_KEYS).toEqual({ loud: 'reminderIllnessDay', quiet: 'reminderIllnessQuietDay' })
    expect(CONTENT_KEYS).toEqual({ loud: 'reminderContentDay', quiet: 'reminderContentQuietDay' })
  })
})

describe('имена тем — уходят на сервер, не меняются и не переиспользуются (Р-106)', () => {
  it('условные: о чём тема, по имени не узнать', () => {
    expect(TOPIC).toEqual({ due: 't1', overdue: 't2', illness: 't3', content: 't4' })
  })
})

describe('по каким дням зовём — Р-106', () => {
  const DAY = '2026-12-23'

  /** Позиция, срок которой прошёл `over` дней назад; null — срока нет. */
  function state(over: number | null, extra: Partial<CycleItem> = {}) {
    const item: CycleItem = {
      id: 'i1',
      updatedAt: '2026-12-01T10:00:00.000Z',
      name: 'Стрижка',
      cat: 'Гигиена',
      intervalDays: over === null ? null : 10,
      ...extra,
    }
    const event: CycleEvent = {
      id: 'm1',
      updatedAt: '2026-12-01T10:00:00.000Z',
      itemId: 'i1',
      date: addDays(DAY, -10 - (over ?? 0)),
    }
    return cycleStates([item], [event], DAY)
  }

  /** Болезнь, которой сегодня `day`-й день. */
  function illness(day: number) {
    const episode: Episode = {
      id: 'e1',
      updatedAt: '2026-12-01T10:00:00.000Z',
      title: 'ОРВИ',
      source: 'self',
      start: addDays(DAY, 1 - day),
      end: null,
      symptoms: [],
    }
    return openEpisodes([episode], DAY)
  }

  it('«Просроченное» по звонку — на 7-й, 30-й и дальше раз в 30 дней', () => {
    const calls = [0, 1, 6, 7, 8, 29, 30, 31, 59, 60, 90].filter((over) => overdueTopic(state(over), true) !== null)
    expect(calls).toEqual([7, 30, 60, 90])
  })

  it('«Просроченное» без звонка — каждый день со дня срока, как раньше', () => {
    const calls = [-1, 0, 1, 6, 7, 8].filter((over) => overdueTopic(state(over), false) !== null)
    expect(calls).toEqual([0, 1, 6, 7, 8])
  })

  it('день одной позиции — текст обо всём просроченном', () => {
    const both = [...state(7), ...state(3, { name: 'Фильтр' })]
    expect(overdueTopic(both, true)?.title).toBe('Просрочено 2 позиции')
  })

  it('болезнь по звонку — на 5-й, 10-й, 20-й день и дальше раз в 30', () => {
    const calls = [1, 4, 5, 6, 10, 11, 20, 21, 30, 49, 50, 80].filter((day) => illnessTopic(illness(day), true) !== null)
    expect(calls).toEqual([5, 10, 20, 50, 80])
    expect([1, 4, 5].every((day) => illnessTopic(illness(day), false) !== null)).toBe(true)
  })

  it('«Пора» — в день срока, в час человека; без срока и из архива — нет', () => {
    expect(dueMoments(state(0), '08:30')).toEqual([{ topic: 't1', at: new Date(2026, 11, 23, 8, 30) }])
    expect(dueMoments(state(-2), '20:00')).toEqual([{ topic: 't1', at: new Date(2026, 11, 25, 20) }])
    expect(dueMoments(state(null), '20:00')).toEqual([])
    expect(dueMoments(state(0, { archived: true }), '20:00')).toEqual([])
  })

  it('когда звонок пришёл: сегодняшний срок и вчерашний, завтрашний и давний — нет', () => {
    expect([-1, 0, 1, 2].filter((over) => dueNow(state(over), DAY, false).length > 0)).toEqual([0, 1])
  })

  it('о вчерашнем уже звонили — рядом с сегодняшним не повторяется', () => {
    const today = state(0)
    const late = state(1, { name: 'Фильтр' })
    expect(dueNow([...late, ...today], DAY, false)).toHaveLength(2)
    expect(dueNow([...late, ...today], DAY, true)).toEqual(today)
    // Повтор того же пуша: показать то же, а не «не о чем».
    expect(dueNow(late, DAY, true)).toEqual(late)
  })
})

describe('отложенная позиция — Р-118', () => {
  const UNTIL = '2027-01-15'
  /** Срок по отметке — 1 января, отложена до 15-го; состояние — на день `shift` от этой даты. */
  function state(shift: number) {
    const item: CycleItem = {
      id: 'i1',
      updatedAt: '2026-12-01T10:00:00.000Z',
      name: 'Фильтр насоса',
      cat: 'Дача',
      intervalDays: 10,
      pausedUntil: UNTIL,
    }
    const event: CycleEvent = { id: 'm1', updatedAt: item.updatedAt, itemId: 'i1', date: '2026-12-22' }
    return cycleStates([item], [event], addDays(UNTIL, shift))
  }

  it('«Пора» — один звонок, в день даты, откуда ни посмотри; в прежний срок молчит', () => {
    for (const shift of [-20, -14, -13, -1, 0]) {
      expect(dueMoments(state(shift), '20:00')).toEqual([{ topic: 't1', at: new Date(2027, 0, 15, 20) }])
    }
    const shifts = [-15, -14, -13, -1, 0, 1, 2]
    expect(shifts.filter((shift) => dueNow(state(shift), addDays(UNTIL, shift), false).length > 0)).toEqual([0, 1])
  })

  it('«Просрочено» по звонку — на 7-й день от даты, без звонка — с самого дня', () => {
    const shifts = Array.from({ length: 31 }, (_, i) => i - 20)
    expect(shifts.filter((shift) => overdueTopic(state(shift), true) !== null)).toEqual([7])
    expect(shifts.filter((shift) => overdueTopic(state(shift), false) !== null)[0]).toBe(0)
  })
})

describe('«Ещё смотришь?» не чаще раза в неделю — Р-58', () => {
  it('ни разу не спрашивали — пора', () => {
    expect(contentDue(null, '2026-09-11')).toBe(true)
  })

  it('через неделю — пора, раньше — нет', () => {
    expect(CONTENT_EVERY_DAYS).toBe(7)
    expect(contentDue('2026-09-04', '2026-09-11')).toBe(true)
    expect(contentDue('2026-09-05', '2026-09-11')).toBe(false)
  })

  it('в тот же день можно: ночное тихое повторяется днём со звуком целиком', () => {
    expect(contentDue('2026-09-11', '2026-09-11')).toBe(true)
  })
})

describe('просмотренное без оценки — в той же теме и ту же неделю', () => {
  const unrated: ContentEntry = {
    id: 'u1',
    updatedAt: '2026-09-10T10:00:00.000Z',
    type: 'film',
    title: 'Дюна',
    start: '2026-09',
    end: null,
    status: 'done',
    score: null,
  }
  const stale = { entry: { ...unrated, id: 's1', title: 'Шогун', status: 'active' as const }, days: 100 }

  it('день включения — свой ключ устройства', () => {
    expect(UNRATED_SINCE_KEY).toBe('reminderUnratedSince')
  })

  it('без оценки одно — тема срабатывает, когда неделя прошла', () => {
    expect(contentTopic([], [unrated], {}, '2026-09-11')?.body).toBe('Без оценки — 1: Дюна. Поставь оценку')
    expect(contentTopic([], [unrated], { loud: '2026-09-04' }, '2026-09-11')).not.toBeNull()
  })

  it('неделя общая: спросили о зависшем — о без оценки молчит до конца недели', () => {
    expect(contentTopic([], [unrated], { loud: '2026-09-05' }, '2026-09-11')).toBeNull()
    expect(contentTopic([], [unrated], { quiet: '2026-09-06' }, '2026-09-11')).toBeNull()
    expect(contentTopic([stale], [unrated], { loud: '2026-09-05' }, '2026-09-11')).toBeNull()
  })

  it('не о чем — молчит и в срок', () => {
    expect(contentTopic([], [], {}, '2026-09-11')).toBeNull()
  })
})
