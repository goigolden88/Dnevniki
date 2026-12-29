/**
 * Логика контента: выборки, итоги года, распределение оценок.
 *
 * Чистые функции. Ни React, ни `db` — на вход массивы записей, на выход
 * числа и отсортированные списки (Р-24).
 *
 * Чем этот модуль отличается от соседних. В циклах событие повторяется
 * и вопрос «когда следующий раз». В здоровье событие длится и вопрос
 * «как часто и как долго». Здесь событие происходит один раз и не
 * повторяется вовсе, а вопрос — «что это было и сколько его было за год».
 * Поэтому ни интервалов, ни длительностей тут нет: считаются количества
 * и оценки.
 *
 * Две особенности данных, заданные решениями:
 *
 * - Дата допускает месячную точность (Р-25). Арифметике по дням такая
 *   дата не поддаётся: год берётся первыми четырьмя символами, сравнение —
 *   лексикографическое. Одно исключение — «Ещё смотришь?» (Р-58): там
 *   месяц сначала становится своим последним днём, и только потом считается.
 * - Закончено считается по статусу, а не по дате окончания (Р-42).
 */

import {
  daysBetween,
  inPeriod,
  isDateOrMonth,
  isDateStr,
  isMonthStr,
  lastDayOf,
  monthPeriod,
  toDateStr,
  type DateStr,
  type Period,
} from '../../shared/core/dates.ts'
import { normalize } from '../../shared/core/feed.ts'
import { ulidTime } from '../../shared/core/id.ts'
import type { ContentEntry } from '../../app/model.ts'
import { changedFields } from '../../ui/edits.ts'
import { aheadDay, lastReleased, type Dates } from './release.ts'

export type EntryType = ContentEntry['type']
export type EntryStatus = ContentEntry['status']

/** Границы оценки. Шаг 0.1 — Р-26. */
export const SCORE_MIN = 1
export const SCORE_MAX = 10

// ─── Выборки ───────────────────────────────────────────────────────────────

/** Живые записи: без надгробий. */
function live(entries: readonly ContentEntry[]): ContentEntry[] {
  return entries.filter((entry) => !entry.deleted)
}

/** Дата начала, если она есть и разбирается. Иначе null. */
export function startOf(entry: ContentEntry): string | null {
  return entry.start !== null && isDateOrMonth(entry.start) ? entry.start : null
}

/**
 * Начало для счёта начатого: «Итоги», годы, срез. У «к просмотру» его нет
 * ни с какой датой (Р-21, Р-112): прежний импорт мог положить намерение
 * с датой, и считалось оно начатым.
 */
export function startedOn(entry: ContentEntry): string | null {
  return entry.status === 'planned' ? null : startOf(entry)
}

/** День добавления записи — из времени в её `id` (Р-93). null — время не читается. */
export function addedOn(entry: Pick<ContentEntry, 'id'>): DateStr | null {
  const ms = ulidTime(entry.id)
  if (ms === null) return null
  const day = toDateStr(new Date(ms))
  return isDateStr(day) ? day : null
}

/**
 * Новыми сверху.
 *
 * Дата сравнивается как строка: `2026-01` < `2026-01-05` < `2026-02`,
 * и разная точность порядок не ломает (Р-25). Записи без разбираемой даты
 * уходят вниз — они не «самые старые», у них даты просто нет.
 */
export function byStartDesc(a: ContentEntry, b: ContentEntry): number {
  const first = startOf(a)
  const second = startOf(b)
  if (first !== null && second !== null && first !== second) return second.localeCompare(first)
  if (first === null && second !== null) return 1
  if (first !== null && second === null) return -1
  return a.title.localeCompare(b.title, 'ru')
}

/**
 * Копия списка, отсортированная новыми сверху.
 *
 * Из базы записи приходят в порядке хранилища — то есть ни в каком.
 * Сортировать обязан тот, кто показывает; молча полагаться на порядок
 * `getAll` нельзя.
 *
 * Записи без даты сравниваются по названию, так что список «к просмотру»
 * выходит по алфавиту сам собой: даты у намерений нет по определению,
 * и порядок их заведения ничего не говорит о том, что смотреть первым.
 * В «Записях» у него свой порядок, `sortPlanned`: сверху — что скоро выходит.
 */
export function sortEntries(entries: readonly ContentEntry[]): ContentEntry[] {
  return [...entries].sort(byStartDesc)
}

/**
 * Живые записи с тем же названием, что у `title`.
 *
 * Регистр, «ё/е» и лишние пробелы не в счёт — приведение то же, что в
 * поиске ленты. Оригинальное название не сравнивается: «Frieren» и
 * «Фрирен» человек заведёт под тем, что вспомнилось, и совпадением это
 * считать нельзя. `exceptId` — правимая запись: о самой себе не предупреждать.
 * Пустое название ни с чем не совпадает.
 */
export function sameTitle(
  entries: readonly ContentEntry[],
  title: string,
  exceptId?: string,
): ContentEntry[] {
  const wanted = normalize(title)
  if (!wanted) return []
  return live(entries).filter((entry) => entry.id !== exceptId && normalize(entry.title) === wanted)
}

/** Сколько знаков ввести, прежде чем предлагать похожие (Р-101). */
export const SIMILAR_FROM = 2

/** Сколько похожих показывать под полем названия (Р-101). */
export const SIMILAR_LIMIT = 5

/** Названия записи, приведённые для поиска: русское и оригинальное. */
export function titlesOf(entry: ContentEntry): string[] {
  return entry.titleOrig ? [normalize(entry.title), normalize(entry.titleOrig)] : [normalize(entry.title)]
}

/** Есть ли приведённое `needle` внутри названия или оригинального названия. */
function titleHas(entry: ContentEntry, needle: string): boolean {
  return titlesOf(entry).some((each) => each.includes(needle))
}

/** Начинается ли с приведённого `needle` название или оригинальное название. */
function titleStarts(entry: ContentEntry, needle: string): boolean {
  return titlesOf(entry).some((each) => each.startsWith(needle))
}

/**
 * Поиск по всем записям — лупа в шапке (Р-133): любой статус, тип и год.
 *
 * Сначала те, чьё название начинается с набранного, внутри обеих частей новые
 * раньше, без даты — последними. Запрос пустой — пусто: весь список показывают
 * «Записи».
 */
export function searchEntries(entries: readonly ContentEntry[], query: string): ContentEntry[] {
  const needle = normalize(query)
  if (!needle) return []
  return live(entries)
    .filter((entry) => titleHas(entry, needle))
    .sort((a, b) => Number(titleStarts(b, needle)) - Number(titleStarts(a, needle)) || byStartDesc(a, b))
}

/**
 * «Похожие уже есть» под полем названия (Р-101): живые записи, в названии
 * или оригинальном названии которых есть введённое.
 *
 * В отличие от `sameTitle` оригинальное название здесь сравнивается: это не
 * предупреждение о дубле, а подсказка «может, ты про эту?» — и «Frieren»,
 * набранное по памяти, должно найти «Фрирен».
 *
 * Сначала те, чьё название начинается с введённого, — это почти наверняка
 * та самая запись; внутри обеих частей свежие правки выше. Точное совпадение
 * тоже входит: предупреждение о дубле от этого не пропадает, а тап по строке
 * ведёт к записи. Короче `SIMILAR_FROM` знаков — пусто: по одной букве подходит
 * половина списка, и подсказка превращается в шум.
 */
export function similarTitles(
  entries: readonly ContentEntry[],
  title: string,
  exceptId?: string,
  limit: number = SIMILAR_LIMIT,
): ContentEntry[] {
  const wanted = normalize(title)
  if (wanted.length < SIMILAR_FROM) return []

  return live(entries)
    .filter((entry) => entry.id !== exceptId && titleHas(entry, wanted))
    .sort(
      (a, b) =>
        Number(titleStarts(b, wanted)) - Number(titleStarts(a, wanted)) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.title.localeCompare(b.title, 'ru'),
    )
    .slice(0, limit)
}

/** Что смотрю прямо сейчас — для главного экрана и верха вкладки. */
export function watching(entries: readonly ContentEntry[]): ContentEntry[] {
  return sortEntries(live(entries).filter((entry) => entry.status === 'active'))
}

/** Досмотрено или брошено. */
export function isFinished(entry: Pick<ContentEntry, 'status'>): boolean {
  return entry.status === 'done' || entry.status === 'dropped'
}

/**
 * Что показать в «Смотрю сейчас»: что смотрю и что закрыто здесь же, на
 * этом экране (`closed` — номера), — на прежнем месте, с «Отменить» (Р-104).
 *
 * Место сохраняется само: порядок — по началу, а его «Досмотрел» не меняет.
 * Закрытую запись успели удалить или вернуть в «смотрю» с другого
 * устройства — она ведёт себя как любая другая.
 */
export function watchingWith(
  entries: readonly ContentEntry[],
  closed: Held,
): ContentEntry[] {
  return sortEntries(
    live(entries).filter(
      (entry) => entry.status === 'active' || (isFinished(entry) && closed.has(entry.id)),
    ),
  )
}

// ─── «3 случайных» ─────────────────────────────────────────────────────────

/** Сколько случайных записей «к просмотру» предлагать за раз. */
export const SUGGEST_COUNT = 3

/**
 * Случайный набор из «к просмотру» — кнопка «3 случайных» и срез (Р-94).
 * Предложения с причиной — в `reasons.ts` (Р-108).
 *
 * Только показ: набор нигде не хранится и не синхронизируется. Записей
 * меньше `count` — отдаются все. `previous` — набор, показанный до этого:
 * если записей хватает на другой, повтора не будет. Без этого повторное
 * нажатие при четырёх записях давало бы тот же набор в каждом четвёртом
 * случае, и кнопка выглядела бы сломанной.
 *
 * `random` — источник случайности, `[0, 1)`; подменяется в тестах.
 */
export function suggestPlanned(
  entries: readonly ContentEntry[],
  previous: readonly string[] = [],
  random: () => number = Math.random,
  count: number = SUGGEST_COUNT,
): ContentEntry[] {
  const pool = live(entries).filter((entry) => entry.status === 'planned')
  const pick = (max: number) => Math.min(Math.floor(random() * max), max - 1)

  // Частичное тасование Фишера — Йетса: первые `taken` мест — выборка.
  const taken = Math.min(count, pool.length)
  for (let i = 0; i < taken; i += 1) {
    const j = i + pick(pool.length - i)
    const here = pool[i]!
    pool[i] = pool[j]!
    pool[j] = here
  }

  const chosen = pool.slice(0, taken)
  const rest = pool.slice(taken)
  const same =
    rest.length > 0 &&
    chosen.length === previous.length &&
    chosen.every((entry) => previous.includes(entry.id))
  if (same) {
    // Совпало с прошлым — одна запись меняется на ту, что не показывалась.
    chosen[pick(chosen.length)] = rest[pick(rest.length)]!
  }
  return chosen
}

// ─── Зависшее в «смотрю» (Р-58) ────────────────────────────────────────────

/**
 * Сколько дней без признаков жизни, прежде чем спросить «Ещё смотришь?» (Р-110):
 * то, что смотрят, — месяц; то, что проходят и читают, — дольше.
 */
export const WATCH_STALE_DAYS = 30
export const LONG_STALE_DAYS = 90

/** Что смотрят: короткий срок. Остальные типы — игра, книга, курс — длинный. */
const WATCHED: readonly EntryType[] = ['anime', 'series', 'film']

/** Через сколько дней тишины спросить о записи такого типа. */
export function staleAfter(type: EntryType): number {
  return WATCHED.includes(type) ? WATCH_STALE_DAYS : LONG_STALE_DAYS
}

/**
 * Через сколько дней тишины «Досмотрел» не ставит окончание (Р-103): день
 * неизвестен. Свой порог, один на все типы, а не срок вопроса: досматривать
 * сериал полтора месяца — обычное дело, и сегодняшний день там верный (Р-110).
 */
export const END_UNKNOWN_DAYS = 90

/**
 * Последний признак жизни записи: позднее из дня начала и дня последней
 * правки. Месячная дата начала берётся последним днём месяца — сомнение
 * толкуется в пользу записи. Null — не читается ни то, ни другое.
 */
export function lastSign(entry: ContentEntry): DateStr | null {
  const start = startOf(entry)
  const started = start === null ? null : isMonthStr(start) ? lastDayOf(start) : start
  const edited = editedDay(entry)
  if (started === null) return edited
  if (edited === null) return started
  return started > edited ? started : edited
}

/**
 * Сколько дней запись «смотрю» живёт без новостей — если пора спросить.
 * Null — не «смотрю», ещё не пора или признаков жизни не прочитать.
 *
 * Впереди есть серия — тоже null: смотреть ещё нечего, и тишина законная.
 * Серии кончились — отсчёт от последней, если она позже остального (Р-110).
 * `dates` — найденные даты устройства (Р-111); без них — по введённым.
 */
export function staleDays(
  entry: ContentEntry,
  today: DateStr,
  after: number = staleAfter(entry.type),
  dates?: Dates,
): number | null {
  if (entry.deleted || entry.status !== 'active') return null
  if (aheadDay(entry, today, dates) !== null) return null
  const own = lastSign(entry)
  const out = lastReleased(entry, today, dates)
  const sign = out !== null && (own === null || out > own) ? out : own
  if (sign === null) return null
  const quiet = daysBetween(sign, today)
  return quiet >= after ? quiet : null
}

export type Stale = { entry: ContentEntry; days: number }

/** Записи, о которых пора спросить, — самые давние первыми. */
export function staleWatching(entries: readonly ContentEntry[], today: DateStr, dates?: Dates): Stale[] {
  const stale: Stale[] = []
  for (const entry of live(entries)) {
    const days = staleDays(entry, today, staleAfter(entry.type), dates)
    if (days !== null) stale.push({ entry, days })
  }
  return stale.sort((a, b) => b.days - a.days)
}

// ─── «Досмотрел», «Посмотрел» и «Бросил» (Р-103, Р-131) ────────────────────

/** Фильм из «к просмотру»: у него «Посмотрел» вместо «Начал» (Р-131). */
export function isPlannedFilm(entry: Pick<ContentEntry, 'type' | 'status'>): boolean {
  return entry.type === 'film' && entry.status === 'planned'
}

/**
 * Что записать по тапу «Досмотрел» и «Посмотрел» (`done`) или «Бросил» (`dropped`).
 *
 * Окончание — день тапа: он известен наверняка (Р-51). Кроме «Досмотрел»
 * у давно зависшей в «смотрю» (`END_UNKNOWN_DAYS`): досмотрено когда-то за эти
 * месяцы, и сегодняшний день был бы выдумкой (Р-25) — `end` в правку не
 * входит, прежний остаётся.
 * Бросить — решение, и принято оно сегодня, сколько бы запись ни висела.
 *
 * «Посмотрел» — из «к просмотру»: начала у намерения нет (Р-119), и без него
 * законченное потеряло бы год (Р-34), — день тапа пишется и началом.
 */
export function finishPatch(
  entry: ContentEntry,
  status: 'done' | 'dropped',
  today: DateStr,
  dates?: Dates,
): Pick<ContentEntry, 'status'> & Partial<Pick<ContentEntry, 'start' | 'end'>> {
  if (status === 'done' && entry.status === 'planned') return { status, start: today, end: today }
  if (status === 'done' && staleDays(entry, today, END_UNKNOWN_DAYS, dates) !== null) return { status }
  return { status, end: today }
}

/** Какой запись была до «Досмотрел», «Посмотрел» и «Бросил» — это возвращает «Отменить». */
export type BeforeTap = Pick<ContentEntry, 'status' | 'start' | 'end' | 'score'> & {
  /** Что поставили рядом оценок в строке с «Отменить». Нет — ряд не трогали. */
  rated?: ContentEntry['score']
}

/**
 * Что записать по «Отменить» (Р-104): снова «смотрю» и окончание, какое
 * было до тапа; закрыли из «к просмотру» — снова оно, и с прежним началом
 * (Р-131). Комментарий и оценка, появившиеся после тапа — руками или
 * синхронизацией, — остаются. Кроме оценки, поставленной в этой же строке
 * (Р-107): её возвращает к прежней, если с тех пор её не поменяли где-то ещё.
 */
export function reopenPatch(
  before: BeforeTap,
  now: Pick<ContentEntry, 'score'>,
): Pick<ContentEntry, 'status' | 'end'> & Partial<Pick<ContentEntry, 'start' | 'score'>> {
  const back =
    before.status === 'planned'
      ? ({ status: 'planned', start: before.start, end: before.end } as const)
      : ({ status: 'active', end: before.end } as const)
  const own = before.rated !== undefined && before.rated === now.score
  return own ? { ...back, score: before.score } : back
}

/**
 * Вернулась ли закрытая здесь запись туда, где была: снова «смотрю», а
 * закрытая из «к просмотру» — снова там. Тогда о ней пора забыть.
 *
 * `placed` — по какой записи стоит карточка, `now` — какая запись сейчас.
 * У открытой «Правки» они расходятся в обе стороны. Карточка лупы стоит по
 * записи до тапа, «смотрю», а закрыта она на самом деле (Р-134). Карточка
 * «Смотрю сейчас» стоит закрытой, а «смотрю» пришло с другого устройства:
 * забыть раньше, чем форму закроют, — убрать её вместе с набранным.
 */
export function isBack(
  before: Pick<BeforeTap, 'status'>,
  placed: Pick<ContentEntry, 'status'> | undefined,
  now: Pick<ContentEntry, 'status'> | undefined,
): boolean {
  if (before.status === 'planned' && now?.status === 'planned') return true
  return placed?.status === 'active' && (now ?? placed).status === 'active'
}

/**
 * Что записать по «Начал»: начало — день тапа, он известен (Р-107). Дата,
 * которую намерению положил прежний импорт, не в счёт: начала у него нет
 * (Р-119). В другом статусе начало не трогается: такую запись уже начинали,
 * и было это не сегодня.
 */
export function startPatch(
  entry: Pick<ContentEntry, 'status'>,
  today: DateStr,
): Pick<ContentEntry, 'status'> & Partial<Pick<ContentEntry, 'start'>> {
  return entry.status === 'planned' ? { status: 'active', start: today } : { status: 'active' }
}

/**
 * Запись после «Вернуть» в разборе (Р-112). `before` — какой она была до
 * ответа, `now` — живая сейчас; удалённой в живых нет, и тогда возвращается
 * прежняя целиком. Живой — только то, что менял «Начал»: комментарий или
 * связь, приехавшие между тапами, остаются.
 */
export function returnedEntry(before: ContentEntry, now: ContentEntry | null): ContentEntry {
  return now === null ? before : { ...now, status: before.status, start: before.start }
}

// ─── Правка записи ─────────────────────────────────────────────────────────

/** Что правят у записи форма и кнопки. */
export type EntryFields = Pick<
  ContentEntry,
  'type' | 'title' | 'titleOrig' | 'start' | 'end' | 'status' | 'score' | 'comment'
>

/**
 * Запись после правки. В `fields` — только изменённое: «Досмотрел» присылает
 * статус и окончание, и комментарий с оригинальным названием остаются.
 * Стёртый текст приходит пустой строкой, и тогда поля в записи нет совсем.
 */
export function editedEntry(current: ContentEntry, fields: Partial<EntryFields>): ContentEntry {
  const next: ContentEntry = { ...current, ...fields }
  if ('titleOrig' in fields && !fields.titleOrig) delete next.titleOrig
  if ('comment' in fields && !fields.comment) delete next.comment
  return next
}

/**
 * Начало в форме после смены статуса.
 *
 * У записи начало есть (`recorded`) — оно не трогается: статус туда и обратно
 * возвращает прежнюю дату, а у «к просмотру» её уберёт сохранение
 * (`entryChanges`). Начала в записи нет — «к просмотру» его и не получает
 * (Р-21), а начатое получает `month`: без даты запись потеряла бы год (Р-34).
 */
export function startForStatus(
  next: EntryStatus,
  start: string | null,
  recorded: string | null,
  month: string,
): string | null {
  if (recorded !== null) return start
  if (next === 'planned') return null
  return start ?? month
}

/** Какие даты спрашивает форма: у «к просмотру» — никаких (Р-21), конец — у законченного. */
export function datesAsked(status: EntryStatus): { start: boolean; end: boolean } {
  return { start: status !== 'planned', end: isFinished({ status }) }
}

/**
 * Что записать из формы: поменянные поля и даты, которых у нового статуса
 * нет. Статус прежний — спрятанная дата не трогается: человек её не видел,
 * и менять её он не просил.
 */
export function entryChanges(
  record: EntryFields,
  after: EntryFields,
  touched: readonly (keyof EntryFields)[],
): Partial<EntryFields> {
  const asked = datesAsked(after.status)
  const dates = (['start', 'end'] as const).filter((key) => !asked[key])
  const clean: EntryFields = { ...after }
  for (const key of dates) clean[key] = null

  const seen = touched.filter((key) => !dates.some((date) => date === key))
  const moved = after.status !== record.status
  return changedFields(record, clean, moved ? [...seen, ...dates] : seen)
}

/**
 * Записи для списков, пока у части из них открыта форма (`editing` — какими
 * они были при открытии). Место в списке — по той записи: сменившийся статус
 * или месяц, с другого устройства или этим же сохранением, перенёс бы
 * карточку в другой блок, и форма с набранным закрылась бы.
 *
 * Удалённая уходит сразу — кроме той, у которой открыта «Правка» (`forms`):
 * она стоит, пока форма не закрыта, иначе набранное пропало бы без слова (Р-128).
 */
export function placedEntries(
  entries: readonly ContentEntry[],
  editing: ReadonlyMap<string, ContentEntry>,
  forms: Held = NOTHING_HELD,
): ContentEntry[] {
  const lost = [...editing.values()].filter(
    ({ id }) => forms.has(id) && !entries.some((entry) => entry.id === id),
  )
  return [...entries.map((entry) => editing.get(entry.id) ?? entry), ...lost]
}

// ─── Просмотренное без оценки ──────────────────────────────────────────────

/** День последней правки записи. Null — время правки не читается. */
function editedDay(entry: ContentEntry): DateStr | null {
  const time = Date.parse(entry.updatedAt)
  return Number.isNaN(time) ? null : toDateStr(new Date(time))
}

/**
 * Досмотренное без оценки — свежие правки сверху. Брошенное сюда
 * не входит: оценка ему не обязательна. Кривая оценка считается
 * отсутствующей — в итоги она не идёт так же, как пустая.
 */
export function unrated(entries: readonly ContentEntry[], closed: Held = NOTHING_HELD): ContentEntry[] {
  return unratedWith(entries, new Map(), closed)
}

/** Номера закрытого на этом экране (Р-104). */
type Held = { has: (id: string) => boolean }

const NOTHING_HELD: Held = new Set<string>()

/**
 * Что показать в «Без оценки»: досмотренное без оценки и то, что оценили
 * здесь же, на этом экране, — на прежнем месте (Р-107).
 *
 * `rated` — какими записи были до оценки. По ним и порядок: он по времени
 * правки, а оценка — тоже правка, и карточка уехала бы наверх. Отдаётся
 * прежняя запись, как у `placedEntries`: карточка по ней узнаёт своё место,
 * а показывает нынешнюю.
 *
 * `closed` — закрытое здесь же: пока оно стоит в «Смотрю сейчас» с «Отменить»
 * и своим рядом оценок, второй карточки той же записи нет (Р-113).
 */
export function unratedWith(
  entries: readonly ContentEntry[],
  rated: ReadonlyMap<string, ContentEntry>,
  closed: Held = NOTHING_HELD,
): ContentEntry[] {
  return live(entries)
    .filter((entry) => entry.status === 'done' && !closed.has(entry.id))
    .filter((entry) => rated.has(entry.id) || scoreOf(entry) === null)
    .map((entry) => rated.get(entry.id) ?? entry)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title, 'ru'))
}

/**
 * Свежее без оценки — о нём напоминание. Правлено не раньше `since`, дня,
 * когда напоминание впервые посчиталось на устройстве: иначе старые записи
 * из импорта без оценок напоминали бы каждую неделю.
 */
export function freshUnrated(entries: readonly ContentEntry[], since: DateStr): ContentEntry[] {
  return unrated(entries).filter((entry) => {
    const day = editedDay(entry)
    return day !== null && day >= since
  })
}

export type EntryFilter = {
  /** Статус. null — любой. */
  status?: EntryStatus | null
  type?: EntryType | null
  query?: string
  /** Год `YYYY`. null — все годы. */
  year?: string | null
  /**
   * Месяцы 1..12. Пусто — все месяцы.
   *
   * Список, а не одно число: «что я смотрел прошлой весной» — это март,
   * апрель и май разом, и три отдельных просмотра на этот вопрос
   * не отвечают.
   */
  months?: readonly number[]
  /**
   * Только записи без разбираемой даты начала.
   *
   * Заведено ради Р-34: запись с испорченной датой не теряется при
   * синхронизации, и терять её на экране тоже нельзя. Отбор по году
   * такую запись отбрасывает — а увидеть её надо именно затем, чтобы
   * дату поправить.
   */
  undated?: boolean
}

/**
 * Отбор по статусу, типу, периоду и подстроке в названии.
 *
 * Поиск идёт и по оригинальному названию: «Frieren» и «Фрирен» — одна
 * запись, и вводят то из них, которое вспомнилось.
 *
 * Отбор по году и месяцу отбрасывает записи без разбираемой даты: у списка
 * «к просмотру» её нет по определению, и в «апрель 2026» такая запись
 * не попадает ни при каком прочтении. Экран поэтому не показывает выбор
 * периода, когда смотрят намерения.
 */
export function filterEntries(
  entries: readonly ContentEntry[],
  filter: EntryFilter = {},
): ContentEntry[] {
  // Приведение то же, что у ленты и у «Похожих» (Р-101): «Ёлки» находится
  // и запросом «елки» — на телефоне «ё» набирают через долгое нажатие.
  const needle = normalize(filter.query ?? '')

  return entries.filter((entry) => {
    if (filter.status && entry.status !== filter.status) return false
    if (filter.type && entry.type !== filter.type) return false

    if (filter.undated && startOf(entry) !== null) return false

    const months = filter.months ?? []
    if (filter.year || months.length > 0) {
      const start = startOf(entry)
      if (start === null) return false
      if (filter.year && start.slice(0, 4) !== filter.year) return false
      if (months.length > 0 && !months.includes(Number(start.slice(5, 7)))) return false
    }

    if (!needle) return true
    return titleHas(entry, needle)
  })
}

export type MonthGroup = {
  /** `YYYY-MM`. null — у записей группы даты нет. */
  month: string | null
  entries: ContentEntry[]
}

/**
 * Разбивка списка на месяцы — так, как дневник выглядел в Obsidian:
 * заголовок месяца, под ним всё, что за месяц набралось.
 *
 * Заголовки, а не фильтр: фильтр показывает один месяц ценой тапа,
 * а заголовки показывают все и сразу, и год пролистывается как лента.
 * Выбор года над списком остаётся — он режет объём, а не прячет.
 *
 * Порядок внутри группы не трогается: список приходит отсортированным,
 * и второй сортировки ему не нужно. Записи без даты — последней группой.
 */
export function groupByMonth(entries: readonly ContentEntry[]): MonthGroup[] {
  const groups = new Map<string, ContentEntry[]>()

  for (const entry of entries) {
    const start = startOf(entry)
    const key = start === null ? '' : start.slice(0, 7)
    const bucket = groups.get(key)
    if (bucket) bucket.push(entry)
    else groups.set(key, [entry])
  }

  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === b) return 0
      if (a === '') return 1
      if (b === '') return -1
      return b.localeCompare(a)
    })
    .map(([month, list]) => ({ month: month === '' ? null : month, entries: list }))
}

/** Годы, за которые есть записи, новыми сверху. Для переключателя периода. */
export function yearsOf(entries: readonly ContentEntry[]): string[] {
  const years = new Set<string>()
  for (const entry of live(entries)) {
    const start = startedOn(entry)
    if (start !== null) years.add(start.slice(0, 4))
  }
  return [...years].sort((a, b) => b.localeCompare(a))
}

/**
 * Месяцы 1..12, за которые в списке есть записи. По возрастанию — это
 * календарь, а не лента: выбирают месяц по счёту в году, а не по свежести.
 *
 * Только непустые: чип на месяц, в котором ничего нет, — это тап, ведущий
 * к «ничего не нашлось». Годы над списком отбираются по тому же правилу.
 *
 * `year` сужает выбор до одного года; null — месяцы по всем годам сразу.
 */
export function monthsOf(entries: readonly ContentEntry[], year: string | null = null): number[] {
  const months = new Set<number>()

  for (const entry of live(entries)) {
    const start = startOf(entry)
    if (start === null) continue
    if (year !== null && start.slice(0, 4) !== year) continue
    months.add(Number(start.slice(5, 7)))
  }

  return [...months].sort((a, b) => a - b)
}

/**
 * Оставляет из выбранных месяцев только те, что есть в новом периоде.
 *
 * Нужна при смене года и статуса. Полный сброс выбора (как было до
 * многослойного фильтра) терял осмысленную часть: если выбраны март
 * и апрель, а в новом году есть март, разумно оставить март, а не
 * молча показать весь год. Если не осталось ничего — выбор пуст,
 * и это честнее пустого списка.
 */
export function keepAvailable(
  chosen: readonly number[],
  available: readonly number[],
): number[] {
  return chosen.filter((month) => available.includes(month))
}

/**
 * Статусы, у которых в «Записях» есть выбор периода. «Смотрю» стоит
 * блоком над ними, у «к просмотру» даты нет (Р-21).
 */
export const DATED_STATUSES: readonly EntryStatus[] = ['done', 'dropped']

/**
 * С каким статусом открыть «Записи» на месяце, выбранном в «Итогах».
 *
 * Нынешний, если в этом месяце для него что-то есть: его выбрал человек,
 * и перескакивать незачем. Иначе — первый, у которого есть. Null — в
 * «Записях» месяцу показать нечего: в нём ничего не начато либо всё ещё
 * «смотрю». Тогда и столбик не нажимается — тап вёл бы к пустому списку.
 */
export function statusForMonth(
  entries: readonly ContentEntry[],
  year: string,
  month: number,
  current: EntryStatus,
): EntryStatus | null {
  const there = live(entries).filter((entry) => {
    const start = startOf(entry)
    return start !== null && start.slice(0, 4) === year && Number(start.slice(5, 7)) === month
  })
  const has = (status: EntryStatus) => there.some((entry) => entry.status === status)

  if (DATED_STATUSES.includes(current) && has(current)) return current
  return DATED_STATUSES.find(has) ?? null
}

/**
 * Сплошные отрезки в наборе месяцев: `[1,2,3,5]` → `[[1,3],[5,5]]`.
 *
 * Ради подписи: «янв–мар, май» короче и читается лучше, чем
 * «янв, фев, мар, май». Порядок входа не важен.
 */
export function monthRanges(months: readonly number[]): [number, number][] {
  const sorted = [...new Set(months)].sort((a, b) => a - b)
  const ranges: [number, number][] = []

  for (const month of sorted) {
    const last = ranges.at(-1)
    if (last && month === last[1] + 1) last[1] = month
    else ranges.push([month, month])
  }

  return ranges
}

/**
 * Есть ли среди записей такие, у которых даты начала нет или она не читается.
 *
 * Экран по этому решает, показывать ли отдельный чип «без даты». Заводить
 * его всегда незачем: в норме таких записей нет, и пустой чип только
 * занимал бы место.
 */
export function hasUndated(entries: readonly ContentEntry[]): boolean {
  return live(entries).some((entry) => startOf(entry) === null)
}

// ─── Оценки ────────────────────────────────────────────────────────────────

/**
 * Оценка записи, если она годная.
 *
 * Вне диапазона и нечисловая отбрасываются молча: такая может приехать
 * из файла, поправленного руками, или из чужой версии приложения, и одна
 * кривая оценка не должна ломать среднее по году. То же правило, что
 * у цены в циклах.
 */
export function scoreOf(entry: ContentEntry): number | null {
  const score = entry.score
  if (typeof score !== 'number' || !Number.isFinite(score)) return null
  if (score < SCORE_MIN || score > SCORE_MAX) return null
  return score
}

/**
 * Разбор оценки из поля ввода.
 *
 * Терпимый по тем же соображениям, что и цена в циклах: с телефона
 * прилетает и «7,5», и «7.5», и « 8 ». Пустая строка — не ошибка,
 * а обычное состояние: оценка необязательна, у начатого её ещё нет.
 * Мусор и выход за диапазон дают null, а не подставленное число.
 */
export function parseScore(text: string): number | null {
  const clean = text.replace(/\s/g, '').replace(',', '.')
  if (!clean) return null

  const value = Number(clean)
  if (!Number.isFinite(value)) return null
  // Шаг 0.1 (Р-26): всё, что мельче, — это уже не оценка, а иллюзия
  // точности. Округляется сразу, чтобы в базу не попал хвост дроби.
  const rounded = Math.round(value * 10) / 10
  if (rounded < SCORE_MIN || rounded > SCORE_MAX) return null
  return rounded
}

/**
 * Ввели что-то, из чего оценки не вышло. Для `parseScore` это null, как и
 * пустое поле, но сохранить его за «без оценки» значило бы стереть прежнюю.
 */
export function scoreRejected(text: string): boolean {
  return text.trim() !== '' && parseScore(text) === null
}

/** Целые оценки по порядку — кнопки ряда (Р-107). */
export const SCORE_NUMBERS: readonly number[] = Array.from(
  { length: SCORE_MAX - SCORE_MIN + 1 },
  (_, index) => SCORE_MIN + index,
)

export type ScoreMarks = {
  /** Подсвеченное целое. Null — оценки нет. */
  picked: number | null
  /** Кнопка с половинкой рядом. Null — её нет: у высшей оценки и у других десятых. */
  half: number | null
  halfOn: boolean
  /** Оценка с другими десятыми: показана числом, сама не округляется. */
  exact: number | null
}

/** Что показывает ряд оценок при такой оценке (Р-107). */
export function scoreMarks(score: number | null): ScoreMarks {
  if (score === null) return { picked: null, half: null, halfOn: false, exact: null }

  const picked = Math.floor(score)
  const half = picked + 0.5
  if (score !== picked && score !== half) return { picked, half: null, halfOn: false, exact: score }
  return { picked, half: half > SCORE_MAX ? null : half, halfOn: score === half, exact: null }
}

/** Оценка после тапа по целому числу: по подсвеченному — убирает, по другому — ставит его. */
export function scoreAfterNumber(score: number | null, number: number): number | null {
  return scoreMarks(score).picked === number ? null : number
}

/** Оценка после тапа по половинке: 8 → 8,5 и обратно. Половинки нет — прежняя. */
export function scoreAfterHalf(score: number | null): number | null {
  const { picked, half, halfOn } = scoreMarks(score)
  if (half === null) return score
  return halfOn ? picked : half
}

/**
 * В какой столбик распределения попадает оценка. Индекс 0 — единицы.
 *
 * Округление вниз, а не к ближайшему (Р-26 требует группировки по целым,
 * но не говорит какой). «Шестёрки» — это всё от 6,0 до 6,9: так столбик
 * читается как «шестёрка с чем-то», а не как половина шестёрок вперемешку
 * с половиной пятёрок. Дробная часть при этом никуда не девается — она
 * остаётся в карточке записи.
 */
export function scoreBucket(score: number): number {
  return Math.min(Math.floor(score), SCORE_MAX) - SCORE_MIN
}

// ─── Итоги ─────────────────────────────────────────────────────────────────

export type TypeCount = { type: EntryType; count: number }

export type ContentStats = {
  /** Записей с датой начала внутри периода. Знаменатель для всего ниже. */
  started: number
  done: number
  dropped: number
  active: number
  /**
   * Закончено — сумма `done` и `dropped` (Р-42).
   *
   * Считается по статусу, а не по дате окончания: у всех записей,
   * перенесённых из Obsidian, `end` пуст, и по дате вышло бы
   * «начато 72, закончено 0». Брошенное — тоже законченное:
   * решение больше не смотреть — это результат, а не пауза.
   */
  finished: number
  /** Средняя оценка, один знак после запятой. Null — оценённых нет. */
  averageScore: number | null
  /** Сколько записей с оценкой. Без него среднее не показывается (Р-38). */
  scored: number
  /** Десять чисел, от единиц до десяток. Дробные сгруппированы вниз. */
  byScore: number[]
  /** Типы, чаще сверху. Типы без записей в список не попадают. */
  byType: TypeCount[]
  /**
   * Сколько начато в каждом месяце. Двенадцать чисел с января.
   *
   * За «всё время» месяцы складываются по всем годам: вопрос тогда не
   * «когда именно», а «в какие месяцы смотрю больше» — тот же смысл,
   * что у сезонности болезней.
   */
  byMonth: number[]
  /** Лучшее за период, до трёх записей. Пусто, когда оценок нет. */
  top: ContentEntry[]
}

/** Год записи — по дате начала. «К просмотру» не входит ни в какой. */
function inYear(entry: ContentEntry, year: string | null): boolean {
  const start = startedOn(entry)
  if (start === null) return false
  if (year === null) return true
  return start.slice(0, 4) === year
}

/**
 * Всё, что можно сказать про период, одной функцией.
 *
 * Период задаётся годом либо null — «всё время». Год берётся по дате
 * начала: сериал, начатый в декабре и досмотренный в январе, считается
 * один раз и в том году, когда начат. То же правило, по которому запись
 * ложится в файл репозитория (`layout.ts`), и то же, по которому эпизод
 * относится к году в здоровье. Иначе год на экране разошёлся бы с годом
 * в файле.
 *
 * «К просмотру» — с датой и без — и записи без разбираемой даты начала
 * в итоги не входят вовсе, даже за «всё время»: «начато» про них неправда.
 */
export function contentStats(
  entries: readonly ContentEntry[],
  year: string | null = null,
): ContentStats {
  const taken = live(entries).filter((entry) => inYear(entry, year))

  const byScore = Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, () => 0)
  const byMonth = Array.from({ length: 12 }, () => 0)
  const types = new Map<EntryType, number>()
  const scores: number[] = []
  const scored: ContentEntry[] = []
  let done = 0
  let dropped = 0
  let active = 0

  for (const entry of taken) {
    if (entry.status === 'done') done += 1
    else if (entry.status === 'dropped') dropped += 1
    else if (entry.status === 'active') active += 1

    types.set(entry.type, (types.get(entry.type) ?? 0) + 1)

    // Дата у записи в этом месте заведомо разбирается — `inYear` пропустил
    // только такие, — но индекс всё равно проверяется.
    const month = Number((startOf(entry) ?? '').slice(5, 7))
    if (month >= 1 && month <= 12) byMonth[month - 1] = (byMonth[month - 1] ?? 0) + 1

    const score = scoreOf(entry)
    if (score !== null) {
      scores.push(score)
      scored.push(entry)
      const bucket = scoreBucket(score)
      byScore[bucket] = (byScore[bucket] ?? 0) + 1
    }
  }

  const sum = scores.reduce((all, value) => all + value, 0)

  return {
    started: taken.length,
    done,
    dropped,
    active,
    finished: done + dropped,
    // Десятая доля балла — предел осмысленного: «в среднем 6,6»
    // читается, «6,5820895522» — нет.
    averageScore: scores.length === 0 ? null : Math.round((sum / scores.length) * 10) / 10,
    scored: scores.length,
    byScore,
    byMonth,
    byType: [...types.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    top: scored
      .sort((a, b) => (scoreOf(b) ?? 0) - (scoreOf(a) ?? 0) || byStartDesc(a, b))
      .slice(0, 3),
  }
}

// ─── Промежуток (Р-89) ─────────────────────────────────────────────────────

export type ContentInPeriod = {
  /** Начато в промежутке: день начала в нём, месяц начала — целиком в нём. */
  started: number
  /** Из начатого — нынешний статус «просмотрено» (Р-42), а не событие в промежутке. */
  done: number
  /** Из начатого — нынешний статус «брошено». */
  dropped: number
  /**
   * Начато месяцем, который задевает промежуток, но в нём не лежит:
   * в неделю такая запись не кладётся ни в какую (Р-25). Могла быть
   * начата здесь, могла — нет; в `started` не входит.
   */
  monthOnly: number
}

/**
 * Что начато в промежутке и чем кончилось (Р-89).
 *
 * Промежуток — любой, не только год, как у `contentStats`. Месячная дата
 * никогда не становится первым числом: месяц кладётся в промежуток, только
 * если лежит в нём целиком, — календарный месяц и год считаются точно.
 * Задевает частично — запись идёт отдельным счётом `monthOnly`.
 *
 * «К просмотру» — с датой и без — и записи с испорченной датой не в счёт,
 * как и в `contentStats`.
 */
export function contentInPeriod(entries: readonly ContentEntry[], period: Period): ContentInPeriod {
  const result: ContentInPeriod = { started: 0, done: 0, dropped: 0, monthOnly: 0 }

  for (const entry of live(entries)) {
    const start = startedOn(entry)
    if (start === null) continue

    let inside: boolean
    if (isMonthStr(start)) {
      const month = monthPeriod(start)
      if (month.to < period.from || month.from > period.to) continue
      inside = month.from >= period.from && month.to <= period.to
    } else {
      inside = inPeriod(start, period)
    }

    if (!inside) {
      if (isMonthStr(start)) result.monthOnly += 1
      continue
    }
    result.started += 1
    if (entry.status === 'done') result.done += 1
    else if (entry.status === 'dropped') result.dropped += 1
  }

  return result
}

/**
 * Сколько досмотрено в промежутке — по дате окончания, начато когда угодно
 * (Р-105). Брошенное не входит; просмотренное без разбираемого окончания —
 * тоже: день неизвестен. Месячная дата — только если месяц лежит
 * в промежутке целиком, как у начала (Р-89).
 */
export function finishedInPeriod(entries: readonly ContentEntry[], period: Period): number {
  return live(entries).filter(({ status, end }) => {
    if (status !== 'done' || end === null || !isDateOrMonth(end)) return false
    if (!isMonthStr(end)) return inPeriod(end, period)
    const month = monthPeriod(end)
    return month.from >= period.from && month.to <= period.to
  }).length
}
