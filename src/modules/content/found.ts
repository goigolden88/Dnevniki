/**
 * Найденные даты (Р-111): связь записи с сериалом базы, что о нём известно
 * и когда спрашивать снова.
 *
 * Запись хранит только связь — `ext`. Сами даты лежат в настройках устройства:
 * пиши их обновление в запись, каждое сдвигало бы `updatedAt` — сбрасывало бы
 * «Ещё смотришь?» и перебивало правку с другого устройства.
 *
 * Расчёт — чистые функции, время подаётся снаружи. Внизу — обновление: оно
 * получает хранилище и базу дат аргументами, собирает их `useFound.ts`.
 */

import { toDateStr, isDateStr, type DateStr } from '../../shared/core/dates.ts'
import type { KeyValue } from '../../shared/core/db.ts'
import type { ContentEntry } from '../../app/model.ts'
import { scoreOf } from './content.ts'
import { LIKED_FROM } from './reasons.ts'
import type { Dates, FoundEpisode } from './release.ts'
import { TVMAZE, type Answer, type Episode, type ShowDates, type Tvmaze } from './tvmaze.ts'

/** Ключ в настройках устройства. Лежит на устройствах — не меняется. */
export const FOUND_KEY = 'contentDates'

const HOUR_MS = 3_600_000

/** Как часто спрашивать о том, что смотрят или собираются. */
export const ASK_EVERY_MS = 24 * HOUR_MS

/** Как часто — о новом сезоне просмотренного. */
export const ASK_LIKED_EVERY_DAYS = 7
const ASK_LIKED_EVERY_MS = ASK_LIKED_EVERY_DAYS * ASK_EVERY_MS

/** Сколько неудач подряд — и проход бросает: базы или сети нет. */
const GIVE_UP_AFTER = 2

/** Что известно о сериале. */
export type Known = ShowDates & {
  /** Когда база ответила в последний раз. */
  asked: string
  /**
   * Последняя замеченная первая серия сезона. Отдельно: сезон, вышедший
   * целиком, сразу отдаёт «прошлой» последнюю серию, и начало потерялось бы.
   */
  first: Episode | null
}

/** Номер сериала → что о нём известно. */
export type Found = Readonly<Record<string, Known>>

export const NOTHING_FOUND: Found = {}

// ─── Связь ─────────────────────────────────────────────────────────────────

/** Номер привязанного сериала. Null — не привязано или связь чужая. */
export function linkOf(entry: Pick<ContentEntry, 'ext'>): string | null {
  const ext: unknown = entry.ext
  if (typeof ext !== 'object' || ext === null) return null
  const { source, id } = ext as Record<string, unknown>
  return source === TVMAZE && typeof id === 'string' && /^\d+$/.test(id) ? id : null
}

/** Запись со связью; null — без неё. Остальные поля — как были. */
export function withLink(entry: ContentEntry, id: string | null): ContentEntry {
  const next: ContentEntry = { ...entry }
  if (id === null) delete next.ext
  else next.ext = { ...entry.ext, source: TVMAZE, id }
  return next
}

/** Для чего ищут дату: аниме и сериал, кроме брошенного. */
export function canFind(entry: ContentEntry): boolean {
  return !entry.deleted && (entry.type === 'anime' || entry.type === 'series') && entry.status !== 'dropped'
}

/** Говорить ли о новом сезоне: просмотрено и высоко оценено. */
export function isLiked(entry: ContentEntry): boolean {
  return entry.status === 'done' && (scoreOf(entry) ?? 0) >= LIKED_FROM
}

// ─── Когда спрашивать ──────────────────────────────────────────────────────

/** Как часто спрашивать об этой записи. Null — никогда. */
function askEvery(entry: ContentEntry): number | null {
  if (!canFind(entry)) return null
  if (entry.status !== 'done') return ASK_EVERY_MS
  return isLiked(entry) ? ASK_LIKED_EVERY_MS : null
}

/**
 * О каких сериалах пора спросить — кого не спрашивали дольше, тот раньше.
 * Один сериал у нескольких записей — один запрос, по самой нетерпеливой.
 */
export function dueShows(entries: readonly ContentEntry[], found: Found, now: number): string[] {
  const askedAt = (id: string) => Date.parse(found[id]?.asked ?? '')
  const due = new Set<string>()
  for (const entry of entries) {
    const id = linkOf(entry)
    const every = askEvery(entry)
    if (id === null || every === null) continue
    const passed = now - askedAt(id)
    // Не спрашивали — NaN; часы ушли назад — меньше нуля: в обоих случаях пора.
    if (!(passed >= 0 && passed < every)) due.add(id)
  }
  const order = (id: string) => askedAt(id) || 0
  return [...due].sort((a, b) => order(a) - order(b))
}

/** Что известно после ответа. База ответила мусором — прежнее, но спрошено сегодня. */
export function learned(old: Known | undefined, got: ShowDates | null, now: Date): Known {
  const asked = now.toISOString()
  if (got === null) return { ...(old ?? { name: '', next: null, prev: null, first: null }), asked }

  // Обещанное начало сезона, которого в ответе больше нет, снято; вышедшее — помнится.
  const kept = old?.first && dayOf(old.first) <= toDateStr(now) ? old.first : null
  const first = [got.next, got.prev].find((each) => each?.number === 1) ?? kept
  return { ...got, asked, first }
}

// ─── Что показать ──────────────────────────────────────────────────────────

/** День серии по часам устройства. */
function dayOf(episode: Episode): DateStr {
  return isDateStr(episode.at) ? episode.at : toDateStr(new Date(episode.at))
}

/**
 * Найденные серии по записям — то, что расчёт `release.ts` подставляет вместо
 * введённой даты. У просмотренного — только начала сезонов: досмотрел посреди
 * сезона, и об обычных сериях говорить незачем.
 */
export function datesFor(entries: readonly ContentEntry[], found: Found): Dates {
  const dates = new Map<string, readonly FoundEpisode[]>()
  for (const entry of entries) {
    const known = found[linkOf(entry) ?? '']
    if (known === undefined || askEvery(entry) === null) continue
    const episodes = entry.status === 'done' ? [known.first] : [known.prev, known.next]
    const list = episodes.flatMap((each) =>
      each === null ? [] : [{ day: dayOf(each), season: each.season, number: each.number, ...beganOf(each, known) }],
    )
    if (list.length > 0) dates.set(entry.id, list)
  }
  return dates
}

/**
 * Когда начался сезон этой серии (Р-120) — у второй и дальше. База отдаёт
 * только прошлую и ближайшую серию: вышла вторая — начало помнит `first`.
 */
function beganOf(episode: Episode, known: Known): { began?: DateStr } {
  if (episode.number === null || episode.number <= 1) return {}
  const start = [known.first, known.prev].find((each) => each?.number === 1 && each.season === episode.season)
  return start ? { began: dayOf(start) } : {}
}

// ─── Настройки устройства ──────────────────────────────────────────────────

/** Прочитанное из настроек. Кривая строка — как будто её нет: спросится заново. */
export function readFound(value: unknown): Found {
  if (typeof value !== 'object' || value === null) return NOTHING_FOUND
  const found: Record<string, Known> = {}
  for (const [id, row] of Object.entries(value as Record<string, unknown>)) {
    const known = readKnown(row)
    if (known !== null) found[id] = known
  }
  return found
}

function readKnown(value: unknown): Known | null {
  if (typeof value !== 'object' || value === null) return null
  const { asked, name, next, prev, first } = value as Record<string, unknown>
  if (typeof asked !== 'string' || typeof name !== 'string') return null
  return { asked, name, next: readEpisode(next), prev: readEpisode(prev), first: readEpisode(first) }
}

function readEpisode(value: unknown): Episode | null {
  if (typeof value !== 'object' || value === null) return null
  const { at, season, number } = value as Record<string, unknown>
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null
  return {
    at,
    season: typeof season === 'number' ? season : null,
    number: typeof number === 'number' ? number : null,
  }
}

// ─── Обновление ────────────────────────────────────────────────────────────

export type FoundDates = {
  current: () => Found
  /** Прочитано ли известное с устройства. До того пустота — не «дат нет», а «ещё не знаем». */
  isRead: () => boolean
  subscribe: (listener: () => void) => () => void
  /** Приложение открыли: прочитать известное и спросить о том, о чём пора. */
  open: () => Promise<void>
  /** Спросить о том, о чём пора, — после привязки. */
  refresh: () => Promise<void>
}

/**
 * Найденные даты устройства. Молчит о любом сбое: остаётся прошлое, а
 * спросит в следующий раз. В демо к базе не обращается.
 */
export function createFound({
  settings,
  entries,
  tvmaze,
  demo,
  now = () => new Date(),
}: {
  settings: Pick<KeyValue, 'get' | 'set'>
  entries: () => Promise<ContentEntry[]>
  tvmaze: Pick<Tvmaze, 'dates' | 'reopen'>
  demo: boolean
  now?: () => Date
}): FoundDates {
  let found = NOTHING_FOUND
  let read = false
  const listeners = new Set<() => void>()
  let queue: Promise<void> = Promise.resolve()

  function show(next: Found): void {
    found = next
    for (const listener of listeners) listener()
  }

  async function save(id: string, answer: Answer<ShowDates>, linked: readonly ContentEntry[]): Promise<void> {
    if (answer.kind !== 'ok' && answer.kind !== 'bad') return
    const known = learned(found[id], answer.kind === 'ok' ? answer.value : null, now())
    // Отвязанное из настроек уходит: спрашивать о нём больше некому.
    const ids = new Set(linked.filter((entry) => !entry.deleted).map(linkOf))
    const rest = Object.entries(found).filter(([each]) => ids.has(each))
    show({ ...Object.fromEntries(rest), [id]: known })
    await settings.set(FOUND_KEY, found)
  }

  async function pass(): Promise<void> {
    try {
      found = readFound(await settings.get<unknown>(FOUND_KEY))
    } finally {
      // Не читается — тоже «прочитано»: ждать дальше нечего, дат нет.
      read = true
      show(found)
    }
    if (demo) return

    const tried = new Set<string>()
    let failures = 0
    while (failures < GIVE_UP_AFTER) {
      // Записи — заново перед каждым запросом: отвязали посреди прохода —
      // запроса уже нет.
      const all = await entries()
      const id = dueShows(all, found, now().getTime()).find((each) => !tried.has(each))
      if (id === undefined) return
      tried.add(id)
      const answer = await tvmaze.dates(id)
      if (answer.kind === 'limit') return
      failures = answer.kind === 'down' ? failures + 1 : 0
      await save(id, answer, all)
    }
  }

  /** Проходы — друг за другом: по одному запросу за раз. */
  function refresh(): Promise<void> {
    queue = queue.then(pass).catch(() => {})
    return queue
  }

  return {
    current: () => found,
    isRead: () => read,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    open: () => {
      tvmaze.reopen()
      return refresh()
    },
    refresh,
  }
}
