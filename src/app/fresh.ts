/**
 * Правка поверх того, что лежит в базе, а не поверх того, что на экране (Р-128,
 * Я-68 «FamilyCore») — общее для хуков трёх модулей.
 *
 * Экран держит запись с прошлого чтения. Тем временем ту же запись могли
 * поправить или удалить в соседнем окне и на другом устройстве: собранная
 * из экрана, она вернула бы прежнее, а удалённую — разбудила бы.
 */

import { db } from './core.ts'
import type { StoreRecord, SyncedStore } from './model.ts'
import { nowIso } from '../shared/core/dates.ts'
import type { Edited } from '../shared/core/edited.ts'
import type { Base } from '../shared/core/model.ts'

/**
 * Записать одну правку: `change` получает запись, какая она сейчас.
 *
 * `touch` — сдвинуть время, даже если ничего не поменялось. `revive` — человек
 * ответил «вернуть»: правка ложится поверх того, что было в удалённой.
 */
export async function editFresh<S extends SyncedStore>(
  store: S,
  id: string,
  change: (fresh: StoreRecord[S]) => StoreRecord[S],
  { touch = false, revive = false }: { touch?: boolean; revive?: boolean } = {},
): Promise<Edited<StoreRecord[S]>> {
  if (revive) {
    const was = await db.get(store, id)
    if (was?.deleted) return db.putEdited(store, was, { ...change(was), deleted: undefined }, { revive })
  }
  const record = await db.update(store, id, change, { touch })
  return record === null ? { kind: 'gone', was: await db.get(store, id) } : { kind: 'saved', record }
}

/** Список экрана после записи: в нём то, что легло в базу, а удалённой нет. */
export function settled<T extends Base>(list: readonly T[], id: string, result: Edited<T>): T[] {
  if (result.kind === 'gone') return list.filter((each) => each.id !== id)
  const { record } = result
  if (!list.some((each) => each.id === id)) return [...list, record]
  return list.map((each) => (each.id === id ? record : each))
}

/** Сначала состояние, потом база; сбой — откат и исключение. Свой у каждого хука. */
type Commit = <T>(optimistic: () => void, revert: () => void, write: () => Promise<T>) => Promise<T>

/**
 * Показать правку в том же кадре, записать и показать записанное.
 *
 * Список меняется по одной записи, а не подменяется целиком: два тапа подряд
 * по разным записям иначе стирали бы на экране друг друга.
 */
export async function showAndWrite<T extends Base>(
  commit: Commit,
  setList: (next: (all: T[]) => T[]) => void,
  id: string,
  change: (shown: T) => T,
  write: () => Promise<Edited<T>>,
): Promise<Edited<T>> {
  let before: T | undefined
  const result = await commit(
    () =>
      setList((all) =>
        all.map((each) => {
          if (each.id !== id || each.deleted) return each
          before = each
          return { ...change(each), updatedAt: nowIso() }
        }),
      ),
    () => setList((all) => all.map((each) => (each.id === id ? (before ?? each) : each))),
    write,
  )
  setList((all) => settled(all, id, result))
  return result
}
