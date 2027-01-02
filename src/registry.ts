/**
 * Реестр видов событий (Р-48).
 *
 * Таблица, а не механизм: на каждый вид события — подпись, строки ленты
 * и раздел выгрузки в markdown. Сами функции живут в модулях
 * (`modules/<имя>/feed.ts`), здесь они только сведены вместе.
 *
 * Ключ — вид события, а не модуль: лента и выгрузка работают с событиями,
 * а у здоровья их три вида. Тип `{ [K in EventKind]: … }` проверяется
 * компилятором на полноту — новый вид в модели не соберётся, пока здесь
 * нет его строки. Та же манера, что `places` в `app/config.ts`.
 *
 * Чего здесь нет намеренно: маршрутов, вкладок и блоков «Сейчас». Порядок
 * на «Сейчас» — продуктовое решение, из списка он не выводится.
 *
 * Это одно из немногих мест, которые знают все модули разом, — вместе
 * с `app.tsx`, `notify.ts` и `screens/`. Модули друг про друга не знают.
 */

import type { Snapshot } from './shared/core/db.ts'
import { formatDate, formatPeriod, type DateStr, type Period } from './shared/core/dates.ts'
import type { FeedItem } from './shared/core/feed.ts'
import {
  mergeResults,
  type ImportContext,
  type ImportPlan,
  type ImportSpec,
} from './shared/core/importing.ts'
import { importing } from './app/core.ts'
import { DEFAULT_CURRENCY } from './app/currency.ts'
import type { EventKind, StoreRecord } from './app/model.ts'
import { contentFeed, contentMarkdown } from './modules/content/feed.ts'
import { contentImportSpec, importContent } from './modules/content/import.ts'
import { cycleFeed, cycleMarkdown } from './modules/cycles/feed.ts'
import { cycleImportSpec, importCycles } from './modules/cycles/import.ts'
import {
  episodeFeed,
  episodeMarkdown,
  measureFeed,
  measureMarkdown,
  sessionFeed,
  sessionMarkdown,
} from './modules/health/feed.ts'
import {
  episodeImportSpec,
  importEpisodes,
  importMeasures,
  importSessions,
  measureImportSpec,
  sessionImportSpec,
} from './modules/health/import.ts'

/**
 * Все синхронизируемые хранилища, вместе с надгробиями. Надгробия нужны
 * справочникам: у отметки удалённой позиции должно остаться имя. Сами
 * события без надгробий отбирают модули.
 */
export type Data = Snapshot<StoreRecord>['data']

type KindEntry = {
  /** Подпись чипа в ленте и строки вида. */
  label: string
  /** `currency` — знак, с которым пишутся суммы (Р-135). */
  feed: (data: Data, day: DateStr, currency: string) => FeedItem[]
  /**
   * Раздел выгрузки. С периодом вид отбирает свои записи по своей дате
   * (как Р-79 «Делу Время», Р-34 «Трапезы»); `null` — всё время.
   */
  markdown: (data: Data, day: DateStr, period: Period | null, currency: string) => string
  /** Раздел импорта записей (Р-60): описание для промпта и разбор. */
  import: {
    spec: (currency: string) => ImportSpec
    run: (raw: unknown, data: Data, ctx: ImportContext) => ImportPlan<StoreRecord>
  }
}

export const KINDS: { readonly [K in EventKind]: KindEntry } = {
  cycle: {
    label: 'Циклы',
    feed: (data, _day, currency) => cycleFeed(data.items, data.cycleEvents, currency),
    markdown: (data, day, period, currency) =>
      cycleMarkdown(data.items, data.cycleEvents, day, data.categories, currency, period),
    import: { spec: cycleImportSpec, run: importCycles },
  },
  episode: {
    label: 'Болезни',
    feed: (data, day) => episodeFeed(data.episodes, data.tags, day),
    markdown: (data, day, period) => episodeMarkdown(data.episodes, data.tags, day, period),
    import: { spec: () => episodeImportSpec, run: importEpisodes },
  },
  measure: {
    label: 'Измерения',
    feed: (data) => measureFeed(data.measures),
    markdown: (data, _day, period) => measureMarkdown(data.measures, period),
    import: { spec: () => measureImportSpec, run: importMeasures },
  },
  session: {
    label: 'Тренировки',
    feed: (data) => sessionFeed(data.sessions, data.tags),
    markdown: (data, _day, period) => sessionMarkdown(data.sessions, data.tags, period),
    import: { spec: () => sessionImportSpec, run: importSessions },
  },
  content: {
    label: 'Контент',
    feed: (data) => contentFeed(data.content),
    markdown: (data, day, period) => contentMarkdown(data.content, day, period),
    import: { spec: () => contentImportSpec, run: importContent },
  },
}

/**
 * Подпись вида строки ленты. Вид у ядра — строка (Я-03 «FamilyCore»):
 * незнакомый подписывается как есть.
 */
export function kindLabel(kind: string): string {
  return kind in KINDS ? KINDS[kind as EventKind].label : kind
}

/** Порядок видов на экране и в выгрузке — порядок строк таблицы. */
export const KIND_ORDER = Object.keys(KINDS) as EventKind[]

/** Все строки ленты, без порядка: порядок — дело `shared/core/feed.ts`. */
export function feedItems(data: Data, day: DateStr, currency: string): FeedItem[] {
  return KIND_ORDER.flatMap((kind) => KINDS[kind].feed(data, day, currency))
}

/**
 * Что вспоминает «В этот день» и в каком порядке (Р-116): контент первым.
 * Отметок циклов нет — когда было в прошлый раз, сказано у самой позиции.
 */
export const MEMORY_ORDER: readonly EventKind[] = ['content', 'episode', 'measure', 'session']

/**
 * Строки «В этот день»: лента без циклов и без «к просмотру» — день, когда
 * запись попала в список, вспоминать нечего. Список отсеивается по статусу
 * записи, до ленты: в строке от него осталась бы только подпись.
 */
export function memories(data: Data, day: DateStr, currency: string): FeedItem[] {
  const started: Data = { ...data, content: data.content.filter((entry) => entry.status !== 'planned') }
  return MEMORY_ORDER.flatMap((kind) => KINDS[kind].feed(started, day, currency))
}

/**
 * Выгрузка в markdown одним файлом: раздел на вид события.
 *
 * Читать глазами, а не переносить: обратно файл не загружается (Р-11),
 * для переноса — слепок JSON из тех же «Настроек».
 *
 * С периодом — только записи за него («Спросить ИИ», Я-50 «FamilyCore»),
 * и он назван в шапке. Без периода текст прежний, до буквы.
 */
export function markdownExport(
  data: Data,
  day: DateStr,
  /** Знак, с которым пишутся суммы (Р-135). */
  currency: string,
  /** Какие разделы выгружать (Р-61). Порядок всё равно — порядок таблицы. */
  kinds: readonly EventKind[] = KIND_ORDER,
  period: Period | null = null,
): string {
  const lines = [
    '# Дневники',
    '',
    `Выгрузка от ${formatDate(day)}. Для чтения: обратно в приложение этот файл не загружается,`,
    'для переноса данных есть выгрузка в JSON.',
  ]
  if (period !== null) {
    lines.push(
      '',
      `Период: ${formatPeriod(period)}. Записи с неразобранной датой — только в выгрузке за всё время.`,
    )
  }
  const head = lines.join('\n')
  const sections = KIND_ORDER.filter((kind) => kinds.includes(kind)).map((kind) =>
    KINDS[kind].markdown(data, day, period, currency),
  )
  return `${[head, ...sections].join('\n\n')}\n`
}

/**
 * План импорта записей (Р-60): что добавится, что уже есть, что не
 * разобрано. В базу не пишет — сначала сводка, запись только по кнопке.
 * Кидает, если файл не тот вовсе.
 */
export function planImport(text: string, data: Data, ctx: ImportContext): ImportPlan<StoreRecord> {
  const sections = importing.readImportFile(text)
  // От валюты в описании раздела зависят слова, а не имя.
  const bySection = new Map(
    KIND_ORDER.map((kind) => [KINDS[kind].import.spec(DEFAULT_CURRENCY).section, KINDS[kind].import]),
  )

  const results = Object.entries(sections).map(([section, raw]): ImportPlan<StoreRecord> => {
    const entry = bySection.get(section)
    if (entry) return entry.run(raw, data, ctx)
    return {
      writes: {},
      added: [],
      skipped: 0,
      issues: [{ section, title: `раздел «${section}»`, reason: 'такого раздела нет — пропущен целиком' }],
    }
  })
  return mergeResults(results)
}

/** Промпт для ИИ — из описаний всех разделов, в порядке таблицы. */
export function importPrompt(day: DateStr, currency: string): string {
  return importing.buildPrompt(
    KIND_ORDER.map((kind) => KINDS[kind].import.spec(currency)),
    day,
  )
}
