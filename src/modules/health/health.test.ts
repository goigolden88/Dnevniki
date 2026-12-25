import { describe, expect, it } from 'vitest'
import {
  activityTotals,
  editedEpisode,
  editedMeasure,
  editedSession,
  episodeDatesProblem,
  episodeState,
  episodeStates,
  healthStats,
  illnessInPeriod,
  metricMerge,
  metricsOf,
  openEpisodes,
  RECENT_LIMIT,
  recentWithFocus,
  renameMetricPlan,
  renameTagPlan,
  series,
  trainingTotals,
} from './health.ts'
import type { Episode, Measure, Session, Tag } from '../../app/model.ts'

const T = '2026-09-07T00:00:00.000Z'
const NOW = '2026-09-09'

function episode(over: Partial<Episode> = {}): Episode {
  return {
    id: 'e1',
    updatedAt: T,
    title: 'ОРВИ',
    source: 'self',
    start: '2026-09-01',
    end: '2026-09-05',
    symptoms: [],
    ...over,
  }
}

function measure(over: Partial<Measure> = {}): Measure {
  return { id: 'm1', updatedAt: T, metric: 'weight', date: '2026-09-01', value: 75, ...over }
}

function session(over: Partial<Session> = {}): Session {
  return { id: 's1', updatedAt: T, activity: 'бег', date: '2026-09-01', ...over }
}

describe('последние записи и цель из ленты — Р-97', () => {
  // Записей на две больше, чем видно: первая по дню — самая старая.
  const rows = Array.from({ length: RECENT_LIMIT + 2 }, (_, index) =>
    session({ id: `s${index}`, date: `2026-08-${String(index + 1).padStart(2, '0')}` }),
  )

  it('без цели — последние, новые сверху', () => {
    const { recent, apart } = recentWithFocus(rows, null)
    expect(recent).toHaveLength(RECENT_LIMIT)
    expect(recent[0]?.id).toBe(`s${RECENT_LIMIT + 1}`)
    expect(apart).toBeNull()
  })

  it('цель среди последних — отдельно не показывается', () => {
    expect(recentWithFocus(rows, `s${RECENT_LIMIT}`).apart).toBeNull()
  })

  it('цель старше последних — отдельно, список прежний', () => {
    const { recent, apart } = recentWithFocus(rows, 's0')
    expect(apart?.id).toBe('s0')
    expect(recent).toEqual(recentWithFocus(rows, null).recent)
  })

  it('цели нет — удалена на другом устройстве', () => {
    expect(recentWithFocus(rows, 'нет-такой').apart).toBeNull()
  })

  it('открытая на правку стоит на своём месте, что бы с ней ни сделали в другом окне — Р-128', () => {
    const ids = (list: Session[], opened: Session) => recentWithFocus(list, null, opened).recent.map((row) => row.id)
    const all = recentWithFocus(rows, null).recent
    const opened = all[2] as Session
    const places = all.map((row) => row.id)
    // Перенесли на другой день — строка не прыгает.
    const moved = rows.map((row) => (row.id === opened.id ? { ...row, date: '2026-01-01' } : row))
    expect(ids(moved, opened)).toEqual(places)
    // Удалили — строка есть.
    expect(ids(rows.filter((row) => row.id !== opened.id), opened).slice(0, 3)).toEqual(places.slice(0, 3))
    // Вытеснили новыми — тоже.
    const last = all.at(-1) as Session
    expect(ids([...rows, session({ id: 'новая', date: '2026-08-31' })], last)).toContain(last.id)
  })
})

describe('названия — Р-59', () => {
  const tag = (id: string, name: string, scope: Tag['scope'] = 'symptom'): Tag => ({ id, updatedAt: T, name, scope })
  const tags = [tag('runny', 'насморк'), tag('stuffy', 'Заложенность носа'), tag('run', 'бег', 'activity')]

  it('переименование правит только тег — ссылки идут по id', () => {
    const plan = renameTagPlan(tags, [episode({ symptoms: ['runny'] })], [], 'runny', 'Насморк')
    expect(plan).toEqual({ tags: [{ ...tags[0], name: 'Насморк' }], episodes: [], sessions: [], merged: false })
  })

  it('в занятое название — слияние: эпизоды переходят на оставшийся, без повторов', () => {
    const episodes = [
      episode({ id: 'e1', symptoms: ['runny'] }),
      episode({ id: 'e2', symptoms: ['stuffy', 'runny'] }),
      episode({ id: 'e3', symptoms: ['other'] }),
    ]
    const plan = renameTagPlan(tags, episodes, [], 'runny', ' заложенность НОСА')
    expect(plan?.merged).toBe(true)
    expect(plan?.tags).toEqual([{ ...tags[0], deleted: true }])
    expect(plan?.episodes.map((each) => [each.id, each.symptoms])).toEqual([
      ['e1', ['stuffy']],
      ['e2', ['stuffy']],
    ])
  })

  it('слияние только внутри своего вида: симптом не сливается с тренировкой', () => {
    const plan = renameTagPlan(tags, [], [], 'runny', 'бег')
    expect(plan?.merged).toBe(false)
  })

  it('вид тренировки сливается, и тренировки переходят', () => {
    const all = [...tags, tag('jog', 'пробежка', 'activity')]
    const plan = renameTagPlan(all, [], [session({ id: 's1', activity: 'jog' })], 'jog', 'Бег')
    expect(plan?.sessions).toEqual([session({ id: 's1', activity: 'run' })])
  })

  const presets = [
    { key: 'weight', label: 'Вес' },
    { key: 'bp', label: 'Давление' },
  ]

  it('своя метрика переименовывается по всем измерениям', () => {
    const measures = [measure({ id: 'm1', metric: 'пульс' }), measure({ id: 'm2', metric: 'weight' })]
    expect(renameMetricPlan(measures, 'пульс', 'Пульс покоя', presets)).toEqual([
      measure({ id: 'm1', metric: 'Пульс покоя' }),
    ])
  })

  it('«вес», вписанный руками, становится встроенным весом', () => {
    const measures = [measure({ id: 'm1', metric: 'масса' })]
    expect(renameMetricPlan(measures, 'масса', 'вес', presets)?.[0]?.metric).toBe('weight')
  })

  it('встроенные не переименовываются', () => {
    expect(renameMetricPlan([measure()], 'weight', 'Масса', presets)).toBeNull()
  })

  it('с кем сольётся своя метрика — та же, куда уйдут измерения, — Р-127', () => {
    const measures = [
      measure({ id: 'm1', metric: 'пульс' }),
      measure({ id: 'm2', metric: 'Сатурация' }),
      measure({ id: 'm3', metric: 'шаги', deleted: true }),
    ]
    for (const [name, target] of [
      ['сатурация ', 'Сатурация'],
      ['ВЕС', 'weight'],
      ['bp', 'bp'],
    ] as const) {
      expect(metricMerge(measures, 'пульс', name, presets)).toBe(target)
      expect(renameMetricPlan(measures, 'пульс', name, presets)?.[0]?.metric).toBe(target)
    }
    // Свободное, своё же другим регистром и название удалённой — не слияние.
    for (const name of ['Пульс покоя', 'Пульс', 'шаги']) {
      expect(metricMerge(measures, 'пульс', name, presets)).toBeNull()
    }
  })
})

describe('episodeState', () => {
  it('считает длительность включительно: заболел и выздоровел в один день — это день', () => {
    const state = episodeState(episode({ start: '2026-09-01', end: '2026-09-01' }), NOW)
    expect(state.durationDays).toBe(1)
    expect(state.open).toBe(false)
  })

  it('пять дней болезни — это пять, а не четыре', () => {
    expect(episodeState(episode(), NOW).durationDays).toBe(5)
  })

  it('открытый эпизод считается по сегодня и продолжает расти', () => {
    const state = episodeState(episode({ start: '2026-09-07', end: null }), NOW)
    expect(state.open).toBe(true)
    expect(state.durationDays).toBe(3)
  })

  it('нечитаемое начало не роняет расчёт, а даёт null', () => {
    expect(episodeState(episode({ start: 'когда-то' }), NOW).durationDays).toBeNull()
  })

  it('начало в будущем даёт ноль, а не минус', () => {
    expect(episodeState(episode({ start: '2026-12-01', end: null }), NOW).durationDays).toBe(0)
  })
})

describe('episodeDatesProblem — даты в форме болезни', () => {
  it('без начала не сохраняется', () => {
    expect(episodeDatesProblem({ start: '', end: null }, ['start'])).toBe('no-start')
  })

  it('конец раньше начала не сохраняется, какую бы дату ни меняли', () => {
    const dates = { start: '2026-12-10', end: '2026-12-09' }
    expect(episodeDatesProblem(dates, ['end'])).toBe('end-before-start')
    expect(episodeDatesProblem(dates, ['start'])).toBe('end-before-start')
  })

  it('один день, открытая болезнь и обычные даты — можно', () => {
    expect(episodeDatesProblem({ start: '2026-12-10', end: '2026-12-10' }, ['end'])).toBeNull()
    expect(episodeDatesProblem({ start: '2026-12-10', end: null }, ['start'])).toBeNull()
    expect(episodeDatesProblem({ start: '2026-12-10', end: '2026-12-12' }, ['start', 'end'])).toBeNull()
  })

  it('старая запись с кривыми датами: правка названия не заперта', () => {
    expect(episodeDatesProblem({ start: '', end: null }, ['title'])).toBeNull()
    expect(episodeDatesProblem({ start: '2026-12-10', end: '2026-12-09' }, ['title'])).toBeNull()
    expect(episodeDatesProblem({ start: '2025-05', end: '2025-04-01' }, ['end'])).toBeNull()
  })
})

describe('episodeStates', () => {
  const list = [
    episode({ id: 'старый', start: '2026-01-01', end: '2026-01-10' }),
    episode({ id: 'открытый', start: '2026-02-01', end: null }),
    episode({ id: 'свежий', start: '2026-08-01', end: '2026-08-03' }),
  ]

  it('открытые первыми, даже если начались давно', () => {
    // «Болею сейчас» — то, ради чего экран открывают. Февральский
    // незакрытый эпизод важнее августовского вылеченного.
    expect(episodeStates(list, NOW).map((state) => state.episode.id)).toEqual([
      'открытый',
      'свежий',
      'старый',
    ])
  })

  it('удалённые не показываются', () => {
    const withGone = [...list, episode({ id: 'удалённый', deleted: true })]
    expect(episodeStates(withGone, NOW).map((state) => state.episode.id)).not.toContain('удалённый')
  })

  it('открытые отбираются отдельно', () => {
    expect(openEpisodes(list, NOW).map((state) => state.episode.id)).toEqual(['открытый'])
  })
})

describe('healthStats', () => {
  const year = [
    episode({ id: 'a', start: '2026-01-05', end: '2026-01-09', symptoms: ['горло', 'жар'] }),
    episode({ id: 'b', start: '2026-02-20', end: '2026-02-21', symptoms: ['горло'] }),
    episode({ id: 'c', start: '2026-09-01', end: null, symptoms: ['насморк'] }),
  ]

  it('считает эпизоды за период по дате начала', () => {
    const stats = healthStats(year, { from: '2026-01-01', to: '2026-12-31' }, NOW)
    expect(stats.count).toBe(3)
    expect(stats.closed).toBe(2)
  })

  it('эпизод, начавшийся до периода, в него не попадает', () => {
    const stats = healthStats(year, { from: '2026-03-01' }, NOW)
    expect(stats.count).toBe(1)
  })

  it('длительности считает только по закрытым', () => {
    // Открытый растёт каждый день, и средняя длительность вместе с ним
    // ползла бы вверх сама собой — это была бы не статистика, а часы.
    const stats = healthStats(year, {}, NOW)
    expect(stats.averageDays).toBe(3.5)
    expect(stats.medianDays).toBe(3.5)
    expect(stats.longestDays).toBe(5)
  })

  it('без закрытых эпизодов длительностей нет вовсе', () => {
    const stats = healthStats([episode({ end: null })], {}, NOW)
    expect(stats.averageDays).toBeNull()
    expect(stats.medianDays).toBeNull()
    expect(stats.longestDays).toBeNull()
  })

  it('промежуток здоровья — от конца одного до начала следующего', () => {
    const stats = healthStats(year, {}, NOW)
    expect(stats.gaps).toEqual([42, 192])
  })

  it('наложение эпизодов даёт ноль, а не отрицательный промежуток', () => {
    const overlap = [
      episode({ id: 'a', start: '2026-01-01', end: '2026-01-20' }),
      episode({ id: 'b', start: '2026-01-10', end: '2026-01-15' }),
    ]
    expect(healthStats(overlap, {}, NOW).gaps).toEqual([0])
  })

  it('открытый эпизод обрывает цепочку промежутков, а не считается нулём', () => {
    const stats = healthStats(
      [
        episode({ id: 'a', start: '2026-01-01', end: null }),
        episode({ id: 'b', start: '2026-03-01', end: '2026-03-05' }),
      ],
      {},
      NOW,
    )
    expect(stats.gaps).toEqual([])
    expect(stats.averageGap).toBeNull()
  })

  it('короткая болезнь внутри длинной: промежуток — от самого позднего конца', () => {
    const inside = [
      episode({ id: 'a', start: '2026-01-01', end: '2026-03-31' }),
      episode({ id: 'b', start: '2026-02-01', end: '2026-02-05' }),
      episode({ id: 'c', start: '2026-06-01', end: '2026-06-03' }),
    ]
    expect(healthStats(inside, {}, NOW).gaps).toEqual([0, 62])
  })

  it('после незакрытой болезни промежутков нет, сколько бы коротких ни прошло', () => {
    const open = [
      episode({ id: 'a', start: '2026-01-01', end: null }),
      episode({ id: 'b', start: '2026-02-01', end: '2026-02-05' }),
      episode({ id: 'c', start: '2026-06-01', end: '2026-06-03' }),
    ]
    expect(healthStats(open, {}, NOW).gaps).toEqual([])
  })

  it('длинная болезнь с прошлого года видна и в промежутках этого', () => {
    const period = { from: '2026-01-01', to: '2026-12-31' }
    const short = [
      episode({ id: 'b', start: '2026-02-01', end: '2026-02-05' }),
      episode({ id: 'c', start: '2026-06-01', end: '2026-06-03' }),
    ]
    const long = (end: string | null) => episode({ id: 'a', start: '2025-12-01', end })
    // Промежуток один — между эпизодами года, от конца длинной.
    expect(healthStats([long('2026-03-31'), ...short], period, NOW).gaps).toEqual([62])
    expect(healthStats([long(null), ...short], period, NOW).gaps).toEqual([])
  })

  it('раскладывает по месяцам — двенадцать чисел с января', () => {
    const stats = healthStats(year, {}, NOW)
    expect(stats.byMonth).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0])
  })

  it('считает симптомы, частые сверху', () => {
    const stats = healthStats(year, {}, NOW)
    expect(stats.symptoms).toEqual([
      { tagId: 'горло', count: 2 },
      { tagId: 'жар', count: 1 },
      { tagId: 'насморк', count: 1 },
    ])
  })

  it('пустая история не роняет расчёт', () => {
    const stats = healthStats([], {}, NOW)
    expect(stats.count).toBe(0)
    expect(stats.byMonth).toHaveLength(12)
    expect(stats.symptoms).toEqual([])
  })
})

describe('illnessInPeriod — Р-88', () => {
  const week = { from: '2026-09-07', to: '2026-09-13' }
  const DAY = '2026-09-20'

  it('эпизод внутри промежутка — его дни, начало и конец включительно', () => {
    const result = illnessInPeriod([episode({ start: '2026-09-08', end: '2026-09-10' })], week, DAY)
    expect(result).toEqual({ days: 3, episodes: 1, started: 1, open: 0 })
  })

  it('эпизод через границу обрезается промежутком и в «началось» не идёт', () => {
    const result = illnessInPeriod([episode({ start: '2026-09-03', end: '2026-09-08' })], week, DAY)
    expect(result).toEqual({ days: 2, episodes: 1, started: 0, open: 0 })
  })

  it('наложения склеены: два эпизода разом — один день болезни', () => {
    const result = illnessInPeriod(
      [
        episode({ id: 'a', start: '2026-09-08', end: '2026-09-11' }),
        episode({ id: 'b', start: '2026-09-10', end: '2026-09-12' }),
        episode({ id: 'c', start: '2026-09-09', end: '2026-09-09' }),
      ],
      week,
      DAY,
    )
    expect(result).toEqual({ days: 5, episodes: 3, started: 3, open: 0 })
  })

  it('разнесённые эпизоды складываются', () => {
    const result = illnessInPeriod(
      [
        episode({ id: 'a', start: '2026-09-07', end: '2026-09-07' }),
        episode({ id: 'b', start: '2026-09-12', end: '2026-09-20' }),
      ],
      week,
      DAY,
    )
    expect(result.days).toBe(3)
  })

  it('открытый длится до дня расчёта, в идущем промежутке — не дальше', () => {
    const open = [episode({ start: '2026-09-09', end: null })]
    expect(illnessInPeriod(open, week, '2026-09-11').days).toBe(3)
    expect(illnessInPeriod(open, week, DAY)).toEqual({ days: 5, episodes: 1, started: 1, open: 1 })
  })

  it('конец позже дня расчёта обрезается днём расчёта', () => {
    const result = illnessInPeriod([episode({ start: '2026-09-08', end: '2026-09-30' })], week, '2026-09-10')
    expect(result.days).toBe(3)
  })

  it('начатый позже дня расчёта и после промежутка — не в счёт', () => {
    expect(illnessInPeriod([episode({ start: '2026-09-12', end: null })], week, '2026-09-10').episodes).toBe(0)
    expect(illnessInPeriod([episode({ start: '2026-09-14', end: '2026-09-15' })], week, DAY).episodes).toBe(0)
  })

  it('конец раньше начала, нечитаемое начало и надгробие — не в счёт', () => {
    const result = illnessInPeriod(
      [
        episode({ id: 'a', start: '2026-09-10', end: '2026-09-08' }),
        episode({ id: 'b', start: '10.09.2026' }),
        episode({ id: 'c', start: '2026-09-08', end: '2026-09-09', deleted: true }),
      ],
      week,
      DAY,
    )
    expect(result).toEqual({ days: 0, episodes: 0, started: 0, open: 0 })
  })
})

describe('series', () => {
  const weights = [
    measure({ id: 'm1', date: '2026-01-01', value: 80 }),
    measure({ id: 'm2', date: '2026-06-01', value: 77.5 }),
    measure({ id: 'm3', date: '2026-09-01', value: 75 }),
  ]

  it('выстраивает точки по возрастанию даты и считает края', () => {
    const row = series(weights, 'weight')
    expect(row?.points.map((point) => point.value)).toEqual([80, 77.5, 75])
    expect(row?.min).toBe(75)
    expect(row?.max).toBe(80)
    expect(row?.delta).toBe(-5)
  })

  it('чужую метрику не берёт', () => {
    const mixed = [...weights, measure({ id: 'bp', metric: 'bp', value: 120, value2: 80 })]
    expect(series(mixed, 'weight')?.points).toHaveLength(3)
    expect(series(mixed, 'bp')?.points[0]?.value2).toBe(80)
  })

  it('два измерения за день схлопываются в позднейшее по правке', () => {
    const twice = [
      measure({ id: 'утро', date: '2026-09-01', value: 75, updatedAt: '2026-09-01T07:00:00.000Z' }),
      measure({ id: 'вечер', date: '2026-09-01', value: 76, updatedAt: '2026-09-01T21:00:00.000Z' }),
    ]
    const row = series(twice, 'weight')
    expect(row?.points).toHaveLength(1)
    expect(row?.points[0]?.value).toBe(76)
  })

  it('удалённые и битые не участвуют', () => {
    const dirty = [
      ...weights,
      measure({ id: 'gone', date: '2026-10-01', value: 60, deleted: true }),
      measure({ id: 'bad', date: 'вчера', value: 60 }),
      measure({ id: 'nan', date: '2026-10-02', value: Number.NaN }),
    ]
    expect(series(dirty, 'weight')?.points).toHaveLength(3)
  })

  it('пустой ряд — null, а не график из нуля точек', () => {
    expect(series([], 'weight')).toBeNull()
  })

  it('перечисляет заведённые метрики', () => {
    const mixed = [...weights, measure({ id: 'bp', metric: 'bp', value: 120 })]
    expect(metricsOf(mixed)).toEqual(['bp', 'weight'])
  })
})

describe('activityTotals', () => {
  const list = [
    session({ id: 's1', activity: 'бег', date: '2026-09-01', durationMin: 30, distanceKm: 5 }),
    session({ id: 's2', activity: 'бег', date: '2026-09-03', durationMin: 40, distanceKm: 7.5 }),
    session({ id: 's3', activity: 'зарядка', date: '2026-09-02', durationMin: 15 }),
  ]

  it('складывает минуты и километры по видам, частые сверху', () => {
    expect(activityTotals(list)).toEqual([
      { activity: 'бег', sessions: 2, minutes: 70, km: 12.5 },
      { activity: 'зарядка', sessions: 1, minutes: 15, km: 0 },
    ])
  })

  it('тренировка без длительности и дистанции всё равно считается', () => {
    const totals = activityTotals([session({ activity: 'йога' })])
    expect(totals[0]).toEqual({ activity: 'йога', sessions: 1, minutes: 0, km: 0 })
  })

  it('период отсекает по дате', () => {
    expect(activityTotals(list, { from: '2026-09-02' })).toEqual([
      { activity: 'бег', sessions: 1, minutes: 40, km: 7.5 },
      { activity: 'зарядка', sessions: 1, minutes: 15, km: 0 },
    ])
  })

  it('удалённые и битые даты не считаются', () => {
    const dirty = [...list, session({ id: 'gone', deleted: true }), session({ id: 'bad', date: '?' })]
    expect(activityTotals(dirty)).toHaveLength(2)
  })
})

describe('правка эпизода', () => {
  const before = episode({ end: null, note: 'температура', refs: ['s1'], symptoms: ['throat'] })

  it('стёртая заметка пропадает из записи совсем, остальное цело', () => {
    const after = editedEpisode(before, { note: '' })
    expect(after).not.toHaveProperty('note')
    expect(after).toEqual(episode({ end: null, refs: ['s1'], symptoms: ['throat'] }))
  })

  it('кнопка присылает один конец — заметка и ссылки на месте', () => {
    const closed = editedEpisode(before, { end: '2026-09-05' })
    expect(closed).toEqual({ ...before, end: '2026-09-05' })
    expect(editedEpisode(closed, { end: null })).toEqual(before)
  })

  it('ничего не меняли — запись прежняя', () => {
    expect(editedEpisode(before, {})).toEqual(before)
  })
})

describe('правка измерения и тренировки', () => {
  it('измерение остаётся той же записью с новыми значениями', () => {
    const before = measure({ id: 'm7', value: 75, note: 'утром' })
    const after = editedMeasure(before, { metric: 'weight', date: '2026-09-02', value: 74.2, note: 'натощак' })
    expect(after).toEqual({
      id: 'm7',
      updatedAt: T,
      metric: 'weight',
      date: '2026-09-02',
      value: 74.2,
      note: 'натощак',
    })
  })

  it('стёртые в форме второе значение и заметка пропадают, а не остаются прежними', () => {
    const before = measure({ metric: 'bp', value: 120, value2: 80, note: 'после бега' })
    const after = editedMeasure(before, { metric: 'bp', date: before.date, value: 118 })
    expect(after).not.toHaveProperty('value2')
    expect(after).not.toHaveProperty('note')
  })

  it('тренировка: стёртые минуты, километры и заметка пропадают, ссылки остаются', () => {
    const before = session({ id: 's9', durationMin: 30, distanceKm: 5, note: 'тяжело', refs: ['e1'] })
    const after = editedSession(before, { activity: 'зал', date: '2026-09-02', durationMin: 45 })
    expect(after).toEqual({
      id: 's9',
      updatedAt: T,
      activity: 'зал',
      date: '2026-09-02',
      durationMin: 45,
      refs: ['e1'],
    })
  })

  // Форма отдаёт все свои поля и без правки: разойдись запись хоть полем,
  // нетронутое сошло бы за правку и стёрло чужое (Р-128).
  it('измерение без правок — та же запись, полей не прибавилось', () => {
    const { metric, date } = measure()
    const plain = measure()
    expect(editedMeasure(plain, { metric, date, value: plain.value })).toStrictEqual(plain)
    const full = measure({ metric: 'bp', value: 120, value2: 80, note: 'утром' })
    expect(editedMeasure(full, { metric: 'bp', date, value: 120, value2: 80, note: 'утром' })).toStrictEqual(full)
  })

  it('тренировка без правок — та же запись, полей не прибавилось', () => {
    const { activity, date } = session()
    expect(editedSession(session(), { activity, date })).toStrictEqual(session())
    const full = session({ durationMin: 30, distanceKm: 5, note: 'тяжело', refs: ['e1'] })
    expect(editedSession(full, { activity, date, durationMin: 30, distanceKm: 5, note: 'тяжело' })).toStrictEqual(full)
  })

  it('поправленная тренировка пересчитывает свод, а не прибавляется к нему', () => {
    const list = [session({ id: 's1', durationMin: 30 }), session({ id: 's2', durationMin: 20 })]
    const edited = list.map((each) =>
      each.id === 's1' ? editedSession(each, { activity: 'бег', date: each.date, durationMin: 50 }) : each,
    )
    expect(activityTotals(edited)).toEqual([{ activity: 'бег', sessions: 2, minutes: 70, km: 0 }])
  })
})

describe('trainingTotals — Р-90', () => {
  const week = { from: '2026-09-07', to: '2026-09-13' }

  it('сумма — вместе с тем, у скольких тренировок она есть', () => {
    const totals = trainingTotals(
      [
        session({ id: 'a', date: '2026-09-07', durationMin: 30, distanceKm: 5.25 }),
        session({ id: 'b', date: '2026-09-09', activity: 'зал', durationMin: 45 }),
        session({ id: 'c', date: '2026-09-13', distanceKm: 3.1 }),
        session({ id: 'd', date: '2026-09-10', activity: 'зал' }),
      ],
      week,
    )
    expect(totals).toEqual({ count: 4, minutes: 75, withMinutes: 2, km: 8.35, withKm: 2 })
  })

  it('ноль, минус и мусор — не длительность; вне промежутка, надгробие и кривая дата — не в счёт', () => {
    const totals = trainingTotals(
      [
        session({ id: 'a', date: '2026-09-08', durationMin: 0, distanceKm: -1 }),
        session({ id: 'b', date: '2026-09-08', durationMin: Number.NaN }),
        session({ id: 'c', date: '2026-09-14', durationMin: 30 }),
        session({ id: 'd', date: '2026-09-08', durationMin: 30, deleted: true }),
        session({ id: 'e', date: '08.09.2026', durationMin: 30 }),
      ],
      week,
    )
    expect(totals).toEqual({ count: 2, minutes: 0, withMinutes: 0, km: 0, withKm: 0 })
  })
})

describe('здоровая полоса', () => {
  it('считает дни с последнего выздоровления', () => {
    // То, из-за чего всё и затевалось: год без болезней не отражался
    // на экране никак, потому что промежутки считаются только между
    // эпизодами, а последнюю полосу закрыть нечем.
    const stats = healthStats([episode({ start: '2025-09-01', end: '2025-09-05' })], {}, NOW)
    expect(stats.healthySince).toBe('2025-09-05')
    expect(stats.healthyDays).toBe(369)
  })

  it('молчит, пока эпизод открыт: «не болел» тогда неправда', () => {
    const list = [
      episode({ id: 'a', start: '2025-09-01', end: '2025-09-05' }),
      episode({ id: 'b', start: '2026-09-01', end: null }),
    ]
    const stats = healthStats(list, {}, NOW)
    expect(stats.healthyDays).toBeNull()
    expect(stats.healthySince).toBeNull()
  })

  it('без единого закрытого эпизода считать не из чего', () => {
    expect(healthStats([], {}, NOW).healthyDays).toBeNull()
  })

  it('берёт самый поздний конец, а не конец последнего начавшегося', () => {
    // Эпизоды накладываются: начатый раньше может кончиться позже.
    const list = [
      episode({ id: 'долгий', start: '2026-01-01', end: '2026-06-01' }),
      episode({ id: 'короткий', start: '2026-02-01', end: '2026-02-03' }),
    ]
    expect(healthStats(list, {}, NOW).healthySince).toBe('2026-06-01')
  })

  it('выздоровление сегодня — ноль дней, а не минус', () => {
    const stats = healthStats([episode({ start: '2026-09-01', end: NOW })], {}, NOW)
    expect(stats.healthyDays).toBe(0)
  })
})
