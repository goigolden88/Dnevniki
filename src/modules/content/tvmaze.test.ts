import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { showText } from './labels.ts'
import {
  BURST,
  BURST_MS,
  createTvmaze,
  parseDates,
  parseEpisode,
  parseSearch,
  parseShow,
  SHOWS_LIMIT,
  TIMEOUT_MS,
} from './tvmaze.ts'

/** Ответ живой базы на «Frieren» 24.12.2026, лишние поля оставлены как пришли. */
const FRIEREN = {
  id: 69956,
  url: 'https://www.tvmaze.com/shows/69956/frieren-beyond-journeys-end',
  name: "Frieren: Beyond Journey's End",
  type: 'Animation',
  language: 'Japanese',
  genres: ['Anime'],
  status: 'To Be Determined',
  runtime: 30,
  premiered: '2023-09-29',
  ended: null,
  schedule: { time: '01:00', days: ['Friday'] },
  rating: { average: 7.7 },
  network: { id: 137, name: 'NTV', country: { name: 'Japan', code: 'JP', timezone: 'Asia/Tokyo' }, officialSite: null },
  webChannel: null,
  image: { medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/479/1198409.jpg' },
  summary: '<p>The mage Frieren defeated the Demon King.</p>',
  updated: 1791476907,
}

const EPISODE = {
  id: 1,
  name: 'Five',
  season: 2,
  number: 5,
  type: 'regular',
  airdate: '2026-12-25',
  airtime: '23:30',
  airstamp: '2026-12-25T14:30:00+00:00',
}

describe('разбор поиска', () => {
  it('настоящий ответ: только то, по чему узнают, — без обложки, описания и чужой оценки', () => {
    expect(parseSearch([{ score: 0.54, show: FRIEREN }])).toEqual([
      {
        id: '69956',
        name: "Frieren: Beyond Journey's End",
        year: '2023',
        country: 'JP',
        channel: 'NTV',
        running: true,
      },
    ])
  })

  it('приметы словами: год, страна или канал, «идёт» или «закончен»', () => {
    const text = (over: object) => showText(parseShow({ ...FRIEREN, ...over })!)
    expect(text({})).toBe('2023 · Япония · идёт')
    expect(text({ status: 'Ended' })).toBe('2023 · Япония · закончен')
    expect(text({ network: null, webChannel: { name: 'YouTube', country: null }, status: 'Running' })).toBe(
      '2023 · YouTube · идёт',
    )
    // База молчит — выдумывать нечего.
    expect(text({ network: null, premiered: null, status: 'In Development' })).toBe('')
  })

  it('пустые поля и чужой тип — приметы нет, сериал на месте', () => {
    expect(parseShow({ id: 7, name: 'X', premiered: 5, network: 'NTV', webChannel: [], status: null })).toEqual({
      id: '7',
      name: 'X',
      year: null,
      country: null,
      channel: null,
      running: null,
    })
    expect(parseShow({ ...FRIEREN, network: { name: '', country: { code: 'Japan' } } })).toMatchObject({
      country: null,
      channel: null,
    })
  })

  it('без номера или названия выбрать нельзя — строки нет, остальные целы', () => {
    for (const broken of [null, 'x', {}, { id: '7', name: 'X' }, { id: 7 }, { id: 7, name: ' ' }]) {
      expect(parseShow(broken)).toBeNull()
    }
    expect(parseSearch([null, { score: 1 }, { show: FRIEREN }])).toHaveLength(1)
  })

  it('не больше пяти; пусто — не нашлось; не читается ничего — мусор', () => {
    const many = Array.from({ length: 9 }, (_, at) => ({ show: { id: at + 1, name: `№${at}` } }))
    expect(parseSearch(many)).toHaveLength(SHOWS_LIMIT)
    expect(parseSearch([])).toEqual([])
    for (const junk of [null, 'ok', { error: 1 }, [1, 2]]) expect(parseSearch(junk)).toBeNull()
  })
})

describe('разбор серии', () => {
  it('время выхода с поясом главнее дня эфира, лишние поля не мешают', () => {
    expect(parseEpisode(EPISODE)).toEqual({ at: '2026-12-25T14:30:00+00:00', season: 2, number: 5 })
  })

  it('времени нет или оно кривое — день эфира; нет и его — серии нет', () => {
    for (const airstamp of ['', null, 'скоро', 5]) {
      expect(parseEpisode({ ...EPISODE, airstamp })?.at).toBe('2026-12-25')
      expect(parseEpisode({ ...EPISODE, airstamp, airdate: '' })).toBeNull()
    }
  })

  it('номера нет или он чужого типа — серия без номера', () => {
    expect(parseEpisode({ ...EPISODE, number: null, season: '2' })).toMatchObject({ season: null, number: null })
    expect(parseEpisode({ ...EPISODE, number: 0, season: 1.5 })).toMatchObject({ season: null, number: null })
  })

  it('сериал: ближайшей или обеих нет — так и есть; нечитаемая — мусор весь ответ', () => {
    const show = (embedded: unknown) => parseDates({ ...FRIEREN, _embedded: embedded })
    const parsed = parseEpisode(EPISODE)
    expect(show({ nextepisode: EPISODE })).toEqual({ name: FRIEREN.name, next: parsed, prev: null })
    expect(show({ previousepisode: EPISODE })).toEqual({ name: FRIEREN.name, next: null, prev: parsed })
    for (const none of [undefined, null, [], {}]) {
      expect(show(none)).toEqual({ name: FRIEREN.name, next: null, prev: null })
    }
    expect(show({ nextepisode: 'завтра' })).toBeNull()
    for (const junk of [null, [], {}, 'ok', { name: 'X' }]) expect(parseDates(junk)).toBeNull()
  })
})

describe('запросы', () => {
  type Call = { url: string; init: RequestInit }

  /** База на подставных ответах: `reply` — что вернуть на очередной запрос. */
  function base(reply: (at: number) => Response | Promise<Response>) {
    const calls: Call[] = []
    const net = {
      fetch: vi.fn((url: string, init: RequestInit) => {
        calls.push({ url, init })
        return Promise.resolve(reply(calls.length))
      }),
      now: () => Date.now(),
      sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
    }
    return { calls, tvmaze: createTvmaze(net) }
  }
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-24T10:00:00.000Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('в адресе только название; без cookie, адреса страницы и своих заголовков', async () => {
    const { calls, tvmaze } = base(() => json([{ show: FRIEREN }]))
    expect(await tvmaze.search('Фрирен & Ко?')).toMatchObject({ kind: 'ok' })
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0]!.url)
    expect(url.origin + url.pathname).toBe('https://api.tvmaze.com/search/shows')
    expect([...url.searchParams]).toEqual([['q', 'Фрирен & Ко?']])
    expect(calls[0]!.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' })
    expect(Object.keys(calls[0]!.init).sort()).toEqual(['credentials', 'referrerPolicy', 'signal'])
  })

  it('о датах — только номер сериала', async () => {
    const { calls, tvmaze } = base(() => json({ ...FRIEREN, _embedded: { nextepisode: EPISODE } }))
    expect(await tvmaze.dates('69956')).toMatchObject({ kind: 'ok', value: { next: { number: 5 } } })
    expect(calls[0]!.url).toBe('https://api.tvmaze.com/shows/69956?embed[]=nextepisode&embed[]=previousepisode')
  })

  it('429 — больше ни одного запроса до следующего открытия', async () => {
    const { calls, tvmaze } = base((at) => (at === 1 ? json({}, 429) : json([])))
    expect(await tvmaze.search('a')).toEqual({ kind: 'limit' })
    expect(await tvmaze.search('a')).toEqual({ kind: 'limit' })
    expect(await tvmaze.dates('1')).toEqual({ kind: 'limit' })
    expect(calls).toHaveLength(1)
    tvmaze.reopen()
    expect(await tvmaze.search('a')).toEqual({ kind: 'ok', value: [] })
  })

  it('обрыв, сбой базы и мусор — вид ответа, а не исключение', async () => {
    const { tvmaze } = base((at) => {
      if (at === 1) return Promise.reject(new TypeError('Failed to fetch'))
      if (at === 2) return json({}, 503)
      if (at === 3) return json({}, 404)
      return new Response('<html>')
    })
    const kinds: string[] = []
    for (let i = 0; i < 4; i++) kinds.push((await tvmaze.search('a')).kind)
    expect(kinds).toEqual(['down', 'down', 'bad', 'bad'])
  })

  it(`молчит дольше ${TIMEOUT_MS} мс — не ответила`, async () => {
    const tvmaze = createTvmaze({
      fetch: (_url, init) =>
        new Promise((_done, fail) => init.signal!.addEventListener('abort', () => fail(new Error('abort')))),
      now: () => Date.now(),
      sleep: () => Promise.resolve(),
    })
    let answer: unknown = null
    void tvmaze.search('a').then((value) => (answer = value))
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1)
    expect(answer).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(answer).toEqual({ kind: 'down' })
  })

  it(`не больше ${BURST} запросов за ${BURST_MS} мс`, async () => {
    const { calls, tvmaze } = base(() => json([]))
    const all = Promise.all(Array.from({ length: BURST * 2 + 1 }, () => tvmaze.search('a')))
    await vi.advanceTimersByTimeAsync(BURST_MS - 1)
    expect(calls).toHaveLength(BURST)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toHaveLength(BURST * 2)
    await vi.advanceTimersByTimeAsync(BURST_MS)
    await all
    expect(calls).toHaveLength(BURST * 2 + 1)
  })
})
