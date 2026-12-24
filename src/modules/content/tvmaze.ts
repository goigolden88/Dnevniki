/**
 * Разговор с базой TVmaze (Р-111): поиск сериала и его ближайшая серия.
 *
 * Единственное место, откуда приложение спрашивает дату в сети. Уходит только
 * то, что в адресе: текст поиска или номер сериала — без cookie и без адреса
 * страницы. Обложки, описания и оценки базы приходят в том же ответе и здесь
 * же отбрасываются.
 *
 * Сбой — не исключение, а вид ответа: нет сети, молчание, 429 и мусор — дело
 * обычное, и решает о них тот, кто спрашивал. Сеть и часы подаются снаружи,
 * тесты обходятся без базы.
 */

import { isDateStr } from '../../shared/core/dates.ts'

/** Имя базы в связи записи — `ext.source`. */
export const TVMAZE = 'tvmaze'

/** Куда уходит запрос — так база названа человеку. */
export const TVMAZE_HOST = 'tvmaze.com'

const API = `https://api.${TVMAZE_HOST}`

/** Сколько вариантов показывать. */
export const SHOWS_LIMIT = 5

/** Сколько ждать ответа. */
export const TIMEOUT_MS = 8_000

/** Потолок запросов: база разрешает двадцать за десять секунд, берём половину. */
export const BURST = 10
export const BURST_MS = 10_000

/** Найденный сериал — то, по чему человек узнаёт свой. */
export type Show = {
  id: string
  name: string
  /** `YYYY`. */
  year: string | null
  /** Код страны: «JP». */
  country: string | null
  /** Канал или сервис. */
  channel: string | null
  /** Null — база не говорит или сериал ещё не вышел. */
  running: boolean | null
}

export type Episode = {
  /** Момент эфира; база момента не назвала — день `YYYY-MM-DD`. */
  at: string
  season: number | null
  /** Номер в сезоне. У спецвыпуска его нет. */
  number: number | null
}

/** Что база знает о датах сериала. */
export type ShowDates = { name: string; next: Episode | null; prev: Episode | null }

export type Answer<T> =
  | { kind: 'ok'; value: T }
  /** 429: спрашивать хватит — до следующего открытия приложения. */
  | { kind: 'limit' }
  /** Нет сети, молчит дольше `TIMEOUT_MS` или сломана сама. */
  | { kind: 'down' }
  /** Ответила, но не тем, что можно прочитать. */
  | { kind: 'bad' }

// ─── Разбор ────────────────────────────────────────────────────────────────

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/** Номер сезона, серии или сериала: целое от одного. */
function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null
}

const RUNNING: Record<string, boolean> = { Running: true, 'To Be Determined': true, Ended: false }

/** Один найденный. Null — нет номера или названия: выбрать такой нельзя. */
export function parseShow(value: unknown): Show | null {
  const show = asObject(value)
  const id = asNumber(show?.id)
  const name = asText(show?.name)
  if (show === null || id === null || name === null) return null

  // У телеканала — `network`, у сервиса вроде Netflix — `webChannel`.
  const network = asObject(show.network)
  const web = asObject(show.webChannel)
  const country = asText((asObject(network?.country) ?? asObject(web?.country))?.code)
  const premiered = asText(show.premiered)
  return {
    id: String(id),
    name,
    year: premiered !== null && isDateStr(premiered) ? premiered.slice(0, 4) : null,
    country: country !== null && /^[A-Z]{2}$/.test(country) ? country : null,
    channel: asText(network?.name) ?? asText(web?.name),
    running: RUNNING[asText(show.status) ?? ''] ?? null,
  }
}

/** Ответ поиска. Нечитаемые строки пропускаются; не читается ни одна — null, это мусор. */
export function parseSearch(value: unknown): Show[] | null {
  if (!Array.isArray(value)) return null
  const shows = value.flatMap((row: unknown) => parseShow(asObject(row)?.show) ?? [])
  return shows.length === 0 && value.length > 0 ? null : shows.slice(0, SHOWS_LIMIT)
}

/**
 * Серия. Время выхода с поясом важнее дня эфира: день в нём — по часам
 * страны показа, а ночной эфир у нас — другое число.
 */
export function parseEpisode(value: unknown): Episode | null {
  const episode = asObject(value)
  if (episode === null) return null
  const stamp = asText(episode.airstamp)
  const day = asText(episode.airdate)
  const known = stamp !== null && !isDateStr(stamp) && !Number.isNaN(Date.parse(stamp))
  const at = known ? stamp : day !== null && isDateStr(day) ? day : null
  return at === null ? null : { at, season: asNumber(episode.season), number: asNumber(episode.number) }
}

/**
 * Ответ о сериале. Серии в ответе нет — её нет и у базы; есть, но не
 * читается — мусор весь ответ: прежняя дата лучше стёртой.
 */
export function parseDates(value: unknown): ShowDates | null {
  const show = asObject(value)
  const name = asText(show?.name)
  if (show === null || name === null || asNumber(show.id) === null) return null

  const embedded = asObject(show._embedded)
  const next = embedded?.nextepisode ?? null
  const prev = embedded?.previousepisode ?? null
  const dates: ShowDates = { name, next: parseEpisode(next), prev: parseEpisode(prev) }
  const broken = (next !== null && dates.next === null) || (prev !== null && dates.prev === null)
  return broken ? null : dates
}

// ─── Адреса ────────────────────────────────────────────────────────────────

export function searchUrl(query: string): string {
  return `${API}/search/shows?q=${encodeURIComponent(query)}`
}

export function datesUrl(id: string): string {
  return `${API}/shows/${encodeURIComponent(id)}?embed[]=nextepisode&embed[]=previousepisode`
}

/** Страница сериала: лицензия базы требует назвать источник. */
export function showPage(id: string): string {
  return `https://www.${TVMAZE_HOST}/shows/${encodeURIComponent(id)}`
}

// ─── Запросы ───────────────────────────────────────────────────────────────

export type Tvmaze = {
  search: (query: string) => Promise<Answer<Show[]>>
  dates: (id: string) => Promise<Answer<ShowDates>>
  /** Приложение открыли заново: после 429 спрашивать снова можно. */
  reopen: () => void
}

type Net = {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const browser: Net = {
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
}

export function createTvmaze(net: Net = browser): Tvmaze {
  /** Когда ушли последние запросы — не больше `BURST`. */
  let sent: number[] = []
  let limited = false

  /** Своя очередь под потолком; место занимается сразу, до ответа. */
  async function turn(): Promise<void> {
    for (;;) {
      const now = net.now()
      // Часы перевели назад — прошлые отметки «из будущего» не держат.
      sent = sent.filter((at) => at <= now && now - at < BURST_MS)
      const first = sent[0]
      if (sent.length < BURST || first === undefined) {
        sent.push(now)
        return
      }
      await net.sleep(first + BURST_MS - now)
    }
  }

  async function ask<T>(url: string, parse: (value: unknown) => T | null): Promise<Answer<T>> {
    if (!limited) await turn()
    // Пока ждали очереди, отказать могли и соседнему запросу.
    if (limited) return { kind: 'limit' }

    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS)
    try {
      const response = await net.fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: stop.signal,
      })
      if (response.status === 429) {
        limited = true
        return { kind: 'limit' }
      }
      if (!response.ok) return { kind: response.status >= 500 ? 'down' : 'bad' }
      const value = read(await response.text(), parse)
      return value === null ? { kind: 'bad' } : { kind: 'ok', value }
    } catch {
      return { kind: 'down' }
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    search: (query) => ask(searchUrl(query), parseSearch),
    dates: (id) => ask(datesUrl(id), parseDates),
    reopen: () => {
      limited = false
    },
  }
}

function read<T>(text: string, parse: (value: unknown) => T | null): T | null {
  try {
    return parse(JSON.parse(text))
  } catch {
    return null
  }
}
