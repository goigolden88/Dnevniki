import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContentEntry, CycleItem } from '../app/model.ts'

/**
 * Два и три окна «Дневников» (Я-66 «FamilyCore»): база одна, у каждого окна своё
 * соединение. Запись соседа приходит как чужая, и окно отвечает на неё само:
 * перечитывает циклы — а с ними заводит пустые категории — и спрашивает даты
 * выхода. Сделанное второй раз не пишется, и по кругу окна друг друга не зовут.
 */

type Window = {
  db: (typeof import('../app/core.ts'))['db']
  readCycles: (typeof import('./cycles/useCycles.ts'))['readCycles']
  close: () => Promise<void>
  /** Что это окно записало само — правкой или вливанием. */
  wrote: string[]
}

/** Что ушло соседям: каналом говорит только тот, кто записал. */
let told: string[] = []
/** Запросы к базе дат. */
let asked: string[] = []
let windows: Window[] = []
let ear: BroadcastChannel

/** Окно — свой экземпляр модулей: своё соединение, свой канал, свои найденные даты. */
async function openWindow(): Promise<Window> {
  vi.resetModules()
  const { db } = await import('../app/core.ts')
  const { readCycles } = await import('./cycles/useCycles.ts')
  const { startFound } = await import('./content/useFound.ts')
  const wrote: string[] = []
  const offs = [
    db.onChange(({ store, origin, count }) => {
      if (origin !== 'remote') wrote.push(`${store}: ${count}`)
    }),
    // То же, что у хука `useCycles` на открытом экране.
    db.onChange(({ store, origin }) => {
      if (origin !== 'local' && ['items', 'cycleEvents', 'templates', 'categories'].includes(store)) void readCycles()
    }),
    startFound(),
  ]
  return {
    db,
    readCycles,
    wrote,
    close: async () => {
      for (const off of offs) off()
      await db.close()
    },
  }
}

/** Типов node в проекте нет. */
declare const setImmediate: (run: () => void) => void

/** База и канал отвечают по-настоящему — дать им доработать. */
async function settle() {
  for (let i = 0; i < 300; i += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

/** Дальше тихо: никто ничего не пишет и не спрашивает. */
async function expectQuiet() {
  const before = { told: [...told], asked: [...asked], wrote: windows.map((each) => [...each.wrote]) }
  await settle()
  await settle()
  expect({ told, asked, wrote: windows.map((each) => each.wrote) }).toEqual(before)
}

const EARLY = '2026-12-01T10:00:00.000Z'
const filter: CycleItem = { id: 'I', updatedAt: EARLY, name: 'Фильтр', cat: 'Кухня', intervalDays: 90 }
const series: ContentEntry = {
  id: 'C',
  updatedAt: EARLY,
  type: 'series',
  title: 'Сериал',
  start: '2026-12',
  end: null,
  status: 'active',
  score: null,
  ext: { source: 'tvmaze', id: '7' },
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  told = []
  asked = []
  ear = new BroadcastChannel('dnevniki:changed')
  ear.onmessage = ({ data }: MessageEvent<string[]>) => told.push(...data)
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('fetch', async (url: string | URL) => {
    asked.push(String(url))
    return new Response(JSON.stringify({ id: 7, name: 'Сериал', _embedded: {} }), { status: 200 })
  })
})

afterEach(async () => {
  for (const each of windows) await each.close()
  windows = []
  ear.close()
  vi.unstubAllGlobals()
})

describe.each([2, 3])('окон — %i: ответ на запись соседа', (count) => {
  beforeEach(async () => {
    for (let i = 0; i < count; i += 1) windows.push(await openWindow())
    await settle()
  })

  it('пустую базу открыли все разом — категории заведены один раз, и дальше тихо', async () => {
    const lists = await Promise.all(windows.map((each) => each.readCycles()))
    await settle()

    const [first] = windows as [Window]
    const stored = await first.db.getAll('categories', { includeDeleted: true })
    expect(stored.length).toBeGreaterThan(0)
    for (const { categories } of lists) expect(categories).toEqual(stored)
    expect(told).toEqual(['categories'])
    expect(windows.flatMap((each) => each.wrote)).toEqual([`categories: ${stored.length}`])
    await expectQuiet()
  })

  it('удалённые в одном окне категории другое заново не заводит', async () => {
    const [first] = windows as [Window]
    const { categories } = await first.readCycles()
    for (const each of categories) await first.db.remove('categories', each.id)
    await settle()

    expect(await first.db.getAll('categories')).toEqual([])
    expect(windows.slice(1).flatMap((each) => each.wrote)).toEqual([])
    await expectQuiet()
  })

  it('правка в одном окне видна другому, и то, правя своё, чужого не стирает', async () => {
    const [first, second] = windows as [Window, Window]
    await first.readCycles()
    await first.db.put('items', filter)
    await settle()
    const seen = (await second.readCycles()).items.find((each) => each.id === filter.id)
    if (!seen) throw new Error('второе окно не видит позицию')
    await second.db.put('items', { ...seen, note: 'под мойкой' })
    await settle()

    expect(await first.db.get('items', filter.id)).toMatchObject({ name: 'Фильтр', note: 'под мойкой' })
    expect(first.wrote.at(-1)).toBe('items: 1')
    expect(second.wrote).toEqual(['items: 1'])
    await expectQuiet()
  })

  it('привязанный сериал: каждое окно спрашивает дату не больше раза, записей не трогает', async () => {
    const [first] = windows as [Window]
    await first.db.put('content', series)
    await settle()

    // Своё окно спрашивает после привязки — кнопкой (`setLink`), а не по событию.
    expect(asked).toHaveLength(count - 1)
    expect(told).toEqual(['content'])
    await expectQuiet()

    await first.db.put('content', { ...series, comment: 'хорошо' })
    await settle()
    expect(asked).toHaveLength(count - 1)
    expect(told).toEqual(['content', 'content'])
  })

  it('загрузка из файла: окна перечитывают сами, даты спрашивает и своё — раз, и дальше тихо', async () => {
    const [first, second] = windows as [Window, Window]
    await first.readCycles()
    await settle()
    await first.db.merge('items', [filter], 'imported')
    await first.db.merge('content', [series], 'imported')
    await settle()

    expect((await second.readCycles()).items).toEqual([filter])
    expect(asked).toHaveLength(count)
    expect(told).toEqual(['categories', 'items', 'content'])
    expect(windows.slice(1).flatMap((each) => each.wrote)).toEqual([])
    await expectQuiet()
  })
})
