/**
 * Напоминания (Р-50, Р-54, Р-57, Р-58, Р-106): о сроке и о просроченном
 * в циклах, о незакрытой болезни и «Ещё смотришь?» — о зависшем
 * и о просмотренном без оценки.
 *
 * Механика — окно со звуком, тихое вне окна, со звуком не чаще раза в день,
 * журнал пробуждений, разрешение, фоновая проверка и звонок сервера
 * в выбранный час — ядра (`shared/notify.ts`, `shared/bell.ts`, Р-81). Своё
 * здесь — о чём напоминать, в какие дни и куда ведёт тап.
 *
 * Звонок выключен — три прежние темы, и о просроченном и болезни зовут
 * каждый день: браузер будит, когда захочет. Включён — звонит точно, поэтому
 * есть «Пора» в день срока, а остальное повторяется всё реже (Р-106).
 *
 * У каждой темы свои дни громкого и тихого (Р-85): громкое одной
 * не глушит другую. Тот же объект зовут работник (`remind`, `ring`)
 * и «Настройки» (остальное): считают они одинаково, и разойтись это не должно.
 *
 * Живёт на уровне приложения, рядом с `app.tsx`, а не в модуле: оно знает
 * модули циклов, здоровья и контента.
 */

import { db, sync } from './app/core.ts'
import { zvonok } from './push.ts'
import { atTime, BELL_KEYS, type Moment } from './shared/bell.ts'
import { addDays, daysBetween, toDateStr, type DateStr } from './shared/core/dates.ts'
import { createReminders, DAY_KEYS, type ReminderStatus } from './shared/notify.ts'
import type { ContentEntry } from './app/model.ts'
import { freshUnrated, staleWatching, type Stale } from './modules/content/content.ts'
import { datesFor, FOUND_KEY, readFound } from './modules/content/found.ts'
import { contentNotice } from './modules/content/labels.ts'
import { cycleStates, type CycleState } from './modules/cycles/cycles.ts'
import { dueNotice, overdueNotice } from './modules/cycles/labels.ts'
import { openEpisodes, type EpisodeState } from './modules/health/health.ts'
import { illnessNotice } from './modules/health/labels.ts'

export { DEFAULT_WINDOW } from './shared/notify.ts'

/**
 * Имена тем (Я-51 «FamilyCore»). Уходят на сервер вместе с днями, когда есть
 * повод, поэтому условные: названная по делу тема сообщала бы о болезни.
 * После выпуска не меняются и не переиспользуются.
 */
export const TOPIC = {
  /** «Пора» — сегодня срок позиции циклов. */
  due: 't1',
  /** «Просрочено» — срок позиции прошёл. */
  overdue: 't2',
  /** «Всё ещё болеешь?» — незакрытая болезнь. */
  illness: 't3',
  /** «Ещё смотришь?» — зависшее в «смотрю» и новое без оценки. */
  content: 't4',
} as const

/**
 * Дни напоминания о незакрытой болезни (Р-85): свои, а не общие
 * с просроченным — иначе громкое о просроченном закрыло бы день и болезни.
 * Имена лежат в настройках устройств и не меняются никогда.
 */
export const ILLNESS_KEYS = { loud: 'reminderIllnessDay', quiet: 'reminderIllnessQuietDay' } as const

/**
 * Дни «Ещё смотришь?» (Р-58, Р-85). Громкий — прежний `reminderContentDay`:
 * в нём лежит день прошлого вопроса, и отсчёт недели не сбрасывается
 * обновлением.
 */
export const CONTENT_KEYS = { loud: 'reminderContentDay', quiet: 'reminderContentQuietDay' } as const

/**
 * День, когда напоминание впервые посчиталось на устройстве. Без оценки
 * напоминает только правленное с этого дня: старое — в блоке на экране.
 */
export const UNRATED_SINCE_KEY = 'reminderUnratedSince'

/**
 * Имя фоновой проверки до перевода на ядро (Р-54). Ядро проверяет под своим
 * `remind` (Р-85); прежняя регистрация снимается при включении напоминаний,
 * чтобы браузер не будил работника впустую.
 */
export const LEGACY_REMINDER_TAG = 'overdue'

// ─── По каким дням звонить (Р-106) ─────────────────────────────────────────

/** Час звонка, пока человек не выбрал свой. */
export const BELL_TIME = '20:00'

/** На какой день после срока звонить о просроченном. */
export const OVERDUE_CALLS = [7, 30] as const

/** На какой день болезни спрашивать, не пора ли её закрыть. Первый день — 1. */
export const ILLNESS_CALLS = [5, 10, 20] as const

/** Дальше — раз в столько дней. */
export const CALLS_EVERY_DAYS = 30

/** Звонить ли на `count`-й день: названные дни, а после последнего — раз в `CALLS_EVERY_DAYS`. */
export function callsOn(count: number, calls: readonly number[]): boolean {
  if (calls.includes(count)) return true
  const past = count - (calls.at(-1) ?? 0)
  return past > 0 && past % CALLS_EVERY_DAYS === 0
}

/**
 * «Просрочено» на день. По звонку — когда хоть одной позиции настал её день,
 * и тогда обо всём просроченном сразу.
 */
export function overdueTopic(states: readonly CycleState[], ringing: boolean): ReturnType<typeof overdueNotice> {
  if (ringing && !states.some(({ overdueDays }) => callsOn(overdueDays, OVERDUE_CALLS))) return null
  return overdueNotice(states)
}

/** Незакрытая болезнь на день: по звонку — на её названные дни, и тоже обо всех открытых. */
export function illnessTopic(open: readonly EpisodeState[], ringing: boolean): ReturnType<typeof illnessNotice> {
  if (ringing && !open.some(({ durationDays }) => callsOn(durationDays ?? 0, ILLNESS_CALLS))) return null
  return illnessNotice(open)
}

// ─── «Пора» (Р-106) ────────────────────────────────────────────────────────

/** Моменты «Пора» — в день срока каждой позиции, в час человека. Нет срока — нет и звонка. */
export function dueMoments(states: readonly CycleState[], time: string): Moment[] {
  return states.flatMap(({ next }) => (next === null ? [] : [{ topic: TOPIC.due, at: atTime(next, time) }]))
}

/**
 * О каких позициях сказать, когда звонок пришёл. Он может дойти с опозданием
 * до суток, поэтому вчерашний срок тоже в счёт — но не рядом с сегодняшним,
 * если вчера о нём уже звонили: дважды об одном не зовут.
 */
export function dueNow(states: readonly CycleState[], day: DateStr, rangYesterday: boolean): CycleState[] {
  const yesterday = addDays(day, -1)
  const skip = rangYesterday && states.some(({ next }) => next === day)
  return states.filter(({ next }) => next === day || (next === yesterday && !skip))
}

/** Звонила ли «Пора» в этот день. Имя звонка — тема и день, так его пишет ядро (`BELL_KEYS.rung`). */
async function rangOn(day: DateStr): Promise<boolean> {
  const rung = await db.settings.get<Record<string, number>>(BELL_KEYS.rung)
  return `${TOPIC.due}:${day}` in (rung ?? {})
}

async function readStates(day: DateStr): Promise<CycleState[]> {
  const [items, events] = await Promise.all([db.getAll('items'), db.getAll('cycleEvents')])
  return cycleStates(items, events, day)
}

// ─── «Ещё смотришь?» (Р-58) ────────────────────────────────────────────────

/** Как часто спрашивать о зависшем в «смотрю». */
export const CONTENT_EVERY_DAYS = 7

/**
 * Пора ли спросить о зависшем в «смотрю». Вопрос масштаба месяцев
 * ежедневного уведомления не стоит — раз в неделю. В тот же день можно:
 * ночное тихое повторяется днём со звуком — это решает механика ядра.
 */
export function contentDue(lastDay: string | null, day: string): boolean {
  return lastDay === null || lastDay === day || daysBetween(lastDay, day) >= CONTENT_EVERY_DAYS
}

/** День последнего вопроса — поздний из громкого и тихого. */
function lastAsked(loud: string | undefined, quiet: string | undefined): string | null {
  const days = [loud, quiet].filter((day): day is string => typeof day === 'string')
  return days.length === 0 ? null : days.reduce((a, b) => (a > b ? a : b))
}

/**
 * Тема «Ещё смотришь?» на сегодня: зависшее и свежее без оценки — одна
 * тема и одна неделя. Null — не о чем или неделя не прошла.
 */
export function contentTopic(
  stale: readonly Stale[],
  fresh: readonly ContentEntry[],
  last: { loud?: string | undefined; quiet?: string | undefined },
  day: string,
): ReturnType<typeof contentNotice> {
  const notice = contentNotice(stale, fresh)
  return notice !== null && contentDue(lastAsked(last.loud, last.quiet), day) ? notice : null
}

// ─── Напоминания приложения ────────────────────────────────────────────────

export const reminders = createReminders(
  db.settings,
  {
    // При звонке зовётся и на дни вперёд: план ставится на две недели.
    async topics(day, ringing) {
      const [states, episodes, entries, contentLoud, contentQuiet, unratedSince] = await Promise.all([
        readStates(day),
        db.getAll('episodes'),
        db.getAll('content'),
        db.settings.get<string>(CONTENT_KEYS.loud),
        db.settings.get<string>(CONTENT_KEYS.quiet),
        db.settings.get<string>(UNRATED_SINCE_KEY),
      ])
      // Найденные даты — те же, что на экране; работник их только читает (Р-111).
      const dates = datesFor(entries, readFound(await db.settings.get<unknown>(FOUND_KEY)))

      let since = unratedSince
      if (typeof since !== 'string') {
        // Дни вперёд ядро считает после сегодняшнего: отметка ставится сегодняшняя.
        since = day
        await db.settings.set(UNRATED_SINCE_KEY, since)
      }

      const illness = illnessTopic(openEpisodes(episodes, day), ringing)
      const fresh = freshUnrated(entries, since)
      const stale = staleWatching(entries, day, dates)
      const content = contentTopic(stale, fresh, { loud: contentLoud, quiet: contentQuiet }, day)

      return [
        {
          notice: overdueTopic(states, ringing),
          tag: TOPIC.overdue,
          target: '/',
          loudKey: DAY_KEYS.loud,
          quietKey: DAY_KEYS.quiet,
          // В день, когда звонит «Пора», молчит.
          sameAs: TOPIC.due,
        },
        {
          // О болезни — на экран эпизода, при нескольких — на «Здоровье» (Р-54).
          notice: illness,
          tag: TOPIC.illness,
          target: illness?.target ?? '/health',
          loudKey: ILLNESS_KEYS.loud,
          quietKey: ILLNESS_KEYS.quiet,
        },
        {
          notice: content,
          tag: TOPIC.content,
          target: content?.target ?? '/content',
          loudKey: CONTENT_KEYS.loud,
          quietKey: CONTENT_KEYS.quiet,
        },
      ]
    },
    idle: {
      title: 'Напоминать не о чем',
      body: 'Просроченного нет, незакрытых болезней нет, в «смотрю» ничего не зависло, новое просмотренное оценено.',
      tag: TOPIC.overdue,
      target: '/',
    },
  },
  {
    zvonok,
    db,
    time: BELL_TIME,
    topics: [
      { topic: TOPIC.due, label: 'Пора' },
      { topic: TOPIC.overdue, label: 'Просроченное' },
      { topic: TOPIC.illness, label: 'Незакрытая болезнь' },
      { topic: TOPIC.content, label: 'Ещё смотришь?' },
    ],
    // Повод исчез, пока звонок шёл: записано на другом устройстве.
    idle: { title: 'Уже отмечено', body: 'Напоминать больше не о чем.', target: '/' },
    important: {
      list: async (now, time) => dueMoments(await readStates(toDateStr(now)), time),
      notice: async (_topic, now) => {
        const day = toDateStr(now)
        return dueNotice(dueNow(await readStates(day), day, await rangOn(addDays(day, -1))))
      },
    },
    refresh: async () => sync?.syncNow(),
  },
)

// ─── Для экрана настроек ───────────────────────────────────────────────────

/**
 * Включить напоминания — и снять регистрацию прежнего имени (Р-85): её
 * работник ядра не слушает, а браузер будил бы его впустую.
 */
export async function enableReminders(): Promise<ReminderStatus> {
  const status = await reminders.enableReminders()
  if (status === 'on') await forgetLegacyCheck()
  return status
}

async function forgetLegacyCheck(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    await registration?.periodicSync?.unregister(LEGACY_REMINDER_TAG)
  } catch {
    // Не снялась — проверка под прежним именем разбудит работника вхолостую.
  }
}
