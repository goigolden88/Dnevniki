/**
 * Валюта приложения (Р-135), собранная на своей базе. Правила — `currency.ts`.
 *
 * Открытые экраны меняют знак сразу: в этом окне — подпиской, в соседнем —
 * своим каналом. Канал базы (`dnevniki:changed`) говорит только о записях.
 */

import { useSyncExternalStore } from 'react'
import { config } from './config.ts'
import { db } from './core.ts'
import { createCurrency } from './currency.ts'

let neighbours: BroadcastChannel | undefined

export const currency = createCurrency(db.settings, () => neighbours?.postMessage(null))

/** До первого экрана: прочитать валюту и слушать соседние окна. */
export function startCurrency(): void {
  void currency.ready()
  if (neighbours || typeof BroadcastChannel === 'undefined') return
  neighbours = new BroadcastChannel(`${config.dbName}:currency`)
  neighbours.onmessage = () => void currency.reread()
}

export function useCurrency(): string {
  return useSyncExternalStore(currency.subscribe, currency.current)
}
