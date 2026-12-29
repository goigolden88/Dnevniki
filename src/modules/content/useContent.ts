/**
 * Данные модуля контента: чтение из `db`, правки.
 *
 * Устроен так же, как `useCycles` и `useHealth`: расчёт живёт в
 * `content.ts`, хранилище за `db`, здесь только связывание и
 * оптимистичные правки. Экран получает список и не знает про `db` вовсе.
 *
 * Хранилище одно, и грузится оно целиком: записей контента за год
 * набегает под сотню, выборка по индексу окупится нескоро.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { db } from '../../app/core.ts'
import { editFresh, showAndWrite } from '../../app/fresh.ts'
import { nowIso, today } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { ulid } from '../../shared/core/id.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { GONE_NOTE } from '../../ui/notes.ts'
import type { ContentEntry } from '../../app/model.ts'
import {
  editedEntry,
  finishPatch,
  placedEntries,
  reopenPatch,
  returnedEntry,
  startPatch,
  type BeforeTap,
} from './content.ts'
import { datesFor, linkOf, withLink, type Known } from './found.ts'
import { withRelease, type Dates, type Release } from './release.ts'
import { foundDates, useFound, useFoundRead } from './useFound.ts'

export type Status = 'loading' | 'ready' | 'failed'

/** Что задаётся при заведении записи. */
export type EntryDraft = {
  type: ContentEntry['type']
  title: string
  titleOrig?: string
  /** `YYYY-MM-DD` или `YYYY-MM` (Р-25). null — ещё не начато. */
  start: string | null
  end: string | null
  status: ContentEntry['status']
  score: number | null
  comment?: string
}

export type Content = {
  status: Status
  error: string
  /** Живые записи как есть. Выборки и сортировку делает `content.ts`. */
  entries: ContentEntry[]
  /** Они же для списков карточек: правимые — какими были при открытии формы. */
  placed: ContentEntry[]
  /**
   * Открылась форма: держать карточку на месте. `form` — это «Правка»: держать
   * и удалённую в другом окне (Р-128). Возвращает «отпустить».
   */
  pin: (entry: ContentEntry, form: boolean) => () => void
  entryOf: (id: string) => ContentEntry | null
  /** Из формы: сбой записи — исключением, форма показывает его под собой. */
  addEntry: (draft: EntryDraft) => Promise<ContentEntry>
  /**
   * Из формы, как `addEntry`. В правке — только изменённое; стёртый текст — пустой
   * строкой. Ответ `gone` — запись удалили, не записано ничего; `revive` — вернуть её
   * с правкой, только по ответу человека (Р-128).
   */
  updateEntry: (id: string, patch: Partial<EntryDraft>, revive?: boolean) => Promise<Edited<ContentEntry>>
  /** Когда выходит (Р-109): пишется только это поле, null — убрать. Сбой — исключением. */
  setRelease: (id: string, release: Release | null) => Promise<void>
  /** Найденные даты привязанных записей — для `releaseState` и остального расчёта (Р-111). */
  dates: Dates
  /** Прочитаны ли они с устройства: до того `dates` — только введённое руками. */
  datesRead: boolean
  /** Что база сказала о привязанном сериале. Undefined — не привязан или ещё не ответила. */
  knownOf: (entry: ContentEntry) => Known | undefined
  /** Привязать к сериалу базы (Р-111), null — отвязать: пишется только связь. Сбой — исключением. */
  setLink: (id: string, show: string | null) => Promise<void>
  removeEntry: (id: string) => Promise<void>
  /** Начать смотреть: статус `active` и начало — сегодня, если его ещё нет (Р-107). */
  startEntry: (id: string) => Promise<void>
  /**
   * Досмотрел: окончание — сегодня, кроме зависшей в «смотрю» (Р-103).
   * «Посмотрел» у фильма из «к просмотру» — она же: и начало — сегодня (Р-131).
   * Оценка ставится следом, `rateEntry`: в момент нажатия её ещё нет.
   */
  finishEntry: (id: string) => Promise<void>
  /** Бросил, сегодня (Р-103). Это результат, а не пауза (Р-42). */
  dropEntry: (id: string) => Promise<void>
  /** «Отменить» после «Досмотрел», «Посмотрел» и «Бросил» (Р-104, Р-131); `before` — запись до тапа. */
  reopenEntry: (id: string, before: BeforeTap) => Promise<void>
  /** Оценка из ряда кнопок (Р-107): пишется только она. Null — убрать. */
  rateEntry: (id: string, score: ContentEntry['score']) => Promise<void>
  /**
   * «Ещё смотрю» (Р-58) и «Жду» в разборе (Р-112): правка без изменений.
   * Сдвигает `updatedAt`, и отсчёт до вопроса начинается заново — на всех
   * устройствах, потому что правка уезжает синхронизацией.
   */
  touchEntry: (id: string) => Promise<void>
  /** «Вернуть» в разборе (Р-112): `before` — запись до ответа, удалённая возвращается целиком. */
  returnEntry: (before: ContentEntry) => Promise<void>
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Месяц по умолчанию для новой записи.
 *
 * Месяц, а не день: во всех 72 записях, перенесённых из Obsidian, дня нет
 * вовсе — дневник вёлся помесячно. Точность до дня доступна в форме
 * отдельно, но навязывать её значит записывать выдумку фактом (Р-25).
 * Только для формы: «Начал» нажимают в тот самый день, и пишет он день.
 */
export function currentMonth(): string {
  return today().slice(0, 7)
}

export function useContent(): Content {
  const [entries, setEntries] = useState<ContentEntry[]>([])
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')

  // День экрана, как в `useCycles`: в полночь и по возврату из фона списки
  // перерисовываются, и «новая серия завтра» сама становится «сегодня».
  useToday()

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        await db.ready()
        const loaded = await db.getAll('content')
        if (cancelled) return
        setEntries(loaded)
        setStatus('ready')
      } catch (failure) {
        if (!cancelled) {
          setError(describe(failure))
          setStatus('failed')
        }
      }
    }

    void load()

    // Чужие записи и загруженные из файла приезжают прямо в базу, мимо этого
    // состояния: без перечитывания запись, заведённая на телефоне, появилась бы
    // здесь только после перезапуска приложения. Своя правка (`local`) тут уже есть.
    const unsubscribe = db.onChange((event) => {
      if (event.origin !== 'local' && event.store === 'content') void load()
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  /**
   * Сначала состояние, потом база: правка должна отзываться в том же кадре.
   *
   * Сбой откатывает состояние и уходит наверх: запись из формы показывает
   * его под формой и не закрывает её (Р-60 «Злотых», Я-49 ядра).
   */
  const commit = useCallback(
    async <T>(optimistic: () => void, revert: () => void, write: () => Promise<T>) => {
      try {
        optimistic()
        const result = await write()
        setError('')
        return result
      } catch (failure) {
        revert()
        throw failure
      }
    },
    [],
  )

  /** `commit` без формы: сбой — строкой сверху экрана. */
  const apply = useCallback(
    async <T>(optimistic: () => void, revert: () => void, write: () => Promise<T>) => {
      try {
        return await commit(optimistic, revert, write)
      } catch (failure) {
        setError(describe(failure))
        return null
      }
    },
    [commit],
  )

  const live = useMemo(() => entries.filter((entry) => !entry.deleted), [entries])

  const found = useFound()
  const datesRead = useFoundRead()
  const dates = useMemo(() => datesFor(live, found), [live, found])
  const knownOf = useCallback((entry: ContentEntry) => found[linkOf(entry) ?? ''], [found])

  /**
   * Открытые формы, по одной на карточку, а не на запись: та же запись бывает
   * открыта и в «Записях», и в поиске поверх них (Р-133) — закрыли одну форму,
   * другая держит место дальше. `form` — это «Правка»: такая карточка стоит
   * и удалённой.
   */
  const [pins, setPins] = useState<readonly { entry: ContentEntry; form: boolean }[]>([])
  const placed = useMemo(() => {
    // Место — по той форме, что открыта раньше.
    const pinned = new Map([...pins].reverse().map(({ entry }) => [entry.id, entry] as const))
    const forms = new Set(pins.filter(({ form }) => form).map(({ entry }) => entry.id))
    return placedEntries(live, pinned, forms)
  }, [live, pins])

  const pin = useCallback((entry: ContentEntry, form: boolean) => {
    const own = { entry, form }
    setPins((all) => [...all, own])
    return () => setPins((all) => all.filter((each) => each !== own))
  }, [])

  const entryOf = useCallback(
    (id: string) => live.find((entry) => entry.id === id) ?? null,
    [live],
  )

  const addEntry = useCallback(
    async (draft: EntryDraft) => {
      const previous = entries
      const entry: ContentEntry = { id: ulid(), updatedAt: nowIso(), ...draft }
      const saved = await commit(
        () => setEntries([...previous, entry]),
        () => setEntries(previous),
        () => db.put('content', entry),
      )
      setEntries((all) => all.map((each) => (each.id === saved.id ? saved : each)))
      return saved
    },
    [entries, commit],
  )

  /**
   * Общий путь правки: и формы, и кнопок. Пишется поверх того, что лежит
   * в базе, — `change` получает запись оттуда, а не с экрана (Р-128).
   */
  const saveEntry = useCallback(
    async (
      id: string,
      change: (current: ContentEntry) => ContentEntry,
      options: { touch?: boolean; revive?: boolean } = {},
    ) => showAndWrite(commit, setEntries, id, change, () => editFresh('content', id, change, options)),
    [commit],
  )

  const updateEntry = useCallback(
    async (id: string, patch: Partial<EntryDraft>, revive = false) =>
      saveEntry(id, (current) => editedEntry(current, patch), { revive }),
    [saveEntry],
  )

  /**
   * Правка внутри карточки. Записи нет — нет на экране и карточки с её строкой
   * сбоя: об этом скажет строка сверху.
   */
  const saveInCard = useCallback(
    async (
      id: string,
      change: (current: ContentEntry) => ContentEntry,
      options: { touch?: boolean } = {},
    ) => {
      const { kind } = await saveEntry(id, change, options)
      if (kind === 'gone') setError(GONE_NOTE)
      return kind !== 'gone'
    },
    [saveEntry],
  )

  const setRelease = useCallback(
    async (id: string, release: Release | null) => {
      await saveInCard(id, (current) => withRelease(current, release))
    },
    [saveInCard],
  )

  const setLink = useCallback(
    async (id: string, show: string | null) => {
      const saved = await saveInCard(id, (current) => withLink(current, show))
      if (saved && show !== null) void foundDates.refresh()
    },
    [saveInCard],
  )

  /** Правка кнопкой, а не из формы: сбой и «записи нет» — строкой сверху экрана. */
  const tapEntry = useCallback(
    async (
      id: string,
      patchOf: (current: ContentEntry) => Partial<EntryDraft>,
      options: { touch?: boolean } = {},
    ) => {
      try {
        await saveInCard(id, (current) => editedEntry(current, patchOf(current)), options)
      } catch (failure) {
        setError(describe(failure))
      }
    },
    [saveInCard],
  )

  const removeEntry = useCallback(
    async (id: string) => {
      const previous = entries
      await apply(
        () =>
          setEntries(previous.map((each) => (each.id === id ? { ...each, deleted: true } : each))),
        () => setEntries(previous),
        () => db.remove('content', id),
      )
    },
    [entries, apply],
  )

  // День — и у «Начал», и у «Досмотрел» — берётся в момент тапа, а не
  // отрисовки: экран мог простоять открытым через полночь.
  const startEntry = useCallback(
    async (id: string) => {
      const day = today()
      await tapEntry(id, (current) => startPatch(current, day))
    },
    [tapEntry],
  )

  const closeEntry = useCallback(
    async (id: string, status: 'done' | 'dropped') => {
      const day = today()
      await tapEntry(id, (current) => finishPatch(current, status, day, dates))
    },
    [dates, tapEntry],
  )

  const finishEntry = useCallback(async (id: string) => closeEntry(id, 'done'), [closeEntry])

  const dropEntry = useCallback(async (id: string) => closeEntry(id, 'dropped'), [closeEntry])

  const reopenEntry = useCallback(
    async (id: string, before: BeforeTap) => tapEntry(id, (current) => reopenPatch(before, current)),
    [tapEntry],
  )

  const rateEntry = useCallback(
    async (id: string, score: ContentEntry['score']) => tapEntry(id, () => ({ score })),
    [tapEntry],
  )

  // Менять здесь нечего, нужно само время: без `touch` база такое не пишет,
  // и отсчёт до «Ещё смотришь?» не начался бы заново.
  const touchEntry = useCallback(
    async (id: string) => tapEntry(id, () => ({}), { touch: true }),
    [tapEntry],
  )

  // Обычная запись поверх надгробия: время у неё позже, и на всех
  // устройствах побеждает она (Р-07).
  const returnEntry = useCallback(
    async (before: ContentEntry) => {
      const previous = entries
      const now = previous.find((each) => each.id === before.id && !each.deleted) ?? null
      const back: ContentEntry = { ...returnedEntry(before, now), updatedAt: nowIso() }
      const saved = await apply(
        () => setEntries([...previous.filter((each) => each.id !== back.id), back]),
        () => setEntries(previous),
        () => db.put('content', back),
      )
      if (saved) setEntries((all) => all.map((each) => (each.id === saved.id ? saved : each)))
    },
    [entries, apply],
  )

  return {
    status,
    error,
    entries: live,
    placed,
    pin,
    entryOf,
    addEntry,
    updateEntry,
    setRelease,
    dates,
    datesRead,
    knownOf,
    setLink,
    removeEntry,
    startEntry,
    finishEntry,
    dropEntry,
    reopenEntry,
    rateEntry,
    touchEntry,
    returnEntry,
  }
}
