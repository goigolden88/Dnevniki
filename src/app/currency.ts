/**
 * Валюта цен — одна на всё приложение (Р-135): знак, с которым пишутся суммы.
 *
 * Это настройка устройства, ключ `currency` в `settings`: синхронизируемых
 * настроек у приложения нет, и ни в обмен, ни в файл-копию она не идёт. Цены
 * хранятся числами без знака, и смена валюты их не пересчитывает.
 *
 * Здесь правила и хранение, без React и без своей базы: `settings` приходит
 * аргументом, собирает всё `useCurrency.ts`. Как пишется сумма — дело
 * модуля, `cycles/labels.ts`.
 */

import type { KeyValue } from '../shared/core/db.ts'

/** Ключ в настройках устройства. Лежит на устройствах — не меняется. */
export const CURRENCY_KEY = 'currency'

/** Пока не выбрана другая. Знак зашит только в этом файле — сторож `currency.test.ts`. */
export const DEFAULT_CURRENCY = '₽'

/** Подсказки в «Настройках»: валюта — свободная строка, списком не ограничена. */
export const CURRENCY_HINTS: readonly string[] = [DEFAULT_CURRENCY, '€', '$', 'zł']

/** Длиннее — уже не знак валюты, а опечатка или вставленный текст. */
export const CURRENCY_MAX = 8

/**
 * Знак, буквы и точка: «€», «zł», «бел.руб». Цифр и пробелов нет: знак стоит
 * вплотную к числу, и при разборе «75» валюта «5» съела бы у цены последнюю цифру.
 */
const SIGN = /^[\p{L}\p{Sc}][\p{L}\p{M}\p{Sc}.]*$/u

/** Замечание под полем, из которого валюты не вышло. */
export const CURRENCY_NOTE = `Валюта — знак или буквы, например ${CURRENCY_HINTS.at(-1)}: без цифр и пробелов, не длиннее ${CURRENCY_MAX} знаков`

/** Валюта из поля ввода. Null — не валюта: пусто, длинно, есть цифры. */
export function cleanCurrency(input: string): string | null {
  const sign = input.trim()
  return sign.length <= CURRENCY_MAX && SIGN.test(sign) ? sign : null
}

/** Валюта по настройке устройства. Не записана или испорчена — умолчание: сумма без знака не остаётся. */
export function readCurrency(saved: unknown): string {
  return (typeof saved === 'string' ? cleanCurrency(saved) : null) ?? DEFAULT_CURRENCY
}

/** Рубль понятен при любой валюте: так цены вводили до выбора. */
const RUBLE = /(₽|руб\.?|р\.?)$/i

/** В знаке по `SIGN` служебные для выражения — только эти два. */
function literal(sign: string): string {
  return sign.replace(/[$.]/g, '\\$&')
}

/**
 * Цена без знака: своей валюты — с любой стороны от числа, рубля — справа.
 * Чужой знак остаётся, и число из такого ввода не выйдет: «700 $» при злотых —
 * не 700 злотых.
 */
export function withoutSign(price: string, currency: string): string {
  const bare = price.replace(/\s/g, '')
  const own = bare
    .replace(new RegExp(`^${literal(currency)}`, 'iu'), '')
    .replace(new RegExp(`${literal(currency.replace(/\.+$/, ''))}\\.?$`, 'iu'), '')
  return own.replace(RUBLE, '')
}

export type CurrencyStore = {
  /** Какая сейчас. До первого чтения — умолчание. */
  current: () => string
  subscribe: (listener: () => void) => () => void
  /** Прочитана ли с устройства. Сбой чтения — не ошибка экрана: остаётся прежняя. */
  ready: () => Promise<void>
  /** Перечитать: её поменяли в соседнем окне. */
  reread: () => Promise<void>
  /** Выбрать. false — не валюта, не записано ничего; сбой записи — исключением. */
  choose: (input: string) => Promise<boolean>
}

/** `tell` — сказать соседним окнам: о настройках устройства база сама не сообщает. */
export function createCurrency(settings: Pick<KeyValue, 'get' | 'set'>, tell: () => void = () => {}): CurrencyStore {
  const listeners = new Set<() => void>()
  let sign = DEFAULT_CURRENCY
  let first: Promise<void> | undefined

  function show(next: string): void {
    if (next === sign) return
    sign = next
    for (const listener of listeners) listener()
  }

  async function reread(): Promise<void> {
    try {
      show(readCurrency(await settings.get<unknown>(CURRENCY_KEY)))
    } catch {
      // База не открылась — об этом скажет экран, который читает из неё записи.
    }
  }

  return {
    current: () => sign,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    ready: () => (first ??= reread()),
    reread,
    async choose(input) {
      const next = cleanCurrency(input)
      if (next === null) return false
      await settings.set(CURRENCY_KEY, next)
      show(next)
      tell()
      return true
    },
  }
}
