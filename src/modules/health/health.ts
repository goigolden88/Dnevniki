/**
 * Логика здоровья: длительности, промежутки, частота, ряды измерений.
 *
 * Чистые функции. Ни React, ни `db` — на вход массивы записей, на выход
 * числа. Модуль знает только про свои три сущности из `app/model.ts`
 * и ничего про экраны (Р-24).
 *
 * Главное отличие от циклов: там события повторяются и вопрос «когда
 * следующий раз», здесь события длятся и вопрос «как часто и как долго».
 * Общего расчёта у них нет, и сводить их в одну механику незачем.
 */

import {
  daysBetween,
  inPeriod as inDayPeriod,
  isDateStr,
  today,
  type DateStr,
  type Period as DayPeriod,
} from '../../shared/core/dates.ts'
import type { Episode, Measure, Session, Tag } from '../../app/model.ts'

// ─── Названия (Р-59) ───────────────────────────────────────────────────────

/** Одно ли это название: регистр и пробелы по краям не различаются. */
function sameText(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase('ru') === b.trim().toLocaleLowerCase('ru')
}

export type TagPlan = {
  tags: Tag[]
  episodes: Episode[]
  sessions: Session[]
  /** Название было занято другим тегом того же вида — теги слиты. */
  merged: boolean
}

/**
 * Переименование симптома или вида тренировки (Р-59).
 *
 * Эпизоды и тренировки ссылаются на тег по id, так что обычное
 * переименование правит одну запись тега. Название уже занято другим
 * тегом того же вида — это слияние: ссылки переводятся на оставшийся,
 * этот уходит надгробием. Так «насморк» и «заложенность носа» становятся
 * одним симптомом, и повторяющиеся симптомы перестают рассыпаться на
 * синонимы. Null — переименовывать нечего.
 */
export function renameTagPlan(
  tags: readonly Tag[],
  episodes: readonly Episode[],
  sessions: readonly Session[],
  id: string,
  name: string,
): TagPlan | null {
  const clean = name.trim()
  const current = tags.find((tag) => tag.id === id && !tag.deleted)
  if (!current || !clean) return null

  const other = tags.find(
    (tag) => !tag.deleted && tag.id !== id && tag.scope === current.scope && sameText(tag.name, clean),
  )
  if (!other) {
    if (current.name === clean) return null
    return { tags: [{ ...current, name: clean }], episodes: [], sessions: [], merged: false }
  }

  return {
    tags: [{ ...current, deleted: true }],
    episodes: episodes
      .filter((episode) => episode.symptoms.includes(id))
      .map((episode) => ({
        ...episode,
        // Симптом мог стоять у эпизода под обоими именами — второй раз не нужен.
        symptoms: [...new Set(episode.symptoms.map((each) => (each === id ? other.id : each)))],
      })),
    sessions: sessions
      .filter((session) => session.activity === id)
      .map((session) => ({ ...session, activity: other.id })),
    merged: true,
  }
}

/**
 * Какой метрикой считать вписанное название. Встроенной — по её ключу
 * или подписи: «вес» — это weight, а не вторая метрика рядом. Уже
 * заведённой своей — в её написании, иначе «Пульс» и «пульс» стали бы
 * двумя рядами на графике. Иначе — как вписано.
 */
export function resolveMetric(
  measures: readonly Measure[],
  name: string,
  presets: readonly { key: string; label: string }[],
): string {
  const clean = name.trim()
  const preset = presets.find((each) => each.key === clean || sameText(each.label, clean))
  if (preset) return preset.key
  return measures.find((measure) => !measure.deleted && sameText(measure.metric, clean))?.metric ?? clean
}

/**
 * С какой метрикой сольётся своя, если назвать её так: встроенной или другой
 * своей. Null — название свободно. Записи после слияния не разделить, поэтому
 * экран сперва спрашивает (Р-127).
 */
export function metricMerge(
  measures: readonly Measure[],
  from: string,
  to: string,
  presets: readonly { key: string; label: string }[],
): string | null {
  const others = measures.filter((measure) => !measure.deleted && measure.metric !== from)
  const target = resolveMetric(others, to, presets)
  const taken = presets.some((preset) => preset.key === target) || others.some((each) => each.metric === target)
  return taken ? target : null
}

/**
 * Переименование своей метрики по всем её измерениям (Р-59).
 *
 * Метрика — строка у измерения, отдельной записи нет. Встроенные — вес,
 * рост, давление — не переименовываются: их подписи в коде. Новое
 * название совпало со встроенной или с другой своей — измерения переходят
 * в неё: «Вес», вписанный руками, должен стать весом, а не второй метрикой.
 * Null — переименовывать нечего.
 */
export function renameMetricPlan(
  measures: readonly Measure[],
  from: string,
  to: string,
  presets: readonly { key: string; label: string }[],
): Measure[] | null {
  const clean = to.trim()
  if (!clean || presets.some((preset) => preset.key === from)) return null

  const others = measures.filter((measure) => measure.metric !== from)
  const target = resolveMetric(others, clean, presets)
  if (target === from) return null

  return measures
    .filter((measure) => !measure.deleted && measure.metric === from)
    .map((measure) => ({ ...measure, metric: target }))
}

// ─── Эпизоды ───────────────────────────────────────────────────────────────

export type EpisodeState = {
  episode: Episode
  /** Открыт — то есть болею прямо сейчас. */
  open: boolean
  /**
   * Длительность в днях, начало и конец включительно: заболел и выздоровел
   * в один день — это один день, а не ноль. У открытого считается по
   * сегодняшний день. Null — начало нечитаемо.
   */
  durationDays: number | null
}

/** Живые эпизоды: без надгробий и с разбираемым началом. */
function liveEpisodes(episodes: Episode[]): Episode[] {
  return episodes.filter((episode) => !episode.deleted)
}

/** Конец эпизода, если он есть и читается. */
function endOf(episode: Episode): DateStr | null {
  return episode.end !== null && isDateStr(episode.end) ? episode.end : null
}

export function episodeState(episode: Episode, now: DateStr = today()): EpisodeState {
  const open = episode.end === null
  if (!isDateStr(episode.start)) return { episode, open, durationDays: null }

  const finish = endOf(episode) ?? now
  // Открытый эпизод, начатый «завтра», дал бы отрицательную длительность.
  // Такое бывает от опечатки в дате, и ноль здесь честнее минуса.
  const span = daysBetween(episode.start, finish) + 1
  return { episode, open, durationDays: Math.max(span, 0) }
}

/**
 * Что не так с датами формы эпизода; null — сохранять можно.
 *
 * Проверяется только то, что человек менял (`touched`): у старой записи
 * с кривой датой правка названия сохраняется. Сравнить конец с началом
 * можно, лишь когда обе даты читаются. Один и тот же день — можно.
 */
export function episodeDatesProblem(
  { start, end }: { start: string; end: string | null },
  touched: readonly string[],
): 'no-start' | 'end-before-start' | null {
  const startTouched = touched.includes('start')
  if (startTouched && !isDateStr(start)) return 'no-start'
  if (!startTouched && !touched.includes('end')) return null
  // `YYYY-MM-DD` сравнивается строками ровно как датами.
  if (end !== null && isDateStr(start) && isDateStr(end) && end < start) return 'end-before-start'
  return null
}

/**
 * Эпизоды новыми сверху. Открытые идут первыми при любой дате начала:
 * «болею сейчас» — это то, ради чего экран открывают.
 */
export function episodeStates(episodes: Episode[], now: DateStr = today()): EpisodeState[] {
  return liveEpisodes(episodes)
    .map((episode) => episodeState(episode, now))
    .sort((a, b) => {
      if (a.open !== b.open) return a.open ? -1 : 1
      return b.episode.start.localeCompare(a.episode.start)
    })
}

/** Только открытые — для главного экрана. */
export function openEpisodes(episodes: Episode[], now: DateStr = today()): EpisodeState[] {
  return episodeStates(episodes, now).filter((state) => state.open)
}

// ─── Аналитика эпизодов ────────────────────────────────────────────────────

export type Period = { from?: DateStr; to?: DateStr }

/**
 * Эпизод относится к периоду по дате начала.
 *
 * Не по пересечению: эпизод, начавшийся в декабре и закончившийся в январе,
 * считается один раз и в том году, когда заболел. Иначе он попал бы в оба
 * года и сумма по годам перестала бы сходиться с общим числом.
 */
function inPeriod(episode: Episode, period: Period): boolean {
  if (!isDateStr(episode.start)) return false
  if (period.from !== undefined && episode.start < period.from) return false
  if (period.to !== undefined && episode.start > period.to) return false
  return true
}

export type SymptomCount = { tagId: string; count: number }

export type HealthStats = {
  /** Сколько эпизодов началось за период. */
  count: number
  /** Сколько из них закрыто. Длительности считаются только по ним. */
  closed: number
  /** Средняя длительность закрытых, дней. Null — закрытых нет. */
  averageDays: number | null
  medianDays: number | null
  longestDays: number | null
  /**
   * Промежутки здоровья: от самого позднего конца прежних эпизодов
   * до начала следующего. После незакрытого эпизода промежутков нет.
   *
   * Только между эпизодами. Время после последнего эпизода сюда не входит
   * и войти не может: промежуток нечем закрыть, следующего эпизода нет.
   * Для него есть `healthyDays` — без него год без болезней не был бы
   * виден на экране вовсе.
   */
  gaps: number[]
  /** Средний промежуток между эпизодами. Null — их меньше двух. */
  averageGap: number | null
  /**
   * Сколько дней прошло с последнего выздоровления.
   *
   * Null, если болеешь прямо сейчас или ни один эпизод не закрыт: «не болел
   * столько-то» в этих случаях либо неправда, либо не из чего считать.
   */
  healthyDays: number | null
  /** Дата последнего выздоровления — та, от которой считается `healthyDays`. */
  healthySince: DateStr | null
  /** Сколько эпизодов началось в каждом месяце. Двенадцать чисел с января. */
  byMonth: number[]
  /** Симптомы по убыванию частоты, при равенстве — по id для устойчивости. */
  symptoms: SymptomCount[]
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  const hi = sorted[mid]
  if (hi === undefined) return null
  if (sorted.length % 2 === 1) return hi
  const lo = sorted[mid - 1]
  return lo === undefined ? hi : (lo + hi) / 2
}

function average(values: number[]): number | null {
  if (values.length === 0) return null
  const sum = values.reduce((all, value) => all + value, 0)
  // Десятая доля дня — предел осмысленного: «болел 4.7 дня» читается,
  // «4.7142857 дня» — нет.
  return Math.round((sum / values.length) * 10) / 10
}

/**
 * Всё, что можно сказать про эпизоды за период.
 *
 * Одной функцией, а не пятью: экран показывает эти числа вместе, а считать
 * их по отдельности значит пять раз пройти один и тот же список.
 */
export function healthStats(
  episodes: Episode[],
  period: Period = {},
  now: DateStr = today(),
): HealthStats {
  const taken = liveEpisodes(episodes)
    .filter((episode) => inPeriod(episode, period))
    .sort((a, b) => a.start.localeCompare(b.start))

  const durations: number[] = []
  const byMonth = Array.from({ length: 12 }, () => 0)
  const symptoms = new Map<string, number>()

  for (const episode of taken) {
    const month = Number(episode.start.slice(5, 7))
    // Месяц вне 1..12 сюда не попадёт: `inPeriod` пропускает только
    // разбираемые даты, — но индекс всё равно проверяется.
    if (month >= 1 && month <= 12) byMonth[month - 1] = (byMonth[month - 1] ?? 0) + 1

    if (endOf(episode) !== null) {
      const state = episodeState(episode, now)
      if (state.durationDays !== null) durations.push(state.durationDays)
    }

    for (const tagId of episode.symptoms) {
      symptoms.set(tagId, (symptoms.get(tagId) ?? 0) + 1)
    }
  }

  // Промежуток здоровья — от самого позднего конца среди всех прежних
  // эпизодов до начала следующего: короткая болезнь внутри длинной здоровья
  // не начинает. Наложение (следующий начался раньше, чем кончились прежние)
  // даёт ноль: отрицательного здоровья не бывает. После незакрытого
  // промежутков нет: здоровья с тех пор не было.
  //
  // Прежние берутся и до начала периода: болезнь с декабря по март идёт и в
  // новом году. Сам промежуток — только между двумя эпизодами периода.
  const gaps: number[] = []
  const history = liveEpisodes(episodes)
    .filter((episode) => inPeriod(episode, period.to === undefined ? {} : { to: period.to }))
    .sort((a, b) => a.start.localeCompare(b.start))
  let latest: DateStr | null = null
  for (let i = 1; i < history.length; i++) {
    const previous = history[i - 1]
    const next = history[i]
    if (!previous || !next) continue
    if (previous.end === null) break
    const finish = endOf(previous)
    // Конец есть, но не читается: сколько прошло после него, неизвестно.
    if (finish === null) continue
    if (latest === null || finish > latest) latest = finish
    if (inPeriod(previous, period)) gaps.push(Math.max(daysBetween(latest, next.start), 0))
  }

  // Сколько дней здоровья идёт прямо сейчас. Считается от самого позднего
  // конца, а не от конца последнего начавшегося: эпизоды могут накладываться,
  // и более ранний по началу иногда кончается позже.
  const ends = taken.map(endOf).filter((end): end is DateStr => end !== null)
  const anyOpen = taken.some((episode) => episode.end === null)
  const healthySince = anyOpen || ends.length === 0 ? null : ends.sort().at(-1) ?? null

  return {
    count: taken.length,
    closed: durations.length,
    averageDays: average(durations),
    medianDays: median(durations),
    longestDays: durations.length === 0 ? null : Math.max(...durations),
    gaps,
    averageGap: average(gaps),
    healthyDays: healthySince === null ? null : Math.max(daysBetween(healthySince, now), 0),
    healthySince,
    byMonth,
    symptoms: [...symptoms.entries()]
      .map(([tagId, count]) => ({ tagId, count }))
      .sort((a, b) => b.count - a.count || a.tagId.localeCompare(b.tagId)),
  }
}

// ─── Болезнь в промежутке (Р-88) ───────────────────────────────────────────

export type IllnessInPeriod = {
  /** Дни болезни в промежутке: наложения склеены, день считается один раз. */
  days: number
  /** Эпизоды, шедшие в промежутке хотя бы день. */
  episodes: number
  /** Сколько из них в промежутке и началось. */
  started: number
  /** Сколько из них не закрыто: их дни идут по день расчёта. */
  open: number
}

/**
 * Сколько дней болел в промежутке (Р-88).
 *
 * Не по дате начала, как `healthStats`, а по пересечению: вопрос не «когда
 * заболел», а «сколько дней недели болел». Эпизод обрезается промежутком
 * и днём расчёта — дни после него ещё не наступили. Открытый длится
 * по день расчёта; нечитаемый конец — тоже, как в `episodeState`. Два
 * эпизода разом — это один день болезни, а не два: наложения склеиваются.
 *
 * Эпизод с концом раньше начала — опечатка в дате — дней не даёт и в счёт
 * не идёт; с нечитаемым началом — тоже.
 */
export function illnessInPeriod(episodes: Episode[], period: DayPeriod, day: DateStr): IllnessInPeriod {
  const last = period.to < day ? period.to : day
  const spans: [DateStr, DateStr][] = []
  let started = 0
  let open = 0

  for (const episode of liveEpisodes(episodes)) {
    if (!isDateStr(episode.start)) continue
    const end = endOf(episode) ?? day
    const from = episode.start > period.from ? episode.start : period.from
    const to = end < last ? end : last
    if (from > to) continue
    spans.push([from, to])
    if (episode.start >= period.from) started += 1
    if (episode.end === null) open += 1
  }

  spans.sort(([a], [b]) => a.localeCompare(b))
  let days = 0
  let current: [DateStr, DateStr] | null = null
  for (const [from, to] of spans) {
    if (current !== null && from <= current[1]) {
      if (to > current[1]) current[1] = to
      continue
    }
    if (current !== null) days += daysBetween(current[0], current[1]) + 1
    current = [from, to]
  }
  if (current !== null) days += daysBetween(current[0], current[1]) + 1

  return { days, episodes: spans.length, started, open }
}

/** Что правят у эпизода форма и кнопки. */
export type EpisodeFields = Pick<Episode, 'title' | 'source' | 'start' | 'end' | 'symptoms' | 'note'>

/**
 * Эпизод после правки. В `fields` — только изменённое: кнопка «Выздоровел»
 * присылает один `end`, и заметка остаётся. Стёртая заметка приходит пустой
 * строкой, и тогда поля в записи нет совсем. Не `editedMeasure`: тому форма
 * присылает все поля, и отсутствующее там значит «стёрто».
 */
export function editedEpisode(current: Episode, fields: Partial<EpisodeFields>): Episode {
  const next: Episode = { ...current, ...fields }
  if ('note' in fields && !fields.note) delete next.note
  return next
}

// ─── Измерения ─────────────────────────────────────────────────────────────

export type Point = {
  date: DateStr
  value: number
  /** Второе значение: диастолическое давление. */
  value2?: number
}

export type Series = {
  metric: string
  /** Точки по возрастанию даты. Повтор за один день — последняя правка. */
  points: Point[]
  min: number
  max: number
  first: Point
  last: Point
  /** Насколько ушло от первой точки к последней. */
  delta: number
}

/** Какие метрики вообще заведены. Для выбора на экране. */
export function metricsOf(measures: Measure[]): string[] {
  const names = new Set<string>()
  for (const measure of measures) {
    if (!measure.deleted && measure.metric.trim()) names.add(measure.metric)
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'ru'))
}

/**
 * Ряд одной метрики.
 *
 * Два измерения за один день схлопываются в одно — побеждает то, которое
 * правили позже. Взвешиваться дважды за день нормально, но на графике это
 * вертикальный отрезок, а в дельте — шум.
 *
 * Null, когда точек нет вовсе: пустой ряд нечем рисовать, и вызывающему
 * нужно показать не пустой график, а объяснение.
 */
export function series(measures: Measure[], metric: string): Series | null {
  const byDay = new Map<DateStr, Measure>()

  for (const measure of measures) {
    if (measure.deleted || measure.metric !== metric) continue
    if (!isDateStr(measure.date) || !Number.isFinite(measure.value)) continue
    const kept = byDay.get(measure.date)
    if (!kept || measure.updatedAt > kept.updatedAt) byDay.set(measure.date, measure)
  }

  const points: Point[] = [...byDay.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((measure) => ({
      date: measure.date,
      value: measure.value,
      ...(measure.value2 === undefined ? {} : { value2: measure.value2 }),
    }))

  const first = points[0]
  const last = points.at(-1)
  if (!first || !last) return null

  const values = points.map((point) => point.value)
  return {
    metric,
    points,
    min: Math.min(...values),
    max: Math.max(...values),
    first,
    last,
    delta: Math.round((last.value - first.value) * 100) / 100,
  }
}

/** Что правит форма измерения. */
export type MeasureFields = Pick<Measure, 'metric' | 'date' | 'value' | 'value2' | 'note'>

/**
 * Измерение после правки. Поля формы заменяются целиком, а не
 * накладываются: стёртые в форме второе значение и заметка должны
 * пропасть, а `{ ...current, ...fields }` оставил бы прежние. Id и всё,
 * чего форма не знает, остаются — запись та же, и синхронизация везёт
 * её правкой, а не новой.
 */
export function editedMeasure(current: Measure, fields: MeasureFields): Measure {
  const kept: Measure = { ...current }
  delete kept.value2
  delete kept.note
  return { ...kept, ...fields }
}

// ─── Тренировки ────────────────────────────────────────────────────────────

export type ActivityTotal = {
  /** Id тега активности. */
  activity: string
  sessions: number
  minutes: number
  km: number
}

function positive(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/**
 * Тренировки по видам, чаще сверху.
 *
 * Длительность и дистанция необязательны в модели: пробежка бывает без
 * секундомера, а зарядка без километров. Отсутствующее считается нулём,
 * но сама тренировка в счёт идёт — иначе выйдет, что её не было.
 */
export function activityTotals(sessions: Session[], period: Period = {}): ActivityTotal[] {
  const totals = new Map<string, ActivityTotal>()

  for (const session of sessions) {
    if (session.deleted || !isDateStr(session.date)) continue
    if (period.from !== undefined && session.date < period.from) continue
    if (period.to !== undefined && session.date > period.to) continue

    const current = totals.get(session.activity) ?? {
      activity: session.activity,
      sessions: 0,
      minutes: 0,
      km: 0,
    }
    current.sessions += 1
    current.minutes += positive(session.durationMin)
    current.km = Math.round((current.km + positive(session.distanceKm)) * 100) / 100
    totals.set(session.activity, current)
  }

  return [...totals.values()].sort(
    (a, b) => b.sessions - a.sessions || a.activity.localeCompare(b.activity),
  )
}

export type TrainingTotals = {
  /** Тренировок в промежутке — всех, с минутами и без. */
  count: number
  minutes: number
  /** У скольких длительность указана: остальные в `minutes` не вошли. */
  withMinutes: number
  km: number
  /** У скольких указана дистанция. */
  withKm: number
}

/**
 * Тренировки за промежуток одним итогом, с основанием (Р-90).
 *
 * У `activityTotals` минуты и километры без основания: пробежка без
 * секундомера там — ноль минут, и «40 минут за неделю» не отличить от
 * «40 минут у одной из пяти». Здесь рядом с суммой — сколько тренировок
 * в неё вошло. Виды не различаются: итог один на все.
 */
export function trainingTotals(sessions: Session[], period: DayPeriod): TrainingTotals {
  const totals: TrainingTotals = { count: 0, minutes: 0, withMinutes: 0, km: 0, withKm: 0 }

  for (const session of sessions) {
    if (session.deleted || !inDayPeriod(session.date, period)) continue
    totals.count += 1
    const minutes = positive(session.durationMin)
    if (minutes > 0) {
      totals.minutes += minutes
      totals.withMinutes += 1
    }
    const km = positive(session.distanceKm)
    if (km > 0) {
      totals.km = Math.round((totals.km + km) * 100) / 100
      totals.withKm += 1
    }
  }

  return totals
}

/** Что правит форма тренировки. */
export type SessionFields = Pick<Session, 'activity' | 'date' | 'durationMin' | 'distanceKm' | 'note'>

/**
 * Тренировка после правки — как `editedMeasure`: стёртые минуты, километры
 * и заметка пропадают, ссылки и id остаются.
 */
export function editedSession(current: Session, fields: SessionFields): Session {
  const kept: Session = { ...current }
  delete kept.durationMin
  delete kept.distanceKm
  delete kept.note
  return { ...kept, ...fields }
}

// ─── Последние записи ──────────────────────────────────────────────────────

/** Сколько последних измерений метрики и тренировок видно списком. */
export const RECENT_LIMIT = 10

/**
 * Последние записи — новые сверху, не больше `RECENT_LIMIT`, — и та,
 * к которой пришли из ленты (Р-97). Цель среди последних — `apart` пуст:
 * она откроется на своём месте. Старше — `apart`, её показывают над
 * списком: иначе к ней не попасть вовсе. Цели нет среди `rows` (удалена,
 * другая метрика) — тоже пуст.
 *
 * `opened` — запись с открытой правкой, какой её открыли. Она стоит на прежнем
 * месте, даже если в другом окне её передвинули, удалили или вытеснили новыми
 * (Р-128): уйди строка — ушло бы и набранное в ней.
 */
export function recentWithFocus<T extends { id: string; date: string }>(
  rows: readonly T[],
  focusId: string | null,
  opened: T | null = null,
): { recent: T[]; apart: T | null } {
  const all = rows.map((row) => (row.id === opened?.id ? opened : row))
  if (opened !== null && !all.includes(opened)) all.push(opened)
  const recent = [...all].sort((a, b) => b.date.localeCompare(a.date)).slice(0, RECENT_LIMIT)
  const missing = (id: string) => !recent.some((row) => row.id === id)

  const apart = focusId !== null && missing(focusId) ? (all.find((row) => row.id === focusId) ?? null) : null
  if (opened !== null && opened.id !== apart?.id && missing(opened.id)) recent.push(opened)
  return { recent, apart }
}

// ─── Теги симптомов ────────────────────────────────────────────────────────

/**
 * Симптомы в порядке «недавно использованные первыми».
 *
 * Это замена шаблонам быстрого ввода (Р-39): у болезней симптомы повторяются,
 * и то, чем болел в прошлый раз, почти всегда есть в списке. Порядок по
 * алфавиту заставлял бы искать «горло» между «головной болью» и «жаром»
 * при каждом вводе.
 *
 * Ни разу не использованные идут следом по алфавиту — они не мусор,
 * их просто ещё не с чем сравнивать.
 */
export function recentSymptoms(episodes: Episode[], tagIds: string[]): string[] {
  const lastUsed = new Map<string, string>()

  for (const episode of liveEpisodes(episodes)) {
    for (const tagId of episode.symptoms) {
      const known = lastUsed.get(tagId)
      if (known === undefined || episode.start > known) lastUsed.set(tagId, episode.start)
    }
  }

  return [...tagIds].sort((a, b) => {
    const usedA = lastUsed.get(a)
    const usedB = lastUsed.get(b)
    if (usedA !== undefined && usedB !== undefined) return usedB.localeCompare(usedA)
    if (usedA !== undefined) return -1
    if (usedB !== undefined) return 1
    return 0
  })
}
