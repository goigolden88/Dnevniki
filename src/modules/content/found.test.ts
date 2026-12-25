import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentEntry } from '../../app/model.ts'
import { addDays, type DateStr } from '../../shared/core/dates.ts'
import { finishPatch, staleDays, staleWatching } from './content.ts'
import {
  ASK_EVERY_MS,
  ASK_LIKED_EVERY_DAYS,
  canFind,
  createFound,
  datesFor,
  dueShows,
  FOUND_KEY,
  learned,
  linkOf,
  readFound,
  withLink,
  type Found,
  type Known,
} from './found.ts'
import { linkedNote, releaseText } from './labels.ts'
import { LIKED_FROM } from './reasons.ts'
import { isFound, releaseState, SEASON_AHEAD_DAYS, sortPlanned, upcoming, type Release } from './release.ts'
import type { Answer, Episode, ShowDates } from './tvmaze.ts'

/** Четверг, полдень по UTC. */
const DAY = '2026-12-24'
const NOW = new Date(`${DAY}T12:00:00.000Z`)

function entry(over: Partial<ContentEntry> = {}): ContentEntry {
  return {
    id: 'c1',
    updatedAt: '2026-12-01T00:00:00.000Z',
    type: 'series',
    title: 'Фрирен',
    titleOrig: 'Frieren',
    start: '2026-12',
    end: null,
    status: 'active',
    score: null,
    comment: 'с субтитрами',
    ext: { source: 'tvmaze', id: '7' },
    ...over,
  }
}
const liked = (over: Partial<ContentEntry> = {}) => entry({ status: 'done', score: LIKED_FROM, ...over })

/** Серия в полдень UTC — день тот же в любом поясе, где идут тесты. */
const ep = (day: DateStr, number: number | null, season: number | null = 1): Episode => ({
  at: `${day}T12:00:00+00:00`,
  season,
  number,
})
const known = (over: Partial<Known> = {}): Known => ({
  asked: NOW.toISOString(),
  name: 'Frieren',
  next: null,
  prev: null,
  first: null,
  ...over,
})
const at = (over: Partial<Known>): Found => ({ 7: known(over) })

/** Строка на экране: null — её нет. */
function text(each: ContentEntry, found: Found, day: DateStr = DAY): string | null {
  const state = releaseState(each, day, datesFor([each], found))
  return state === null ? null : releaseText(state, day)
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('связь с сериалом', () => {
  it('«привязать» и «Отвязать» не трогают остальных полей', () => {
    const plain = entry()
    delete plain.ext
    const linked = withLink(plain, '7')
    expect(linked).toEqual({ ...plain, ext: { source: 'tvmaze', id: '7' } })
    expect(withLink(linked, null)).toEqual(plain)
    expect('ext' in withLink(linked, null)).toBe(false)
    expect('ext' in plain).toBe(false)
  })

  it('обложка чужой связи при привязке остаётся', () => {
    const other = entry({ ext: { source: 'shikimori', id: '5', cover: 'x.jpg' } })
    expect(linkOf(other)).toBeNull()
    expect(withLink(other, '7').ext).toEqual({ source: 'tvmaze', id: '7', cover: 'x.jpg' })
  })

  it.each([null, 'tvmaze', {}, { source: 'tvmaze' }, { source: 'tvmaze', id: 7 }, { source: 'tvmaze', id: '7/../x' }])(
    'кривая связь — как будто её нет: %j',
    (ext) => {
      expect(linkOf(entry({ ext: ext as never }))).toBeNull()
    },
  )

  it('ищут у аниме и сериала в любом статусе, кроме «брошено»', () => {
    for (const status of ['planned', 'active', 'done'] as const) {
      expect(canFind(entry({ status }))).toBe(true)
      expect(canFind(entry({ status, type: 'anime' }))).toBe(true)
      expect(canFind(entry({ status, type: 'film' }))).toBe(false)
    }
    expect(canFind(entry({ status: 'dropped' }))).toBe(false)
    expect(canFind(entry({ deleted: true }))).toBe(false)
  })
})

describe('строка с номером серии', () => {
  it('ближайшая — с номером, теми же словами о дне', () => {
    const found = at({ prev: ep('2026-12-18', 4), next: ep('2026-12-25', 5) })
    expect(text(entry(), found, '2026-12-20')).toBe('5-я серия — в пятницу')
    expect(text(entry(), found, '2026-12-18')).toBe('4-я серия — сегодня')
    expect(text(entry(), found, '2026-12-19')).toBe('вышла вчера, 5-я серия — в пятницу')
    expect(text(entry(), found, '2026-12-24')).toBe('5-я серия — завтра')
  })

  it('первая в сезоне — сезон, с датой', () => {
    const found = at({ prev: ep('2024-03-22', 28), next: ep('2027-04-12', 1, 2) })
    expect(text(entry({ status: 'planned' }), found)).toBe('2-й сезон — 12 апреля 2027')
    expect(text(entry({ status: 'planned' }), found, '2027-01-10')).toBe('2-й сезон — 12 апреля')
  })

  it('впереди ничего — «вышла» неделю, потом молчит', () => {
    const found = at({ prev: ep('2026-12-20', 12) })
    expect(text(entry(), found, '2026-12-21')).toBe('12-я серия вышла вчера')
    expect(text(entry(), found, '2026-12-27')).toBe('12-я серия вышла 7 дней назад')
    expect(text(entry(), found, '2026-12-28')).toBeNull()
    expect(text(entry(), at({ prev: ep('2026-12-20', 1, 3) }), '2026-12-22')).toBe('3-й сезон вышел 2 дня назад')
  })

  it('обещанная серия прошла, а базу с тех пор не спросили — «вышла»', () => {
    expect(text(entry(), at({ next: ep('2026-12-23', 5) }))).toBe('5-я серия вышла вчера')
  })

  it('номера база не знает — прежние слова', () => {
    expect(text(entry(), at({ next: ep('2026-12-25', null) }))).toBe('новая серия завтра')
    expect(text(entry(), at({ prev: ep('2026-12-23', null) }))).toBe('вышла вчера')
  })

  it('день — по часам устройства: ночной эфир — другое число', () => {
    const night = { at: '2026-12-25T20:30:00+00:00', season: 1, number: 5 }
    vi.stubEnv('TZ', 'Asia/Tokyo')
    expect(datesFor([entry()], at({ next: night })).get('c1')?.[0]?.day).toBe('2026-12-26')
    vi.stubEnv('TZ', 'America/New_York')
    expect(datesFor([entry()], at({ next: night })).get('c1')?.[0]?.day).toBe('2026-12-25')
  })
})

describe('руками — главнее', () => {
  const found = at({ next: ep('2026-12-25', 5) })
  const own = (release: Release) => entry({ release })

  it('введённая дата показывается вместо найденной', () => {
    expect(text(own({ date: '2026-12-28' }), found)).toBe('выходит в понедельник')
    expect(text(own({ date: '2027-01' }), found)).toBe('выходит в январе 2027')
    expect(text(own({ date: '2026-12-23' }), found)).toBe('вышла вчера')
  })

  it('введённой сказать нечего — прошла или расписание кончилось — найденная', () => {
    expect(text(own({ date: '2026-11-01' }), found)).toBe('5-я серия — завтра')
    expect(text(own({ date: '2026-01-02', weekly: true }), found)).toBe('5-я серия — завтра')
    expect(text(own({ date: '2026-01-02', weekly: true }), {})).toBe('расписание кончилось — обновить?')
  })

  it('источник называется только под найденной', () => {
    const state = (each: ContentEntry) => releaseState(each, DAY, datesFor([each], found))
    expect(isFound(state(entry()))).toBe(true)
    expect(isFound(state(own({ date: '2026-12-28' })))).toBe(false)
    expect(isFound(null)).toBe(false)
  })
})

describe('новый сезон просмотренного', () => {
  const season = at({ next: ep('2027-04-12', 1, 2), first: ep('2027-04-12', 1, 2) })
  const rows = (each: ContentEntry, found: Found, day: DateStr) =>
    upcoming([each], day, datesFor([each], found)).map(
      (row) => `${row.entry.title}: ${releaseText(row.state, day)}`,
    )

  it('в «Выходит» — за 30 дней до первой серии и 7 после', () => {
    expect(SEASON_AHEAD_DAYS).toBe(30)
    expect(rows(liked(), season, '2027-03-12')).toEqual([])
    expect(rows(liked(), season, '2027-03-13')).toEqual(['Фрирен: 2-й сезон — 12 апреля'])
    expect(rows(liked(), season, '2027-04-19')).toEqual(['Фрирен: 2-й сезон вышел 7 дней назад'])
    expect(rows(liked(), season, '2027-04-20')).toEqual([])
  })

  it('об обычных сериях молчит', () => {
    const middle = at({ prev: ep('2026-12-18', 4), next: ep('2026-12-25', 5) })
    expect(rows(liked(), middle, DAY)).toEqual([])
    expect(text(liked(), middle)).toBeNull()
  })

  it('оценка ниже порога, без оценки, брошено, без связи — молчит', () => {
    const day = '2027-04-10'
    expect(rows(liked({ score: LIKED_FROM - 0.1 }), season, day)).toEqual([])
    expect(rows(liked({ score: null }), season, day)).toEqual([])
    expect(rows(entry({ status: 'dropped', score: 9 }), season, day)).toEqual([])
    expect(rows(withLink(liked(), null), season, day)).toEqual([])
  })

  it('«к просмотру» — по-прежнему за 7 дней', () => {
    const planned = entry({ status: 'planned', start: null })
    expect(rows(planned, season, '2027-04-04')).toEqual([])
    expect(rows(planned, season, '2027-04-05')).toEqual(['Фрирен: 2-й сезон — 12 апреля'])
  })

  it('сезон вышел целиком: база отдаёт последнюю серию, начало помнится', () => {
    const old = known({ next: ep('2026-12-20', 1, 2), first: ep('2026-12-20', 1, 2) })
    const after = learned(old, { name: 'X', next: null, prev: ep('2026-12-20', 8, 2) }, NOW)
    expect(after.first).toEqual(ep('2026-12-20', 1, 2))
    expect(rows(liked(), { 7: after }, DAY)).toEqual(['Фрирен: 2-й сезон вышел 4 дня назад'])
  })

  it('сезон перенесли — новая дата; сняли — даты нет', () => {
    const old = known({ next: ep('2027-04-12', 1, 2), first: ep('2027-04-12', 1, 2) })
    const moved = { name: 'X', next: ep('2027-05-10', 1, 2), prev: null }
    expect(learned(old, moved, NOW).first).toEqual(moved.next)
    expect(learned(old, { name: 'X', next: null, prev: null }, NOW).first).toBeNull()
  })
})

describe('«к просмотру» посреди сезона — Р-120', () => {
  const planned = entry({ status: 'planned', start: null })
  const shown = (found: Found, day: DateStr) =>
    upcoming([planned], day, datesFor([planned], found)).map((each) => releaseText(each.state, day))

  it('неделя после первой серии — в «Выходит», дальше — нет, а строка в карточке есть', () => {
    // База отвечает каждый день: первая вышла 4 декабря, дальше по пятницам.
    const days = ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25'].map((day, i) => ep(day, i + 1, 2))
    let known7: Known | undefined
    const seen: string[] = []
    for (let day = '2026-11-20'; day < '2026-12-25'; day = addDays(day, 1)) {
      const prev = days.filter((each) => each.at.slice(0, 10) <= day).at(-1) ?? null
      const next = days.find((each) => each.at.slice(0, 10) > day) ?? null
      known7 = learned(known7, { name: 'X', next, prev }, new Date(`${day}T20:00:00.000Z`))
      expect(text(planned, { 7: known7 }, day)).not.toBeNull()
      if (shown({ 7: known7 }, day).length > 0) seen.push(day)
    }
    expect([seen[0], seen.at(-1), seen.length]).toEqual(['2026-11-27', '2026-12-11', 15])
  })

  it('начало чужого сезона не в счёт', () => {
    const next = ep('2026-12-25', 5, 2)
    expect(shown(at({ next, first: ep('2026-12-20', 1, 1) }), DAY)).toEqual([])
    expect(shown(at({ next, first: ep('2026-12-20', 1, 2) }), DAY)).toEqual(['5-я серия — завтра'])
  })
})

describe('найденная дата — в том же расчёте, что введённая', () => {
  const old = { start: '2026-01', updatedAt: '2026-02-01T00:00:00.000Z' }
  const stale = (found: Found) => staleDays(entry(old), DAY, 30, datesFor([entry(old)], found))

  it('«Ещё смотришь?»: впереди серия — молчит, кончились — считает от последней', () => {
    expect(stale({})).not.toBeNull()
    expect(stale(at({ next: ep('2027-02-01', 5) }))).toBeNull()
    expect(stale(at({ prev: ep(addDays(DAY, -29), 12) }))).toBeNull()
    expect(stale(at({ prev: ep(addDays(DAY, -30), 12) }))).toBe(30)
    const dates = datesFor([entry(old)], at({ next: ep('2027-02-01', 5) }))
    expect(staleWatching([entry(old)], DAY)).toHaveLength(1)
    expect(staleWatching([entry(old)], DAY, dates)).toEqual([])
  })

  it('«Досмотрел» после недавней последней серии пишет день', () => {
    const dates = datesFor([entry(old)], at({ prev: ep(addDays(DAY, -20), 12) }))
    expect(finishPatch(entry(old), 'done', DAY)).toEqual({ status: 'done' })
    expect(finishPatch(entry(old), 'done', DAY, dates)).toEqual({ status: 'done', end: DAY })
  })

  it('«к просмотру» с найденной датой впереди — сверху', () => {
    const list = [
      entry({ id: 'a', title: 'Аватар', status: 'planned', ext: { source: 'tvmaze', id: '8' } }),
      entry({ id: 'b', title: 'Ясон', status: 'planned' }),
    ]
    const dates = datesFor(list, at({ next: ep('2027-04-12', 1, 2) }))
    expect(sortPlanned(list, DAY, dates).map((each) => each.title)).toEqual(['Ясон', 'Аватар'])
  })
})

describe('почему найденной даты не видно', () => {
  const note = (each: ContentEntry, found: Found) =>
    linkedNote(each, found[7], releaseState(each, DAY, datesFor([each], found)))

  it('дата на месте — молчит, иначе — причина', () => {
    const next = at({ next: ep('2026-12-25', 5) })
    expect(note(entry(), next)).toBe('')
    expect(note(entry({ release: { date: '2026-12-28' } }), next)).toContain('введённая руками')
    expect(note(liked({ score: 6 }), next)).toContain(`оценка от ${LIKED_FROM}`)
    expect(note(entry(), {})).toContain('когда база ответит')
    expect(note(entry(), at({}))).toContain('следующей серии база пока не знает')
    expect(note(liked(), at({}))).toContain('О новом сезоне база пока не знает')
  })
})

describe('когда спрашивать', () => {
  const asked = (ms: number): Found => at({ asked: new Date(NOW.getTime() - ms).toISOString() })
  const due = (each: ContentEntry, found: Found) => dueShows([each], found, NOW.getTime())

  it('«смотрю» и «к просмотру» — не чаще раза в сутки', () => {
    for (const status of ['active', 'planned'] as const) {
      expect(due(entry({ status }), {})).toEqual(['7'])
      expect(due(entry({ status }), asked(ASK_EVERY_MS - 1))).toEqual([])
      expect(due(entry({ status }), asked(ASK_EVERY_MS))).toEqual(['7'])
    }
  })

  it('просмотренное с оценкой от порога — не чаще раза в неделю', () => {
    expect(ASK_LIKED_EVERY_DAYS).toBe(7)
    const week = ASK_LIKED_EVERY_DAYS * ASK_EVERY_MS
    expect(due(liked(), asked(week - 1))).toEqual([])
    expect(due(liked(), asked(week))).toEqual(['7'])
  })

  it('не привязано, низко оценено, брошено, удалено, уже не сериал — никогда', () => {
    expect(due(withLink(entry(), null), {})).toEqual([])
    expect(due(entry({ ext: { source: 'shikimori', id: '7' } }), {})).toEqual([])
    expect(due(liked({ score: LIKED_FROM - 1 }), {})).toEqual([])
    expect(due(entry({ status: 'dropped' }), {})).toEqual([])
    expect(due(entry({ deleted: true }), {})).toEqual([])
    expect(due(entry({ type: 'film' }), {})).toEqual([])
  })

  it('два сезона одного сериала — один запрос; кого давно не спрашивали — раньше', () => {
    const list = [entry(), liked({ id: 'c2' }), entry({ id: 'c3', ext: { source: 'tvmaze', id: '9' } })]
    expect(dueShows(list, asked(ASK_EVERY_MS), NOW.getTime())).toEqual(['9', '7'])
  })

  it('часы ушли назад — спрашивает, а не ждёт будущего', () => {
    expect(due(entry(), asked(-ASK_EVERY_MS))).toEqual(['7'])
  })
})

describe('обновление', () => {
  const next: ShowDates = { name: 'Frieren', next: ep('2026-12-25', 5), prev: null }

  /** Даты на подставной базе и подставных настройках. */
  function setup(reply: (id: string) => Answer<ShowDates>, demo = false) {
    const stored = new Map<string, unknown>()
    const state = { entries: [entry()], now: NOW }
    const dates = vi.fn((id: string) => Promise.resolve(reply(id)))
    const reopen = vi.fn()
    const found = createFound({
      settings: {
        get: <T,>(key: string) => Promise.resolve(stored.get(key) as T | undefined),
        set: (key, value) => Promise.resolve(void stored.set(key, value)),
      },
      entries: () => Promise.resolve(state.entries),
      tvmaze: { dates, reopen },
      demo,
      now: () => state.now,
    })
    return { found, dates, reopen, stored, state }
  }

  it('пока настройки не прочитаны, пустота — не ответ; прочитаны или не читаются — ответ', async () => {
    const { found } = setup(() => ({ kind: 'ok', value: next }))
    const seen: boolean[] = []
    found.subscribe(() => seen.push(found.isRead()))
    expect(found.isRead()).toBe(false)
    await found.open()
    expect(seen[0]).toBe(true)

    const broken = createFound({
      settings: { get: () => Promise.reject(new Error('нет базы')), set: () => Promise.resolve() },
      entries: () => Promise.resolve([]),
      tvmaze: { dates: () => Promise.resolve({ kind: 'down' }), reopen: () => undefined },
      demo: false,
    })
    await broken.open()
    expect(broken.isRead()).toBe(true)
    expect(broken.current()).toEqual({})
  })

  it('ответ ложится в настройки устройства, запись не меняется', async () => {
    const { found, stored, state } = setup(() => ({ kind: 'ok', value: next }))
    const before = structuredClone(state.entries)
    const heard = vi.fn()
    found.subscribe(heard)
    await found.open()
    expect(found.current()[7]).toEqual(known({ next: next.next }))
    expect(readFound(structuredClone(stored.get(FOUND_KEY)))).toEqual(found.current())
    expect(state.entries).toEqual(before)
    expect(heard).toHaveBeenCalled()
  })

  it('открыли снова в тот же день — запроса нет, через сутки — есть', async () => {
    const { found, dates, state } = setup(() => ({ kind: 'ok', value: next }))
    await found.open()
    await found.open()
    expect(dates).toHaveBeenCalledTimes(1)
    state.now = new Date(NOW.getTime() + ASK_EVERY_MS)
    await found.open()
    expect(dates).toHaveBeenCalledTimes(2)
  })

  it.each<Answer<ShowDates>>([{ kind: 'limit' }, { kind: 'down' }, { kind: 'bad' }])(
    'не ответила как надо (%j) — прежнее цело',
    async (failure) => {
      let answer: Answer<ShowDates> = { kind: 'ok', value: next }
      const { found, state } = setup(() => answer)
      await found.open()
      answer = failure
      state.now = new Date(NOW.getTime() + ASK_EVERY_MS)
      await found.open()
      expect(found.current()[7]).toMatchObject({ next: next.next, name: 'Frieren' })
    },
  )

  it('429 — остальных в этот раз не спрашивает; нет сети — бросает после двух', async () => {
    const many = ['7', '8', '9', '10'].map((id) => entry({ id: `c${id}`, ext: { source: 'tvmaze', id } }))
    for (const [kind, calls] of [
      ['limit', 1],
      ['down', 2],
      ['bad', 4],
    ] as const) {
      const { found, dates, state } = setup(() => ({ kind }))
      state.entries = many
      await found.open()
      expect(dates).toHaveBeenCalledTimes(calls)
    }
  })

  it('отвязали посреди прохода — о нём уже не спрашивает; отвязанное из настроек уходит', async () => {
    const other = entry({ id: 'c8', ext: { source: 'tvmaze', id: '8' } })
    const { found, dates, state } = setup((id) => {
      if (id === '7') state.entries = [entry()]
      return { kind: 'ok', value: next }
    })
    state.entries = [entry(), other]
    await found.open()
    expect(dates.mock.calls).toEqual([['7']])
    state.entries = [other]
    await found.refresh()
    expect(Object.keys(found.current())).toEqual(['8'])
  })

  it('демо — ни одного запроса', async () => {
    const { found, dates } = setup(() => ({ kind: 'ok', value: next }), true)
    await found.open()
    await found.refresh()
    expect(dates).not.toHaveBeenCalled()
  })

  it('сбой базы устройства не вылетает наружу и не запирает следующий раз', async () => {
    const { found, dates, state } = setup(() => ({ kind: 'ok', value: next }))
    const good = state.entries
    Object.defineProperty(state, 'entries', {
      configurable: true,
      get: () => {
        throw new Error('база закрыта')
      },
    })
    await expect(found.open()).resolves.toBeUndefined()
    Object.defineProperty(state, 'entries', { value: good })
    await found.open()
    expect(dates).toHaveBeenCalledTimes(1)
  })

  it('кривое в настройках — как будто его нет', () => {
    for (const junk of [undefined, null, 'x', 5]) expect(readFound(junk)).toEqual({})
    expect(
      readFound({
        1: null,
        2: { asked: 5, name: 'X' },
        3: { ...known(), next: { at: 'скоро' }, prev: 'x', first: { at: '2026-12-25', season: '1' } },
      }),
    ).toEqual({ 3: known({ first: { at: '2026-12-25', season: null, number: null } }) })
  })
})
