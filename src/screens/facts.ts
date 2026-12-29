/**
 * Что «Сейчас» может сказать сегодня — факты для «Заголовка» ядра (Р-122,
 * Я-61 «FamilyCore»). Что из них крупно, что строками и когда сменить, решает
 * ядро (`shared/core/headline.ts`); здесь — только что верно в этот день.
 *
 * Чистые функции. Ничего не считается заново: сроки, болезни и выход — те же
 * расчёты, что у карточек ниже. Живёт в `screens/`, а не в модуле: знает все три.
 *
 * Название человека не склоняется: оно после двоеточия или в кавычках.
 */

import {
  addDays,
  addMonths,
  days,
  daysBetween,
  monthName,
  monthOf,
  monthPeriod,
  plural,
  toDateStr,
  type DateStr,
} from '../shared/core/dates.ts'
import { chooseHeadline, type Fact } from '../shared/core/headline.ts'
import type { ContentEntry, CycleItem, Episode, Session } from '../app/model.ts'
import { addedOn, finishedInPeriod, isPlannedFilm, staleWatching, watching } from '../modules/content/content.ts'
import { reasonText, sinceMonthText, statusLabel } from '../modules/content/labels.ts'
import { suggestForToday } from '../modules/content/reasons.ts'
import { releaseState, upcoming, type Dates } from '../modules/content/release.ts'
import { triageQueue } from '../modules/content/triage.ts'
import type { CycleState } from '../modules/cycles/cycles.ts'
import { healthStats, openEpisodes, trainingTotals } from '../modules/health/health.ts'

/**
 * Кнопки фактов: по ним экран решает, что записать. `touch` — «Смотрю» и
 * «Жду»: правка без изменений.
 */
export type FactButton = 'recover' | 'mark' | 'start' | 'finish' | 'drop' | 'touch' | 'remove'

/** Вопросы (Р-123) — ниже болезни, выше циклов: иначе за просроченным их никто не увидел бы. */
const QUESTION_WEIGHT = 1.5

/** О скольких зависших говорить разом. */
const STALE_FACTS = 2

/** Факт и запись, о которой он: по ней пишет кнопка, и её же возвращает «Отменить». */
export type TodayFact = Fact & { entry?: ContentEntry; item?: CycleItem; episode?: Episode }

export type TodayData = {
  episodes: Episode[]
  sessions: Session[]
  /** Состояния позиций на тот же день: без архивных и удалённых. */
  cycles: readonly CycleState[]
  entries: readonly ContentEntry[]
  /** Найденные даты выхода (Р-111). */
  dates?: Dates
}

const answer = (id: FactButton, label: string) => ({ id, label })
/** Отменять нечем: отсчёт сдвинут, прежнего времени правки не вернуть. */
const touch = (label: string) => ({ ...answer('touch', label), final: true })
const button = (id: FactButton, label: string) => [answer(id, label)]
/** Кнопка записи «к просмотру» — та же, что у неё в блоках: у фильма «Посмотрел» (Р-131, Р-132). */
const begin = (entry: ContentEntry) =>
  isPlannedFilm(entry) ? answer('finish', 'Посмотрел') : answer('start', 'Начал')
const entryLink = (entry: ContentEntry) => `/content?open=${entry.id}`
const triageId = (entry: ContentEntry) => `triage:${entry.id}`

/** Всё, что верно сегодня. Запись здесь бывает и в вопросе, и в предложении — без повторов в `headlineFacts`. */
export function todayFacts(data: TodayData, day: DateStr): TodayFact[] {
  return [
    ...illnesses(data, day),
    ...stillWatching(data, day),
    ...stillWaiting(data, day),
    ...overdue(data, day),
    ...premieres(data, day),
    ...newEpisodes(data, day),
    ...suggestion(data, day),
    ...spares(data, day),
  ]
}

/**
 * id факта, чей вопрос сегодня, — выбирает его ядро (Р-123). Заданный остаётся
 * вопросом дня и после ответа. `saved` — память показа, `headline` в `settings`.
 */
export function questionOfDay(
  facts: readonly TodayFact[],
  day: DateStr,
  saved: unknown,
  lastEntry: DateStr | null = null,
): string | null {
  const { ask, state } = chooseHeadline(facts, day, saved, { lastEntry })
  return ask ?? (state.asked?.day === day ? state.asked.id : null)
}

/**
 * Факты для «Заголовка», где одна запись названа один раз (Р-129): о которой
 * вопрос дня, ту не предлагают — берётся следующая подходящая. А строка о
 * первой из разбора, о которой сегодня не спрашивают, уступает предложению.
 */
export function headlineFacts(data: TodayData, day: DateStr, question: string | null): TodayFact[] {
  const entries = data.entries.filter((entry) => triageId(entry) !== question)
  const [offer] = suggestion({ ...data, entries }, day)
  const twin = offer?.entry && triageId(offer.entry)
  return todayFacts(data, day).flatMap((fact) => {
    if (fact.kind === 'insight') return offer ?? []
    return fact.id === twin ? [] : fact
  })
}

/** Болезнь не закрыта — со второго дня: в первый о ней и так помнят. */
function illnesses({ episodes }: TodayData, day: DateStr): TodayFact[] {
  return openEpisodes(episodes, day).flatMap(({ episode, durationDays }) => {
    if (durationDays === null || durationDays < 2) return []
    return {
      id: `episode:${episode.id}`,
      kind: 'due',
      weight: 2,
      since: addDays(episode.start, 1),
      title: `${episode.title}: ${durationDays}-й день`,
      num: `${durationDays}-й`,
      unit: 'день',
      text: episode.title,
      link: `/episode/${episode.id}`,
      actions: button('recover', 'Выздоровел'),
      episode,
    }
  })
}

/**
 * «Ещё смотришь?» (Р-58) — отбор тот же, что у карточки. Чей вопрос сегодня,
 * выбирает ядро: он один на блок и на день (Р-123).
 */
function stillWatching({ entries, dates }: TodayData, day: DateStr): TodayFact[] {
  return staleWatching(entries, day, dates)
    .slice(0, STALE_FACTS)
    .map(({ entry, days: quiet }) => ({
      id: `stale:${entry.id}`,
      kind: 'due',
      weight: QUESTION_WEIGHT,
      title: `«${entry.title}» не трогали ${days(quiet)}`,
      num: String(quiet),
      unit: plural(quiet, ['день', 'дня', 'дней']),
      text: `без новостей: «${entry.title}»`,
      link: entryLink(entry),
      ask: 'Ещё смотришь?',
      actions: [answer('finish', 'Досмотрел'), answer('drop', 'Бросил'), touch('Смотрю')],
      entry,
    }))
}

/**
 * «Ещё ждёшь?» — первая, кого показал бы «Разобрать список» (Р-112), и только
 * она: спрятана «Не сейчас» — следующая на её место не встаёт (Р-123). Мелко:
 * очередь в сотню записей заняла бы крупную фразу на месяцы.
 */
function stillWaiting({ entries, dates }: TodayData, day: DateStr): TodayFact[] {
  const [entry] = triageQueue(entries, day, dates)
  if (entry === undefined) return []
  const added = addedOn(entry)
  const where = added === null ? `В списке «${statusLabel('planned')}»` : `В списке ${sinceMonthText(added, day)}`
  return [
    {
      id: triageId(entry),
      kind: 'due',
      weight: QUESTION_WEIGHT,
      small: true,
      title: `${where}: «${entry.title}»`,
      link: entryLink(entry),
      ask: 'Ещё ждёшь?',
      actions: [touch('Жду'), answer('remove', 'Убрать'), begin(entry)],
      entry,
    },
  ]
}

/** Срок прошёл или сегодня. Подходящее к сроку и отложенное — не факты. */
function overdue({ cycles }: TodayData, day: DateStr): TodayFact[] {
  return cycles.flatMap((state) => {
    const { item, status, next, daysSince, interval } = state
    if (status !== 'overdue' || next === null || daysSince === null) return []
    return {
      id: `cycle:${item.id}`,
      kind: 'due',
      weight: 1,
      since: next,
      title: next === day ? `Сегодня срок: ${item.name}` : `Пора: ${item.name}`,
      num: String(daysSince),
      unit: plural(daysSince, ['день', 'дня', 'дней']),
      text: `${item.name}, срок — ${interval}`,
      link: `/cycle/${item.id}`,
      actions: button('mark', 'Отметить'),
      item,
    }
  })
}

/**
 * Имя новости о выходе: «завтра» и «сегодня» — разные новости. День — перед
 * номером записи: из равных ядро берёт меньший id, и сегодняшнее идёт раньше.
 */
function releaseId(what: string, when: 'today' | 'tomorrow', entry: ContentEntry): string {
  return `${what}:${when}:${entry.id}`
}

/** Сегодня или завтра; иначе null. */
function near(date: DateStr, day: DateStr): 'today' | 'tomorrow' | null {
  const left = daysBetween(day, date)
  return left === 0 ? 'today' : left === 1 ? 'tomorrow' : null
}

/** Выходит сегодня или завтра — из того, что стоит в «Выходит» (Р-110, Р-120). */
function premieres({ entries, dates }: TodayData, day: DateStr): TodayFact[] {
  return upcoming(entries, day, dates).flatMap(({ entry, state }) => {
    const when = state.kind === 'ahead' ? near(state.date, day) : null
    if (when === null) return []
    // Новый сезон просмотренного — без кнопки, как и в блоке (Р-111).
    const canBegin = when === 'today' && entry.status === 'planned'
    return {
      id: releaseId('release', when, entry),
      kind: 'event',
      weight: 1,
      title: `${when === 'today' ? 'Сегодня' : 'Завтра'} выходит «${entry.title}»`,
      link: entryLink(entry),
      ...(canBegin ? { actions: [begin(entry)] } : {}),
      entry,
    }
  })
}

/** Новая серия того, что смотришь: каждую неделю одна и та же новость, поэтому мелко. */
function newEpisodes({ entries, dates }: TodayData, day: DateStr): TodayFact[] {
  return watching(entries).flatMap((entry) => {
    const state = releaseState(entry, day, dates)
    const when = state?.kind === 'ahead' && state.weekly ? near(state.date, day) : null
    if (when === null) return []
    return {
      id: releaseId('series', when, entry),
      kind: 'event',
      small: true,
      title: `${when === 'today' ? 'Сегодня' : 'Завтра'} новая серия: «${entry.title}»`,
      link: entryLink(entry),
      entry,
    }
  })
}

/** «Что посмотреть» (Р-108) — как и блок, пока в «смотрю» пусто. */
function suggestion({ entries, dates }: TodayData, day: DateStr): TodayFact[] {
  if (watching(entries).length > 0) return []
  const offer = suggestForToday(entries, day, dates)
  if (offer === null) return []
  const { entry } = offer
  const why = reasonText(offer.reason, day)
  return [
    {
      id: `suggest:${entry.id}`,
      kind: 'insight',
      title: `Можно ${isPlannedFilm(entry) ? 'посмотреть' : 'начать'} «${entry.title}»`,
      detail: why,
      text: `«${entry.title}»: ${why}`,
      link: entryLink(entry),
      actions: [begin(entry)],
      entry,
    },
  ]
}

/**
 * Запасные: когда сказать больше нечего. Месяц — календарный прошлый:
 * скользящие 30 дней теряли бы записи с датой до месяца, а их большинство.
 */
function spares({ episodes, sessions, entries }: TodayData, day: DateStr): TodayFact[] {
  const facts: TodayFact[] = []

  // Незакрытый эпизод с нечитаемым началом в статистику не входит, но болезнь идёт.
  const healthy = openEpisodes(episodes, day).length > 0 ? null : healthStats(episodes, {}, day).healthyDays
  if (healthy !== null && healthy > 0) {
    facts.push({ id: 'healthy', kind: 'spare', title: `Не болел ${days(healthy)}`, link: '/health' })
  }

  const month = addMonths(monthOf(day), -1)
  const period = monthPeriod(month)
  const name = monthName(Number(month.slice(5)))
  const { count } = trainingTotals(sessions, period)
  if (count > 0) {
    facts.push({
      id: `sessions:${month}`,
      kind: 'spare',
      title: `За ${name} — ${count} ${plural(count, ['тренировка', 'тренировки', 'тренировок'])}`,
      link: '/health',
    })
  }
  const finished = finishedInPeriod(entries, period)
  if (finished > 0) {
    facts.push({
      id: `finished:${month}`,
      kind: 'spare',
      title: `За ${name} досмотрено: ${finished}`,
      link: '/content',
    })
  }
  return facts
}

/** День последней правки записей: по нему ядро узнаёт перерыв. Null — записей нет. */
export function lastEntryDay(...lists: readonly (readonly { updatedAt: string }[])[]): DateStr | null {
  let last = ''
  for (const list of lists) for (const { updatedAt } of list) if (updatedAt > last) last = updatedAt
  const at = new Date(last)
  return Number.isNaN(at.getTime()) ? null : toDateStr(at)
}
