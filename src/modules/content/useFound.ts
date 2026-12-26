/**
 * Найденные даты приложения (Р-111): собранные на своей базе и своей сети.
 *
 * Расчёт и обновление — `found.ts`, запросы — `tvmaze.ts`; здесь только
 * связывание. Открывает их `app.tsx`, показывает `useContent`.
 */

import { useSyncExternalStore } from 'react'
import { db } from '../../app/core.ts'
import { createFound, type Found } from './found.ts'
import { createTvmaze, type Answer, type Show } from './tvmaze.ts'

const tvmaze = createTvmaze()

export const foundDates = createFound({
  settings: db.settings,
  entries: () => db.getAll('content'),
  tvmaze,
  demo: db.demo,
})

/** Можно ли искать. В демо — нет: ни одного запроса. */
export const CAN_SEARCH = !db.demo

export function searchShows(query: string): Promise<Answer<Show[]>> {
  return tvmaze.search(query)
}

/**
 * Держать даты свежими, пока приложение открыто: при запуске, по возврату из
 * фона — установленное приложение неделями не перезапускается — и когда
 * записи пришли мимо экрана: синхронизацией или из файла. Лишних запросов это
 * не даёт: чаще положенного о сериале не спрашивают.
 */
export function startFound(): () => void {
  function onVisible(): void {
    if (document.visibilityState === 'visible') void foundDates.open()
  }
  document.addEventListener('visibilitychange', onVisible)
  const unsubscribe = db.onChange((event) => {
    if (event.origin !== 'local' && event.store === 'content') void foundDates.refresh()
  })
  void foundDates.open()
  return () => {
    document.removeEventListener('visibilitychange', onVisible)
    unsubscribe()
  }
}

export function useFound(): Found {
  return useSyncExternalStore(foundDates.subscribe, foundDates.current)
}

/** Прочитаны ли найденные даты с устройства. */
export function useFoundRead(): boolean {
  return useSyncExternalStore(foundDates.subscribe, foundDates.isRead)
}
