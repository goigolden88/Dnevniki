import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BellAlarm } from './shared/bell.ts'
import { addDays } from './shared/core/dates.ts'
import type { CycleEvent, CycleItem, Episode } from './app/model.ts'

/**
 * Звонок «Дневников» целиком (Р-106): настоящая база и темы приложения,
 * подставной клиент «Звонка» — сервера в тестах нет. Механика — план,
 * тихие часы, пропавший звонок — проверяется в ядре.
 */

const server = vi.hoisted(() => ({
  status: 'on' as 'on' | 'off',
  plans: [] as { alarms: { id: string; topic: string; kind: string; at: number }[] }[],
}))

vi.mock('./push.ts', () => ({
  zvonok: {
    status: () => Promise.resolve(server.status),
    enable: () => Promise.resolve('sent'),
    disable: () => Promise.resolve(),
    setPlan: (plan: (typeof server.plans)[number]) => {
      server.plans.push(plan)
      return Promise.resolve('sent')
    },
    sync: () => Promise.resolve('off'),
    test: () => Promise.resolve(null),
  },
}))

const { db } = await import('./app/core.ts')
const { reminders } = await import('./notify.ts')

const DAY = '2026-12-23'
const AT = '2026-12-01T10:00:00.000Z'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 23, 15))
  server.status = 'on'
  server.plans = []
})

afterEach(async () => {
  vi.useRealTimers()
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
})

/** Позиция, срок которой — через `left` дней (минус — уже прошёл), и её отметка. */
async function position(id: string, left: number, over: Partial<CycleItem> = {}): Promise<CycleEvent> {
  const item: CycleItem = { id, updatedAt: AT, name: `Позиция ${id}`, cat: 'Гигиена', intervalDays: 100, ...over }
  const event: CycleEvent = { id: `m-${id}`, updatedAt: AT, itemId: id, date: addDays(DAY, left - 100) }
  await db.put('items', item)
  await db.put('cycleEvents', event)
  return event
}

async function plan(): Promise<BellAlarm[]> {
  await reminders.bell?.replan()
  return (server.plans.at(-1)?.alarms ?? []) as BellAlarm[]
}

const ids = async () => (await plan()).map(({ id }) => id)
const at = (day: string) => new Date(`${day}T20:00:00`).getTime()

/** Пуш пришёл: клиент «Звонка» спрашивает каждую тему, потом отдаёт итог. */
async function ring(...alarms: BellAlarm[]) {
  const notices = []
  for (const alarm of alarms) notices.push(await reminders.ring.notice(alarm.topic, alarm))
  await reminders.ring.onRing({ at: Date.now(), alarms, shown: notices.some(Boolean) ? 'notice' : 'idle' })
  return notices
}

describe('план звонков — Р-106', () => {
  it('срок сегодня — «Пора» в 20:00, а «Просроченное» в этот день молчит', async () => {
    await position('a', 0)
    // Вторая — на седьмой день: «Просроченному» пора, но день занят «Порой».
    await position('b', -7)
    const today = (await plan()).filter(({ id }) => id.endsWith(DAY))
    expect(today).toEqual([{ id: `t1:${DAY}`, topic: 't1', kind: 'important', at: at(DAY) }])
  })

  it('«Просроченное» — на седьмой день после срока, соседних нет', async () => {
    await position('a', 0)
    expect(await ids()).toEqual([`t1:${DAY}`, `t2-${addDays(DAY, 7)}`])
  })

  it('отметили — звонка нет; новый срок — новый звонок', async () => {
    await position('a', 0)
    await db.put('cycleEvents', { id: 'm2', updatedAt: AT, itemId: 'a', date: DAY })
    expect(await ids()).toEqual([`t1:${addDays(DAY, 100)}`])
  })

  it('сменили интервал — переехал, архив и удаление — нет, без срока — нет', async () => {
    await position('a', 0, { intervalDays: 103 })
    await position('b', 0, { archived: true })
    await position('c', 0, { intervalDays: null })
    await position('d', 0)
    await db.remove('items', 'd')
    expect((await ids()).filter((id) => id.startsWith('t1'))).toEqual([`t1:${addDays(DAY, 3)}`])
  })

  it('незакрытая болезнь — на пятый и десятый день, а не каждый', async () => {
    const episode: Episode = { id: 'e1', updatedAt: AT, title: 'ОРВИ', source: 'self', start: DAY, end: null, symptoms: [] }
    await db.put('episodes', episode)
    expect(await ids()).toEqual([`t3-${addDays(DAY, 4)}`, `t3-${addDays(DAY, 9)}`])
    await db.put('episodes', { ...episode, end: DAY })
    expect(await ids()).toEqual([])
  })

  it('повода нет — план пустой', async () => {
    expect(await plan()).toEqual([])
  })

  it('на сервер уходит только условное имя темы и время', async () => {
    await position('a', 0, { name: 'Стрижка' })
    await plan()
    expect(JSON.stringify(server.plans)).not.toMatch(/Стрижка|cycle|overdue|illness/)
  })
})

describe('звонок пришёл — Р-106', () => {
  const yesterday = addDays(DAY, -1)
  const alarm = (day: string): BellAlarm => ({ id: `t1:${day}`, topic: 't1', kind: 'important', at: at(day) })

  it('одна позиция — названа, тап на неё', async () => {
    await position('a', 0)
    const [notice] = await ring(alarm(DAY))
    expect(notice?.title).toBe('Пора: Позиция a')
    expect((notice?.options?.data as { url: string }).url).toMatch(/#\/cycle\/a$/)
  })

  it('повода уже нет — null, клиент покажет тихую строку', async () => {
    expect(await ring(alarm(DAY))).toEqual([null])
  })

  it('вчерашний дошёл сегодня — называет вчерашнее', async () => {
    await position('a', -1)
    expect((await ring(alarm(yesterday)))[0]?.title).toBe('Пора: Позиция a')
  })

  it('вчера уже звонили — сегодня только сегодняшнее', async () => {
    vi.setSystemTime(new Date(2026, 11, 22, 20))
    await position('a', -1)
    await position('b', 0)
    expect((await ring(alarm(yesterday)))[0]?.title).toBe('Пора: Позиция a')
    vi.setSystemTime(new Date(2026, 11, 23, 20))
    expect((await ring(alarm(DAY)))[0]?.title).toBe('Пора: Позиция b')
  })
})

describe('звонок выключен — всё как раньше', () => {
  it('просроченное — каждый день, со дня срока; «Поры» нет; сервер плана не получает', async () => {
    server.status = 'off'
    await position('a', 0)
    const shown: string[] = []
    const registration = {
      scope: 'https://example.org/Dnevniki/',
      showNotification: (title: string) => Promise.resolve(void shown.push(title)),
    } as unknown as ServiceWorkerRegistration

    for (const day of [23, 24, 25]) {
      const now = new Date(2026, 11, day, 15)
      vi.setSystemTime(now)
      await reminders.remind(registration, { now })
      await reminders.remind(registration, { now })
    }
    expect(shown).toEqual(['Просрочено: Позиция a', 'Просрочено: Позиция a', 'Просрочено: Позиция a'])
    expect(server.plans).toEqual([])
  })
})
