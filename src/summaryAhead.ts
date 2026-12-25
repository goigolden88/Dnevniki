/**
 * Планы вперёд для среза итогов (Р-124; Я-63 «FamilyCore»): сроки циклов
 * и введённые руками даты выхода — для «Линии» «Тотального Учёта».
 *
 * Сроки — готовые, из модулей: второго правила здесь нет. Прошедшее, дальнее
 * и лишнее отбрасывает ядро, оно же ставит порядок и длину названия.
 *
 * Чего здесь нет никогда: позиций о здоровье — ни строкой, ни счётом;
 * болезней, измерений и тренировок — функция их даже не получает; найденных
 * в сети дат — они у каждого устройства свои, и два телефона по очереди
 * переписывали бы файл друг за другом (Р-111, Я-16 «FamilyCore»).
 */

import { aboutHealth, stillAhead, type Ahead } from './shared/core/ahead.ts'
import type { DateStr } from './shared/core/dates.ts'
import type { ContentEntry, CycleEvent, CycleItem } from './app/model.ts'
import { releaseOf, releaseState } from './modules/content/release.ts'
import { cycleStates } from './modules/cycles/cycles.ts'

/** Записи, из которых бывают планы. Остальное срез сюда не передаёт. */
export type AheadData = {
  items: CycleItem[]
  cycleEvents: CycleEvent[]
  content: ContentEntry[]
}

/** О здоровье ли позиция: «Омепразол» выдаст категория «Лекарства» или группа. */
function isHealthItem({ name, cat, group }: CycleItem): boolean {
  return [name, cat, group ?? ''].some((text) => aboutHealth(text))
}

/** Сроки позиций: сегодня и позже, отложенная — днём, до которого отложена (Р-118). */
function cyclePlans(data: AheadData, day: DateStr): Ahead[] {
  return cycleStates(data.items, data.cycleEvents, day).flatMap(({ item, next }) =>
    next === null || !stillAhead(next, day) || isHealthItem(item)
      ? []
      : [{ key: `cycle.${item.id}`, name: item.name, when: next, link: `/cycle/${item.id}` }],
  )
}

/**
 * Когда выходит — по введённому руками; null — нечего сказать. У «к просмотру»
 * это сама введённая дата: посреди сезона, который копят, о сериях молчит
 * и «Сейчас» (Р-120). У «смотрю» — ближайшая серия.
 */
function releaseWhen(entry: ContentEntry, day: DateStr): Ahead['when'] | null {
  if (entry.deleted) return null
  if (entry.status === 'planned') {
    const release = releaseOf(entry)
    return release !== null && stillAhead(release.date, day) ? release.date : null
  }
  if (entry.status !== 'active') return null
  // Без третьего аргумента: им подаются найденные даты.
  const state = releaseState(entry, day)
  if (state?.kind === 'ahead') return state.date
  return state?.kind === 'month' ? state.month : null
}

/** Премьеры и серии. На здоровье не проверяются: «Доктор Хаус» — не приём у врача. */
function releasePlans(data: AheadData, day: DateStr): Ahead[] {
  return data.content.flatMap((entry) => {
    const when = releaseWhen(entry, day)
    return when === null ? [] : [{ key: `release.${entry.id}`, name: entry.title, when, link: '/content' }]
  })
}

/** Всё, что впереди у «Дневников», — в любом порядке. Нечего отдать — пусто. */
export function aheadPlans(data: AheadData, day: DateStr): Ahead[] {
  return [...cyclePlans(data, day), ...releasePlans(data, day)]
}
