/**
 * Подписи «Недавно удалённого» (Я-54 «FamilyCore») — по хранилищам.
 * null — показывать незачем: такая запись уже есть живой.
 */

import type { DeletedRows } from './shared/core/deleted.ts'
import { formatDateLoose, today } from './shared/core/dates.ts'
import type { FeedItem } from './shared/core/feed.ts'
import { DEFAULT_CURRENCY } from './app/currency.ts'
import type { StoreRecord } from './app/model.ts'
import { contentFeed } from './modules/content/feed.ts'
import { sameName, templateState } from './modules/cycles/cycles.ts'
import { cycleFeed } from './modules/cycles/feed.ts'
import { templateLabel } from './modules/cycles/labels.ts'
import { episodeFeed, measureFeed, sessionFeed } from './modules/health/feed.ts'

/** Строка ленты той же записи, будь она жива. */
function line(kind: string, [row]: FeedItem[]): string | null {
  return row ? [`${kind}: ${row.title}`, row.date && formatDateLoose(row.date)].filter(Boolean).join(', ') : null
}

const alive = <T extends { deleted?: boolean }>(record: T): T => ({ ...record, deleted: false })

export const deletedRows: DeletedRows<StoreRecord> = {
  items: (item) => `Позиция циклов: ${item.name}`,
  categories: (category, data) =>
    data.categories.some((each) => !each.deleted && sameName(each.name, category.name))
      ? null
      : `Категория: ${category.name}`,
  tags: (tag, data) =>
    data.tags.some((each) => !each.deleted && each.scope === tag.scope && sameName(each.name, tag.name))
      ? null
      : `${tag.scope === 'symptom' ? 'Симптом' : 'Вид тренировки'}: ${tag.name}`,
  // Своё название у кнопки бывает редко — тогда она называется позициями (Р-49).
  templates: (template, data) =>
    ['Быстрая кнопка', templateLabel(templateState(template, data.items, []))].filter(Boolean).join(': '),
  cycleEvents: (event, data) =>
    data.cycleEvents.some((each) => !each.deleted && each.itemId === event.itemId && each.date === event.date)
      ? null
      : // Валюта любая: из строки ленты здесь только название и день, цены нет.
        line('Отметка', cycleFeed(data.items, [alive(event)], DEFAULT_CURRENCY)),
  episodes: (episode, data) => line('Болезнь', episodeFeed([alive(episode)], data.tags, today())),
  measures: (measure) => line('Измерение', measureFeed([alive(measure)])),
  sessions: (session, data) => line('Тренировка', sessionFeed([alive(session)], data.tags)),
  // «К просмотру» без читаемого дня добавления строки в ленте не имеет — вернуть её всё равно можно.
  content: (entry) => line('Контент', contentFeed([alive(entry)])) ?? `Контент: ${entry.title}`,
}
