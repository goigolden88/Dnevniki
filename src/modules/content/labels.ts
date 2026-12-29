/**
 * Тексты и подписи модуля контента.
 *
 * Отделены от `content.ts` намеренно, как и в двух соседних модулях:
 * там расчёт, здесь подача. Расчёт не знает, что его читают глазами,
 * и русских строк не содержит.
 */

import {
  days,
  daysBetween,
  formatDateLong,
  formatDateOrMonth,
  formatMonth,
  MONTHS_SHORT,
  monthName,
  plural,
  type DateStr,
} from '../../shared/core/dates.ts'
import type { ContentEntry } from '../../app/model.ts'
import {
  addedOn,
  LONG_STALE_DAYS,
  monthRanges,
  SCORE_MAX,
  SCORE_MIN,
  scoreOf,
  staleAfter,
  startOf,
  SUGGEST_COUNT,
  WATCH_STALE_DAYS,
  type ContentStats,
  type EntryType,
  type Stale,
  type TypeCount,
} from './content.ts'
import { isLiked, type Known } from './found.ts'
import { LIKED_FROM, type Reason } from './reasons.ts'
import { isFound, weekdayOf, type FoundEpisode, type Release, type ReleaseState } from './release.ts'
import { TVMAZE_HOST, type Show } from './tvmaze.ts'

/**
 * Шесть типов из модели. Порядок — тот, в котором они предлагаются
 * в форме и стоят фильтрами: чаще встречающееся раньше.
 *
 * `forms` — склонение по числу для строки «27 аниме», «19 сериалов».
 * Аниме не склоняется вовсе, и три одинаковые формы у него не ошибка.
 */
export const TYPES: { key: EntryType; label: string; forms: [string, string, string] }[] = [
  { key: 'anime', label: 'Аниме', forms: ['аниме', 'аниме', 'аниме'] },
  { key: 'series', label: 'Сериал', forms: ['сериал', 'сериала', 'сериалов'] },
  { key: 'film', label: 'Фильм', forms: ['фильм', 'фильма', 'фильмов'] },
  { key: 'game', label: 'Игра', forms: ['игра', 'игры', 'игр'] },
  { key: 'book', label: 'Книга', forms: ['книга', 'книги', 'книг'] },
  { key: 'course', label: 'Курс', forms: ['курс', 'курса', 'курсов'] },
]

export function typeLabel(type: EntryType): string {
  return TYPES.find((each) => each.key === type)?.label ?? type
}

/** «27 аниме», «19 сериалов» — для разбивки по типам в итогах. */
export function typeCountText(value: TypeCount): string {
  const forms = TYPES.find((each) => each.key === value.type)?.forms
  if (!forms) return `${value.count} ${value.type}`
  return `${value.count} ${plural(value.count, forms)}`
}

/**
 * Четыре статуса из модели.
 *
 * «Бросил» обязателен по 01-Проект: без него курсы бессмысленно считать —
 * брошенный курс, записанный как незаконченный, вечно висел бы в «смотрю».
 */
const STATUS: Record<ContentEntry['status'], string> = {
  planned: 'к просмотру',
  active: 'смотрю',
  done: 'просмотрено',
  dropped: 'брошено',
}

export function statusLabel(status: ContentEntry['status']): string {
  return STATUS[status]
}

/** «аниме, смотрю» — что это и в каком состоянии. Для дубля и «Похожих». */
export function kindText(entry: ContentEntry): string {
  return `${typeLabel(entry.type).toLowerCase()}, ${statusLabel(entry.status)}`
}

/**
 * Предупреждение под названием: такая запись уже есть. Пусто — совпадений нет.
 *
 * Называет, какая запись и в каком она состоянии: по одному «уже есть»
 * не понять, дубль это или другой сезон. Запрета нет — это предупреждение.
 */
export function duplicateText(found: readonly ContentEntry[]): string {
  if (found.length === 0) return ''
  const list = found.map((entry) => `«${entry.title}» — ${kindText(entry)}`).join('; ')
  return found.length === 1 ? `Такая запись уже есть: ${list}.` : `Такие записи уже есть: ${list}.`
}

/**
 * Оценка на экран: «7», «7,5».
 *
 * Десятичная запятая, а не точка, — по-русски пишут так. Целая оценка
 * показывается без хвоста: «7,0» выглядит как точность, которой нет.
 */
export function formatScore(score: number): string {
  return Number.isInteger(score) ? String(score) : String(score).replace('.', ',')
}

/** Замечание под оценкой, которую не удалось прочитать. */
export const SCORE_NOTE = `Оценка — число от ${SCORE_MIN} до ${SCORE_MAX}, можно с десятыми: 8,5`

/**
 * Строка под названием записи: тип, когда это было, оценка.
 *
 * Дата показывается со своей точностью (Р-25) — месяц месяцем. Нечитаемая
 * называется прямо, а не прячется: она пришла из файла, поправленного
 * руками, и её надо увидеть, чтобы поправить.
 */
export function entryText(entry: ContentEntry): string {
  const parts: string[] = [typeLabel(entry.type).toLowerCase()]

  const start = startOf(entry)
  if (start !== null) parts.push(formatDateOrMonth(start))
  else if (entry.start) parts.push(`дата не разобрана: «${entry.start}»`)

  if (entry.status === 'dropped') parts.push(STATUS.dropped)

  const score = scoreOf(entry)
  if (score !== null) parts.push(formatScore(score))

  return parts.join(' · ')
}

/**
 * Что записано по «Досмотрел» или «Бросил» — строка под названием, пока
 * запись стоит с «Отменить» (Р-104).
 *
 * Берётся из самой записи, а не из того, какую кнопку нажали: дату успели
 * поправить или экран простоял через полночь — строка говорит, что в базе.
 * Дня нет — так и сказано: у зависшей «Досмотрел» его не ставит (Р-103).
 */
export function closedText(entry: ContentEntry, today: string): string {
  const what = entry.status === 'dropped' ? 'Брошено' : 'Досмотрено'
  if (entry.end === null) return `${what}, день не записан`
  if (entry.end === today) return `${what} сегодня`
  return `${what}: ${formatDateOrMonth(entry.end)}`
}

/**
 * Сколько за период начато и чем это кончилось.
 *
 * «Закончено» здесь — это `done` и `dropped` вместе, посчитанные по
 * статусу (Р-42). Брошенное называется отдельно: разница между «начал
 * сорок и бросил двадцать» и «начал сорок и досмотрел сорок» — это
 * ровно то, ради чего строка существует.
 *
 * Пусто, когда за период не начато ничего: «начато 0» не сообщает ничего.
 */
export function startedText(stats: ContentStats): string {
  if (stats.started === 0) return ''

  const parts = [`Начато ${stats.started}`, `закончено ${stats.finished}`]
  if (stats.dropped > 0) parts.push(`из них брошено ${stats.dropped}`)
  if (stats.active > 0) parts.push(`смотрю ${stats.active}`)
  return parts.join(' · ')
}

/**
 * Средняя оценка вместе с числом записей, из которых она посчитана.
 *
 * Оба числа обязательны (Р-38). Среднее по трём записям и среднее по
 * семидесяти — разной силы утверждения, а голое «в среднем 6,6» их не
 * различает. «из 72» отвечает на второй вопрос: у пяти записей оценки
 * нет вовсе, и в среднее они не вошли.
 *
 * Пусто, когда оценок нет: «в среднем — по 0 записям» ничего не сообщает.
 */
export function averageText(stats: ContentStats): string {
  if (stats.averageScore === null || stats.scored === 0) return ''

  const by = plural(stats.scored, ['записи', 'записям', 'записям'])
  const full = stats.started > stats.scored ? ` из ${stats.started}` : ''
  return `Средняя оценка ${formatScore(stats.averageScore)} — по ${stats.scored} ${by}${full}`
}

/** «12 записей» — счётчик, пригодный везде. */
export function entriesText(count: number): string {
  return `${count} ${plural(count, ['запись', 'записи', 'записей'])}`
}

/** Строка над найденным лупой (Р-133): сколько нашлось; поле пустое — где она ищет. */
export function foundText(query: string, count: number): string {
  const typed = query.trim()
  if (typed === '') return 'Ищет по всем записям сразу: любой статус, тип и год. Можно и по оригинальному названию.'
  return count === 0 ? `Не нашлось: „${typed}“` : `Нашлось: ${entriesText(count)}`
}

/**
 * Заголовок группы в списке: «Январь 2026».
 *
 * С прописной буквы — это заголовок, а не часть фразы. Записи без даты
 * собираются под своим заголовком, а не прячутся: чаще всего это список
 * «к просмотру», но туда же попадёт и запись с испорченной датой (Р-34),
 * и увидеть её надо.
 */
export function monthHeading(month: string | null): string {
  if (month === null) return 'Без даты'
  const text = formatMonth(month)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Выбранные месяцы одной строкой: `[1,2,3,5]` → «янв–мар, май».
 *
 * Сплошные отрезки склеиваются: перечисление двенадцати сокращений
 * длиннее строки, ради которой затевалось. Пусто — месяцы не выбраны,
 * то есть все, и говорить об этом нечего.
 */
export function monthsText(months: readonly number[]): string {
  return monthRanges(months)
    .map(([from, to]) =>
      from === to ? MONTHS_SHORT[from - 1] : `${MONTHS_SHORT[from - 1]}–${MONTHS_SHORT[to - 1]}`,
    )
    .join(', ')
}

/**
 * Выбранный период человеческими словами — для строки под фильтрами.
 *
 * Она отвечает на вопрос «а что сейчас показано», когда сами ряды чипов
 * свёрнуты. Без неё свёрнутый фильтр молча врал бы: список короткий,
 * а почему — не видно.
 */
export function periodText(year: string | null, months: readonly number[]): string {
  const period = year === null ? 'всё время' : year
  const chosen = monthsText(months)
  return chosen ? `${period}, ${chosen}` : period
}

/**
 * Месяц, в котором начато больше всего.
 *
 * Молчит при ничьей и при единственной записи в месяце: «самый плотный
 * месяц — январь, одна запись» не наблюдение, а пересказ данных. То же
 * правило, по которому молчат среднее без числа записей (Р-38) и срок
 * по одному интервалу (Р-27) — число, посчитанное не из чего, лучше
 * не показывать вовсе.
 */
export function peakMonthText(stats: ContentStats): string {
  const peak = Math.max(...stats.byMonth)
  if (peak < 2) return ''
  if (stats.byMonth.filter((count) => count === peak).length > 1) return ''

  const month = monthName(stats.byMonth.indexOf(peak) + 1)
  return `Плотнее всего ${month} — ${entriesText(peak)}`
}

// ─── «Что посмотреть» (Р-108) ──────────────────────────────────────────────

/** «3 случайных» — кнопка под предложениями и подпись списка в срезе (Р-94). */
export const RANDOM_TEXT = `${SUGGEST_COUNT} ${plural(SUGGEST_COUNT, ['случайная', 'случайных', 'случайных'])}`

/** «с марта»; год — когда он не нынешний: «с марта 2025». */
export function sinceMonthText(since: DateStr, day: DateStr): string {
  // Родительный падеж месяца ядро отдаёт только вместе с днём: «7 марта 2026».
  const [, month, year] = formatDateLong(since).split(' ')
  return `с ${month}${year === day.slice(0, 4) ? '' : ` ${year}`}`
}

/**
 * Почему запись предложена — строка под названием. `day` — сегодня.
 *
 * «Та же серия», а не «продолжение»: серия узнаётся по названию, и вторая
 * часть это или приставка к первой, приложение не знает. У средних — сколько
 * за ними оценок (Р-38).
 */
export function reasonText(reason: Reason, day: DateStr): string {
  if (reason.kind === 'waits') return `ждёт в списке ${sinceMonthText(reason.since, day)}`
  if (reason.kind === 'series') {
    return `та же серия, что «${reason.last.title}», — ты поставил ${formatScore(reason.score)}`
  }
  const { own, ownCount, rest, restCount } = reason.lead
  // Одна десятая, как у средней в «Итогах».
  const average = (value: number) => formatScore(Math.round(value * 10) / 10)
  return (
    `${typeLabel(reason.type).toLowerCase()} — твоя средняя ${average(own)} против ${average(rest)} у остального ` +
    `(оценок ${ownCount} и ${restCount})`
  )
}

// ─── Разбор «к просмотру» (Р-112) ──────────────────────────────────────────

/** «в списке с 8 сентября». Пусто — день добавления не читается. */
export function listedText(entry: ContentEntry, day: DateStr): string {
  const added = addedOn(entry)
  return added === null ? '' : `в списке с ${dayText(added, day)}`
}

/** «Уже есть: «Дюна» — фильм, просмотрено, 9». Пусто — повторов нет. */
export function repeatText(found: readonly ContentEntry[]): string {
  if (found.length === 0) return ''
  const list = found.map((entry) => {
    const score = scoreOf(entry)
    return `«${entry.title}» — ${kindText(entry)}${score === null ? '' : `, ${formatScore(score)}`}`
  })
  return `Уже есть: ${list.join('; ')}`
}

export type TriageAnswer = 'removed' | 'kept' | 'started'

/** Последнее действие рядом с «Вернуть»: «Убрано: «Дюна»». */
export function answeredText(did: TriageAnswer, title: string): string {
  const what = { removed: 'Убрано', kept: 'Ждёт дальше', started: 'Начато' }[did]
  return `${what}: «${title}»`
}

/** Итог разбора: сколько убрано. */
export function triagedText(removed: number): string {
  return removed === 0 ? 'Ничего не убрано.' : `Убрано: ${entriesText(removed)}.`
}

// ─── «Когда выходит» (Р-109) ───────────────────────────────────────────────

/** Дни недели с понедельника: чип, полное имя и «когда» — «в пятницу». */
export const WEEKDAYS: readonly { short: string; name: string; on: string }[] = [
  { short: 'Пн', name: 'понедельник', on: 'в понедельник' },
  { short: 'Вт', name: 'вторник', on: 'во вторник' },
  { short: 'Ср', name: 'среда', on: 'в среду' },
  { short: 'Чт', name: 'четверг', on: 'в четверг' },
  { short: 'Пт', name: 'пятница', on: 'в пятницу' },
  { short: 'Сб', name: 'суббота', on: 'в субботу' },
  { short: 'Вс', name: 'воскресенье', on: 'в воскресенье' },
]

/** Предложный падеж: «в апреле». Ядро отдаёт именительный и родительный. */
const MONTHS_IN = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре',
]

/** «26 декабря»; год — когда он не нынешний: «12 апреля 2027». */
export function dayText(date: DateStr, day: DateStr): string {
  const long = formatDateLong(date)
  return date.slice(0, 4) === day.slice(0, 4) ? long.slice(0, long.lastIndexOf(' ')) : long
}

/** «сегодня», «завтра», ближе недели — «в пятницу», дальше — дата. */
function whenText(date: DateStr, day: DateStr): string {
  const left = daysBetween(day, date)
  if (left === 0) return 'сегодня'
  if (left === 1) return 'завтра'
  return (left < WEEKDAYS.length ? WEEKDAYS[weekdayOf(date)]?.on : undefined) ?? dayText(date, day)
}

/** «5-я серия», а первая в сезоне — «2-й сезон» (Р-111). Null — номера нет. */
function episodeText(episode: FoundEpisode | undefined): string | null {
  if (episode === undefined || episode.number === null) return null
  if (isPremiere(episode)) return `${episode.season}-й сезон`
  return `${episode.number}-я серия`
}

/** Первая серия сезона, номер которого известен. */
function isPremiere(episode: FoundEpisode): boolean {
  return episode.number === 1 && episode.season !== null
}

/** Дождался: вышла последняя серия того, что копил в «к просмотру» (Р-120). */
export const SEASON_OUT = 'сезон вышел целиком'

/** Строка о выходе — в карточке и на «Сейчас». `day` — сегодня. */
export function releaseText(state: ReleaseState, day: DateStr): string {
  switch (state.kind) {
    case 'ahead': {
      const when = whenText(state.date, day)
      const which = episodeText(state.episode)
      if (which !== null) return `${state.cameYesterday ? 'вышла вчера, ' : ''}${which} — ${when}`
      if (state.cameYesterday) return `вышла вчера, следующая ${when}`
      return state.weekly ? `новая серия ${when}` : `выходит ${when}`
    }
    case 'month': {
      const [year, month] = state.month.split('-')
      const name = MONTHS_IN[Number(month) - 1]
      return `выходит в ${name}${year === day.slice(0, 4) ? '' : ` ${year}`}`
    }
    case 'out': {
      if (state.whole === true) return SEASON_OUT
      const when =state.days === 1 ? 'вчера' : `${days(state.days)} назад`
      const which = episodeText(state.episode)
      if (state.episode !== undefined && isPremiere(state.episode)) return `${which} вышел ${when}`
      return which === null ? `вышла ${when}` : `${which} вышла ${when}`
    }
    case 'over':
      return 'расписание кончилось — обновить?'
  }
}

// ─── «Найти дату выхода» (Р-111) ───────────────────────────────────────────

/** Что уйдёт в сеть — рядом с кнопкой, до первой отправки. */
export const FIND_PRIVACY = `Название уйдёт на ${TVMAZE_HOST}. Больше ничего`

/** Не нашлось — обычный исход: русские названия база знает плохо. */
export const FIND_NOTHING = 'Не нашлось. Попробуй оригинальное название или впиши день сам'

/** Нет сети, долго молчит, отказала или ответила непонятно. */
export const FIND_FAILED = 'База не ответила, попробуй позже'

/** Запрос пустой — отправлять нечего. */
export const FIND_EMPTY = 'Впиши название'

/** Приметы найденного: «2023 · Япония · идёт». Нет страны — канал. */
export function showText(show: Show): string {
  const where =
    show.country === null ? show.channel : new Intl.DisplayNames('ru', { type: 'region' }).of(show.country)
  const running = show.running === null ? null : show.running ? 'идёт' : 'закончен'
  return [show.year, where, running].filter(Boolean).join(' · ')
}

/**
 * Почему у привязанной записи нет найденной даты — или почему она не видна.
 * Пусто — дата на месте.
 */
export function linkedNote(entry: ContentEntry, known: Known | undefined, state: ReleaseState | null): string {
  if (isFound(state)) return ''
  if (state !== null && state.kind !== 'over') return 'Показана дата, введённая руками: она главнее найденной.'
  if (entry.status === 'done' && !isLiked(entry)) {
    return `О новом сезоне просмотренного приложение скажет, если оценка от ${LIKED_FROM}.`
  }
  if (known === undefined) return 'Дат пока нет: придут, когда база ответит.'
  return entry.status === 'done' ? 'О новом сезоне база пока не знает.' : 'Дня следующей серии база пока не знает.'
}

/** Замечание под числом серий, которое не удалось прочитать. */
export const COUNT_NOTE = 'Сколько серий — целое число от 1, например 12. Не знаешь — оставь пустым'

/** Замечание под датой выхода: её нет или она не читается. */
export const RELEASE_DATE_NOTE = 'Даты нет — выбери день или месяц'

/** Там же: тапнули день недели, а в поле — не записанный месяц или недобранная дата (Р-113). */
export const RELEASE_UNWRITTEN_NOTE = 'День недели не записан: сначала запиши дату или убери её'

/** Под «Записать дату»: что она заменит. Null — заменять нечего (Р-113). */
export function replacesText(release: Release | null): string | null {
  if (release?.weekly !== true) return null
  return `Дата заменит расписание по дням недели${release.count === undefined ? '' : ' и число серий'}`
}

// ─── «Ещё смотришь?» (Р-58) ────────────────────────────────────────────────

/** «аниме, сериал и фильм» — типы с таким сроком. */
function typesAsked(after: number): string {
  const names = TYPES.filter((type) => staleAfter(type.key) === after).map((type) => type.label.toLowerCase())
  return new Intl.ListFormat('ru').format(names)
}

/**
 * Оба срока вопроса — для справки, «Настроек» и среза (Р-65):
 * «30 дней — аниме, сериал и фильм, 90 дней — игра, книга и курс».
 */
export const STALE_RULE_TEXT = [WATCH_STALE_DAYS, LONG_STALE_DAYS]
  .map((after) => `${days(after)} — ${typesAsked(after)}`)
  .join(', ')

/** «без новостей 94 дня» — строка на карточке зависшей записи. */
export function staleText(count: number): string {
  return `без новостей ${days(count)}`
}

/** Сколько записей перечислять в уведомлении. Дальше — «и ещё N». */
const NOTICE_LINES = 5

/**
 * Вопрос о записях, зависших в «смотрю» (Р-58). Null — спрашивать не о чем.
 *
 * Вопрос, а не утверждение, как у болезни (Р-54): приложение не знает,
 * досмотрено ли, оно знает только, что давно ничего не менялось. Тап ведёт
 * к самой записи, где есть все три ответа, а при нескольких — на «Контент».
 */
export function staleNotice(
  stale: readonly Stale[],
): { title: string; body: string; target: string } | null {
  const first = stale[0]
  if (first === undefined) return null

  const line = (each: Stale) => `${each.entry.title} — ${staleText(each.days)}`
  const ask = 'Досмотрел, бросил или ещё смотришь?'
  if (stale.length === 1) {
    return {
      title: 'Ещё смотришь?',
      body: `${line(first)}. ${ask}`,
      target: `/content?open=${first.entry.id}`,
    }
  }

  const lines = stale.slice(0, NOTICE_LINES).map(line)
  const rest = stale.length - NOTICE_LINES
  if (rest > 0) lines.push(`и ещё ${rest}`)
  return { title: 'Ещё смотришь?', body: [...lines, ask].join('\n'), target: '/content' }
}

/**
 * Строка о свежем без оценки: «Без оценки — 2: Дюна, Шогун. Поставь оценку».
 * Пусто — оценивать нечего.
 */
export function unratedText(entries: readonly ContentEntry[]): string {
  if (entries.length === 0) return ''
  const names = entries.slice(0, NOTICE_LINES).map((entry) => entry.title)
  const rest = entries.length - NOTICE_LINES
  const list = rest > 0 ? `${names.join(', ')} и ещё ${rest}` : names.join(', ')
  return `Без оценки — ${entries.length}: ${list}. Поставь оценку`
}

/**
 * Тема «Ещё смотришь?» целиком: зависшее в «смотрю» и свежее без оценки —
 * обе части, какие есть. Null — не о чем.
 *
 * Тап ведёт к записи, когда она одна на обе части, иначе — на «Контент».
 * Заголовок — вопрос о зависшем, если оно есть: он главнее.
 */
export function contentNotice(
  stale: readonly Stale[],
  fresh: readonly ContentEntry[],
): { title: string; body: string; target: string } | null {
  const asked = staleNotice(stale)
  const rate = unratedText(fresh)
  if (asked === null && rate === '') return null

  const only = stale.length + fresh.length === 1 ? (stale[0]?.entry ?? fresh[0]) : undefined
  return {
    title: asked?.title ?? 'Без оценки',
    body: [asked?.body, rate].filter(Boolean).join('\n'),
    target: only === undefined ? '/content' : `/content?open=${only.id}`,
  }
}
