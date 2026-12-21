/**
 * Здоровье в ленте и в выгрузке markdown (Р-48).
 *
 * Три вида событий — эпизоды, измерения, тренировки, — и у каждого своя
 * пара функций: в реестре это три строки, лента их различает.
 *
 * Теги приходят вместе с надгробиями: у старого эпизода симптом, чей тег
 * потом удалили, должен остаться с именем.
 */

import { escapeMarkdown as md, type FeedItem } from '../../shared/core/feed.ts'
import { formatDateLoose, inPeriod, isDateStr, type DateStr, type Period } from '../../shared/core/dates.ts'
import type { Episode, Measure, Session, Tag } from '../../app/model.ts'
import { episodeState, episodeStates } from './health.ts'
import { episodeText, measureText, metricLabel, sessionText, sourceText, symptomNames } from './labels.ts'

// ─── Эпизоды ───────────────────────────────────────────────────────────────

/**
 * Эпизод — одна строка по дате начала. Длительность в подписи, у открытого
 * «идёт N-й день»: вторая строка на выздоровление удвоила бы болезни
 * в ленте, не сообщив ничего нового.
 */
export function episodeFeed(
  episodes: readonly Episode[],
  tags: readonly Tag[],
  day: DateStr,
): FeedItem[] {
  return episodes
    .filter((episode) => !episode.deleted)
    .map((episode) => {
      const state = episodeState(episode, day)
      const symptoms = symptomNames(episode.symptoms, [...tags])
      const extra = [symptoms.join(' '), episode.note ?? ''].filter(Boolean).join(' ')
      return {
        kind: 'episode',
        id: episode.id,
        date: episode.start,
        title: episode.title,
        detail: `${episodeText(state)} · диагноз: ${sourceText(episode.source)}`,
        link: `/episode/${episode.id}`,
        ...(extra ? { extra } : {}),
      }
    })
}

/**
 * Задела ли болезнь промежуток: началась не позже его конца и кончилась
 * не раньше его начала. Идущая — по сегодняшний день, поэтому за последние
 * дни она в тексте всегда. Кривая дата начала или конца — нет: такая
 * болезнь только в выгрузке за всё время.
 */
function episodeTouches(episode: Episode, period: Period, day: DateStr): boolean {
  const end = episode.end ?? day
  return isDateStr(episode.start) && isDateStr(end) && episode.start <= period.to && end >= period.from
}

/**
 * Хронология болезней — то же, что сводка для врача, только текстом.
 * С периодом — только болезни, задевшие его; без — все.
 */
export function episodeMarkdown(
  episodes: readonly Episode[],
  tags: readonly Tag[],
  day: DateStr,
  period: Period | null = null,
): string {
  const lines = ['## Болезни', '']
  const states = episodeStates([...episodes], day).filter(
    (state) => period === null || episodeTouches(state.episode, period, day),
  )
  if (states.length === 0) return [...lines, 'Эпизодов нет.'].join('\n')

  for (const state of states) {
    const { episode } = state
    const symptoms = symptomNames(episode.symptoms, [...tags])
    const parts = [`${md(episode.title)} — ${episodeText(state)}`, `диагноз: ${sourceText(episode.source)}`]
    if (symptoms.length) parts.push(`симптомы: ${symptoms.map(md).join(', ')}`)
    if (episode.note) parts.push(md(episode.note))
    lines.push(`- ${parts.join('; ')}`)
  }
  return lines.join('\n')
}

// ─── Измерения ─────────────────────────────────────────────────────────────

export function measureFeed(measures: readonly Measure[]): FeedItem[] {
  return measures
    .filter((measure) => !measure.deleted)
    .map((measure) => ({
      kind: 'measure',
      id: measure.id,
      date: measure.date,
      title: `${metricLabel(measure.metric)} ${measureText(measure.metric, measure.value, measure.value2)}`,
      detail: measure.note ?? '',
      // Номер записи в адресе: вкладка откроет её на правку, как у контента (Р-97).
      link: `/health?open=${measure.id}`,
    }))
}

/**
 * По метрике отдельным списком: вес с давлением в одном ряду не читается.
 * С периодом — только измерения его дней.
 */
export function measureMarkdown(measures: readonly Measure[], period: Period | null = null): string {
  const lines = ['## Измерения', '']
  const live = measures.filter(
    (measure) => !measure.deleted && (period === null || inPeriod(measure.date, period)),
  )
  if (live.length === 0) return [...lines, 'Измерений нет.'].join('\n')

  const metrics = [...new Set(live.map((measure) => measure.metric))]
  for (const metric of metrics) {
    lines.push(`### ${md(metricLabel(metric))}`, '')
    const rows = live
      .filter((measure) => measure.metric === metric)
      .sort((a, b) => b.date.localeCompare(a.date))
    for (const measure of rows) {
      const note = measure.note ? ` · ${md(measure.note)}` : ''
      lines.push(`- ${formatDateLoose(measure.date)} — ${measureText(metric, measure.value, measure.value2)}${note}`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

// ─── Тренировки ────────────────────────────────────────────────────────────

export function sessionFeed(sessions: readonly Session[], tags: readonly Tag[]): FeedItem[] {
  const names = new Map(tags.map((tag) => [tag.id, tag.name]))
  return sessions
    .filter((session) => !session.deleted)
    .map((session) => ({
      kind: 'session',
      id: session.id,
      date: session.date,
      // Тег приедет позже эпизода или тренировки — строка нужна и без него.
      title: names.get(session.activity) ?? 'Вид не найден',
      detail: sessionText(session.durationMin ?? 0, session.distanceKm ?? 0),
      link: `/health?open=${session.id}`,
      ...(session.note ? { extra: session.note } : {}),
    }))
}

/** Тренировки новыми сверху; с периодом — только его дней. */
export function sessionMarkdown(
  sessions: readonly Session[],
  tags: readonly Tag[],
  period: Period | null = null,
): string {
  const lines = ['## Тренировки', '']
  const rows = sessionFeed(sessions, tags)
    .filter((row) => period === null || inPeriod(row.date, period))
    .sort((a, b) => b.date.localeCompare(a.date))
  if (rows.length === 0) return [...lines, 'Тренировок нет.'].join('\n')

  for (const row of rows) {
    const tail = [row.detail, row.extra ? md(row.extra) : ''].filter(Boolean).join(' · ')
    lines.push(`- ${formatDateLoose(row.date)} — ${md(row.title)}${tail ? ` · ${tail}` : ''}`)
  }
  return lines.join('\n')
}
