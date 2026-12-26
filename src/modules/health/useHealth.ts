/**
 * Данные модуля здоровья: чтение из `db`, правки, теги.
 *
 * Устроен так же, как `useCycles`: расчёт живёт в `health.ts`, хранилище
 * за `db`, здесь только связывание и оптимистичные правки. Экран получает
 * готовые списки и не знает про `db` вовсе.
 *
 * Хранилищ здесь четыре против двух у циклов — эпизоды, измерения,
 * тренировки и общие теги, — но грузятся они так же целиком: записей
 * здоровья за год набегают сотни, и выборка по индексу окупится нескоро.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  editedEpisode,
  editedMeasure,
  editedSession,
  episodeStates,
  openEpisodes,
  renameMetricPlan,
  renameTagPlan,
  type EpisodeState,
} from './health.ts'
import { METRICS } from './labels.ts'
import { db } from '../../app/core.ts'
import { editFresh, settled, showAndWrite } from '../../app/fresh.ts'
import { nowIso, today, type DateStr } from '../../shared/core/dates.ts'
import { applyEdit, type Edited, type EditOptions } from '../../shared/core/edited.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Base } from '../../shared/core/model.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { GONE_NOTE } from '../../ui/notes.ts'
import type { Episode, Measure, Session, Tag } from '../../app/model.ts'

export type Status = 'loading' | 'ready' | 'failed'

/** Что задаётся при заведении эпизода. */
export type EpisodeDraft = {
  title: string
  source: Episode['source']
  start: DateStr
  end: string | null
  symptoms: string[]
  note?: string
}

export type MeasureDraft = {
  metric: string
  date: DateStr
  value: number
  value2?: number
  note?: string
}

export type SessionDraft = {
  activity: string
  date: DateStr
  durationMin?: number
  distanceKm?: number
  note?: string
}

/** Что отдаёт форма правки в строке списка. */
export type RowEdit<T, Draft> = {
  /** Запись на минуту, когда форму открыли, а не живая: иначе старое в полях сойдёт за правку. */
  opened: T
  draft: Draft
  /** Та же сборка из полей, которых не трогали: форма приводит их к своему виду сама. */
  untouched: Draft | undefined
  /** Человек согласился вернуть удалённую. */
  revive?: boolean
}

export type SessionEdit = RowEdit<Session, Omit<SessionDraft, 'activity'>> & {
  /** Вид словом; null — вида не меняли, и он остаётся каким лежит. */
  kind: string | null
}

/** Как правка ляжет на запись, которая сейчас на экране, — показать до ответа базы. */
function overlay<T extends Base>(opened: T, edited: T, options: EditOptions<T>): (shown: T) => T {
  return (shown) => {
    const result = applyEdit(shown, opened, edited, options)
    return result.kind === 'gone' ? shown : result.record
  }
}

export type Health = {
  status: Status
  error: string
  /** Сегодняшняя дата, на которую посчитан экран. */
  day: DateStr
  /** Все живые эпизоды: открытые сверху, дальше по дате начала. */
  episodes: EpisodeState[]
  /** Только открытые — «болею сейчас». */
  open: EpisodeState[]
  measures: Measure[]
  sessions: Session[]
  tags: Tag[]
  episodeOf: (id: string) => EpisodeState | null
  /** Из формы: сбой записи — исключением, форма показывает его под собой. */
  addEpisode: (draft: EpisodeDraft) => Promise<Episode>
  /**
   * Из формы, как `addEpisode`. В правке — только изменённое; стёртая заметка — пустой
   * строкой. Ответ `gone` — запись удалили, не записано ничего; `revive` — вернуть её
   * с правкой, только по ответу человека (Р-128).
   */
  updateEpisode: (id: string, patch: Partial<EpisodeDraft>, revive?: boolean) => Promise<Edited<Episode>>
  /** Закрыть эпизод датой окончания. По умолчанию сегодняшней. */
  closeEpisode: (id: string, end?: DateStr) => Promise<void>
  /** Снова открыть: выздоровление отмечено по ошибке или вернулось. */
  reopenEpisode: (id: string) => Promise<void>
  removeEpisode: (id: string) => Promise<void>
  addMeasure: (draft: MeasureDraft) => Promise<void>
  /** Поправить измерение — изменённым поверх свежей записи (Р-128). Из формы, как `addEpisode`. */
  updateMeasure: (edit: RowEdit<Measure, MeasureDraft>) => Promise<Edited<Measure>>
  removeMeasure: (id: string) => Promise<void>
  /** Из формы, как `addEpisode`. */
  addSession: (draft: SessionDraft) => Promise<void>
  /** Поправить тренировку — как `updateMeasure`. */
  updateSession: (edit: SessionEdit) => Promise<Edited<Session>>
  removeSession: (id: string) => Promise<void>
  /**
   * Id тега по имени. Заводит новый, если такого ещё нет. Из формы, как
   * `addEpisode`; null — только у пустого имени.
   */
  ensureTag: (name: string, scope: Tag['scope']) => Promise<string | null>
  /** Переименовать симптом или вид тренировки; в занятое название — слить (Р-59). */
  renameTag: (id: string, name: string) => Promise<void>
  /** Переименовать свою метрику по всем её измерениям (Р-59). */
  renameMetric: (from: string, to: string) => Promise<void>
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Хранилища, из-за которых экран здоровья надо перечитать. */
const WATCHED = ['episodes', 'measures', 'sessions', 'tags'] as const

export function useHealth(): Health {
  const [episodes, setEpisodes] = useState<Episode[]>([])
  const [measures, setMeasures] = useState<Measure[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')

  // День экрана, как в `useCycles`: `useToday` перерисовывает в полночь и по
  // возврату из фона, сам день берётся на каждой перерисовке.
  useToday()
  const day = today()

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        await db.ready()
        const [loadedEpisodes, loadedMeasures, loadedSessions, loadedTags] = await Promise.all([
          db.getAll('episodes'),
          db.getAll('measures'),
          db.getAll('sessions'),
          db.getAll('tags'),
        ])
        if (cancelled) return
        setEpisodes(loadedEpisodes)
        setMeasures(loadedMeasures)
        setSessions(loadedSessions)
        setTags(loadedTags)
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
    // состояния: без перечитывания эпизод, заведённый на телефоне, появился бы
    // здесь только после перезапуска приложения. Своя правка (`local`) тут уже есть.
    const unsubscribe = db.onChange((event) => {
      if (event.origin === 'local') return
      if (!WATCHED.includes(event.store as (typeof WATCHED)[number])) return
      void load()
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

  const states = useMemo(() => episodeStates(episodes, day), [episodes, day])
  const open = useMemo(() => openEpisodes(episodes, day), [episodes, day])

  const episodeOf = useCallback(
    (id: string) => states.find((state) => state.episode.id === id) ?? null,
    [states],
  )

  const addEpisode = useCallback(
    async (draft: EpisodeDraft) => {
      const previous = episodes
      const episode: Episode = { id: ulid(), updatedAt: nowIso(), ...draft }
      const saved = await commit(
        () => setEpisodes([...previous, episode]),
        () => setEpisodes(previous),
        () => db.put('episodes', episode),
      )
      setEpisodes((all) => all.map((each) => (each.id === saved.id ? saved : each)))
      return saved
    },
    [episodes, commit],
  )

  /** Поверх того, что лежит в базе, а не на экране (Р-128). */
  const updateEpisode = useCallback(
    async (id: string, patch: Partial<EpisodeDraft>, revive = false) => {
      const change = (current: Episode) => editedEpisode(current, patch)
      return showAndWrite(commit, setEpisodes, id, change, () =>
        editFresh('episodes', id, change, { revive }),
      )
    },
    [commit],
  )

  /** `updateEpisode` с кнопки, а не из формы: сбой и «записи нет» — строкой сверху экрана. */
  const patchEpisode = useCallback(
    async (id: string, patch: Partial<EpisodeDraft>) => {
      try {
        const { kind } = await updateEpisode(id, patch)
        if (kind === 'gone') setError(GONE_NOTE)
      } catch (failure) {
        setError(describe(failure))
      }
    },
    [updateEpisode],
  )

  /** «Сегодня» — на момент тапа, а не день, на который нарисован экран. */
  const closeEpisode = useCallback(
    async (id: string, end?: DateStr) => patchEpisode(id, { end: end ?? today() }),
    [patchEpisode],
  )

  const reopenEpisode = useCallback(
    async (id: string) => patchEpisode(id, { end: null }),
    [patchEpisode],
  )

  const removeEpisode = useCallback(
    async (id: string) => {
      const previous = episodes
      await apply(
        () =>
          setEpisodes(previous.map((each) => (each.id === id ? { ...each, deleted: true } : each))),
        () => setEpisodes(previous),
        () => db.remove('episodes', id),
      )
    },
    [episodes, apply],
  )

  const addMeasure = useCallback(
    async (draft: MeasureDraft) => {
      const previous = measures
      const measure: Measure = { id: ulid(), updatedAt: nowIso(), ...draft }
      const saved = await apply(
        () => setMeasures([...previous, measure]),
        () => setMeasures(previous),
        () => db.put('measures', measure),
      )
      if (saved) setMeasures((all) => all.map((each) => (each.id === saved.id ? saved : each)))
    },
    [measures, apply],
  )

  /** Форма отдаёт запись целиком — что в ней изменил человек, находит ядро (Р-128). */
  const updateMeasure = useCallback(
    async ({ opened, draft, untouched, revive = false }: RowEdit<Measure, MeasureDraft>) => {
      const edited = editedMeasure(opened, draft)
      const options: EditOptions<Measure> = {
        untouched: untouched && editedMeasure(opened, untouched),
        together: [['value', 'value2']],
        revive,
      }
      return showAndWrite(commit, setMeasures, opened.id, overlay(opened, edited, options), () =>
        db.putEdited('measures', opened, edited, options),
      )
    },
    [commit],
  )

  const removeMeasure = useCallback(
    async (id: string) => {
      const previous = measures
      await apply(
        () =>
          setMeasures(previous.map((each) => (each.id === id ? { ...each, deleted: true } : each))),
        () => setMeasures(previous),
        () => db.remove('measures', id),
      )
    },
    [measures, apply],
  )

  const addSession = useCallback(
    async (draft: SessionDraft) => {
      const previous = sessions
      const session: Session = { id: ulid(), updatedAt: nowIso(), ...draft }
      const saved = await commit(
        () => setSessions([...previous, session]),
        () => setSessions(previous),
        () => db.put('sessions', session),
      )
      setSessions((all) => all.map((each) => (each.id === saved.id ? saved : each)))
    },
    [sessions, commit],
  )

  const removeSession = useCallback(
    async (id: string) => {
      const previous = sessions
      await apply(
        () =>
          setSessions(previous.map((each) => (each.id === id ? { ...each, deleted: true } : each))),
        () => setSessions(previous),
        () => db.remove('sessions', id),
      )
    },
    [sessions, apply],
  )

  /**
   * Тег по имени: находит существующий или заводит новый.
   *
   * Симптом вводится словом прямо в форме эпизода — отдельного экрана
   * «управление тегами» нет и не нужно. Сравнение без учёта регистра
   * и пробелов по краям: «Горло» и «горло » — один симптом, иначе
   * аналитика повторяющихся симптомов рассыплется на синонимы.
   */
  const ensureTag = useCallback(
    async (name: string, scope: Tag['scope']) => {
      const clean = name.trim()
      if (!clean) return null

      const existing = tags.find(
        (tag) =>
          !tag.deleted && tag.scope === scope && tag.name.trim().toLowerCase() === clean.toLowerCase(),
      )
      if (existing) return existing.id

      const tag: Tag = { id: ulid(), updatedAt: nowIso(), name: clean, scope }
      const saved = await commit(
        () => setTags((all) => [...all, tag]),
        () => setTags((all) => all.filter((each) => each.id !== tag.id)),
        () => db.put('tags', tag),
      )
      setTags((all) => all.map((each) => (each.id === saved.id ? saved : each)))
      return saved.id
    },
    [tags, commit],
  )

  /**
   * Как `updateMeasure`. Новый вид заводится, только если тренировка жива:
   * удалённая не должна оставить после себя вид, которого никто не записал.
   */
  const updateSession = useCallback(
    async ({ opened, draft, untouched, kind, revive = false }: SessionEdit) => {
      let activity = opened.activity
      if (kind !== null) {
        const was = await db.get('sessions', opened.id)
        if (!revive && (!was || was.deleted)) {
          const gone: Edited<Session> = { kind: 'gone', was }
          setSessions((all) => settled(all, opened.id, gone))
          return gone
        }
        activity = (await ensureTag(kind, 'activity')) ?? activity
      }
      const edited = editedSession(opened, { ...draft, activity })
      const options: EditOptions<Session> = {
        untouched: untouched && editedSession(opened, { ...untouched, activity: opened.activity }),
        revive,
      }
      return showAndWrite(commit, setSessions, opened.id, overlay(opened, edited, options), () =>
        db.putEdited('sessions', opened, edited, options),
      )
    },
    [commit, ensureTag],
  )

  /** Заменить записи с теми же id. */
  function replaced<T extends { id: string }>(list: readonly T[], changed: readonly T[]): T[] {
    const byId = new Map(changed.map((each) => [each.id, each]))
    return list.map((each) => byId.get(each.id) ?? each)
  }

  const renameTag = useCallback(
    async (id: string, name: string) => {
      const plan = renameTagPlan(tags, episodes, sessions, id, name)
      if (!plan) return
      const before = { tags, episodes, sessions }
      await apply(
        () => {
          setTags(replaced(before.tags, plan.tags))
          setEpisodes(replaced(before.episodes, plan.episodes))
          setSessions(replaced(before.sessions, plan.sessions))
        },
        () => {
          setTags(before.tags)
          setEpisodes(before.episodes)
          setSessions(before.sessions)
        },
        // Ссылки первыми: слияние, прерванное посередине, оставит эпизоды
        // на живом теге, а не на надгробии.
        async () => {
          if (plan.episodes.length > 0) await db.putMany('episodes', plan.episodes)
          if (plan.sessions.length > 0) await db.putMany('sessions', plan.sessions)
          await db.putMany('tags', plan.tags)
          return true
        },
      )
    },
    [tags, episodes, sessions, apply],
  )

  const renameMetric = useCallback(
    async (from: string, to: string) => {
      const changed = renameMetricPlan(measures, from, to, METRICS)
      if (!changed || changed.length === 0) return
      const before = measures
      await apply(
        () => setMeasures(replaced(before, changed)),
        () => setMeasures(before),
        () => db.putMany('measures', changed),
      )
    },
    [measures, apply],
  )

  const liveTags = useMemo(() => tags.filter((tag) => !tag.deleted), [tags])
  const liveMeasures = useMemo(() => measures.filter((each) => !each.deleted), [measures])
  const liveSessions = useMemo(() => sessions.filter((each) => !each.deleted), [sessions])

  return {
    status,
    error,
    day,
    episodes: states,
    open,
    measures: liveMeasures,
    sessions: liveSessions,
    tags: liveTags,
    episodeOf,
    addEpisode,
    updateEpisode,
    closeEpisode,
    reopenEpisode,
    removeEpisode,
    addMeasure,
    updateMeasure,
    removeMeasure,
    addSession,
    updateSession,
    removeSession,
    ensureTag,
    renameTag,
    renameMetric,
  }
}
