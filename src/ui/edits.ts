/**
 * Что человек поменял в форме правки.
 *
 * Форма помнит не копию записи, а только свои правки: поле без правки
 * показывает запись как она есть сейчас. Иначе «Сохранить» возвращал бы
 * всё, что тем временем поменяла кнопка рядом или синхронизация.
 *
 * Чистые функции, хук — в `useEdits.ts`. Лежит в `ui`, потому что нужно
 * всем модулям; про сами модули не знает.
 */

function keysOf<T extends object>(value: T): (keyof T)[] {
  return Object.keys(value) as (keyof T)[]
}

/** Одно ли это значение поля. Список — это набор: порядок не в счёт. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.every((each) => b.includes(each)) && b.every((each) => a.includes(each))
  }
  return Object.is(a, b)
}

/**
 * Правки после ввода. Вернул полю то, что и так в записи, — правки нет:
 * дальше поле снова идёт за записью.
 */
export function withEdit<T extends object>(
  record: T,
  edits: Partial<T>,
  change: Partial<T>,
): Partial<T> {
  const next = { ...edits, ...change }
  for (const key of keysOf(change)) {
    if (sameValue(next[key], record[key])) delete next[key]
  }
  return next
}

/**
 * Что записать: тронутые поля, которые правда отличаются от записи.
 *
 * `after` — значения формы, приведённые к записи (пробелы по краям, числа).
 * Нетронутое не сравнивается вовсе: приведение само поменяло бы запись,
 * в которой человек ничего не менял. Стёртый текст — пустая строка; как
 * его хранить, решает модуль.
 */
export function changedFields<T extends object>(
  record: T,
  after: T,
  touched: readonly (keyof T)[],
): Partial<T> {
  const changed: Partial<T> = {}
  for (const key of touched) {
    if (!sameValue(after[key], record[key])) changed[key] = after[key]
  }
  return changed
}

/** Правки после удачной записи: остаётся то, что набрали, пока она шла. */
export function unsavedEdits<T extends object>(now: Partial<T>, saved: Partial<T>): Partial<T> {
  const left = { ...now }
  for (const key of keysOf(saved)) {
    if (Object.is(left[key], saved[key])) delete left[key]
  }
  return left
}
