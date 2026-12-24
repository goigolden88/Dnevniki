import { describe, expect, it } from 'vitest'
import { config } from './app/config.ts'
import type { CycleCategory, CycleEvent, CycleItem, StoreRecord, SyncedStore, Template } from './app/model.ts'
import { deletedRows } from './deleted.ts'
import { deletions } from './shared/core/deleted.ts'

/**
 * Подписи «Недавно удалённого» (Я-54 «FamilyCore»). Список, пачки и возврат —
 * механика ядра, её тесты там; здесь — как называются записи «Дневников»
 * и когда возвращать нечего.
 */

type Data = { [S in SyncedStore]: StoreRecord[S][] }

let clock = 0
/** Каждая запись — своим временем: одинаковое ядро считает одним действием. */
const base = (id: string, deleted = true) => ({
  id,
  updatedAt: new Date(Date.UTC(2026, 11, 23, 10, clock++)).toISOString(),
  ...(deleted ? { deleted } : {}),
})

const item = (id: string, name: string, deleted = false): CycleItem => ({
  ...base(id, deleted),
  name,
  cat: 'Гигиена',
  intervalDays: 30,
})
const mark = (id: string, date: string, deleted = true): CycleEvent => ({ ...base(id, deleted), itemId: 'i1', date })
const category = (id: string, name: string, deleted = true): CycleCategory => ({ ...base(id, deleted), name, order: 0 })
const button = (label: string): Template => ({
  ...base('q1'),
  label,
  kind: 'cycle',
  preset: { marks: [{ itemId: 'i1' }] },
  order: 0,
})

function data(over: Partial<Data>): Data {
  return {
    items: [],
    categories: [],
    tags: [],
    templates: [],
    cycleEvents: [],
    episodes: [],
    measures: [],
    sessions: [],
    content: [],
    ...over,
  }
}

function titles(over: Partial<Data>): string[] {
  const { list } = deletions<StoreRecord>(data(over), {
    stores: config.stores,
    rows: deletedRows,
    soft: ['itemId'],
    limit: 20,
  })
  return list.flatMap(({ records, along }) => [...records, ...along].map(({ title }) => title))
}

describe('возвращать нечего — null', () => {
  it('название категории уже занято живой, регистр не в счёт', () => {
    expect(titles({ categories: [category('c1', 'Дача'), category('c2', 'дача', false)] })).toEqual([])
    expect(titles({ categories: [category('c1', 'Дача'), category('c2', 'Дом', false)] })).toEqual(['Категория: Дача'])
  })

  it('отметка того же дня у позиции уже стоит', () => {
    const items = [item('i1', 'Стрижка')]
    expect(titles({ items, cycleEvents: [mark('m1', '2026-12-20'), mark('m2', '2026-12-20', false)] })).toEqual([])
    expect(titles({ items, cycleEvents: [mark('m1', '2026-12-20'), mark('m2', '2026-12-21', false)] })).toEqual([
      'Отметка: Стрижка, 20.12.2026',
    ])
  })

  it('симптом занят живым симптомом, а не видом тренировки', () => {
    const tag = (id: string, scope: 'symptom' | 'activity', deleted: boolean) => ({ ...base(id, deleted), name: 'Бег', scope })
    expect(titles({ tags: [tag('t1', 'activity', true), tag('t2', 'activity', false)] })).toEqual([])
    expect(titles({ tags: [tag('t1', 'activity', true), tag('t2', 'symptom', false)] })).toEqual(['Вид тренировки: Бег'])
  })
})

describe('подписи', () => {
  it('отметка удалённой позиции возвращается одна: позиция следом не тянется — Р-74', () => {
    const rows = titles({ items: [item('i1', 'Стрижка', true)], cycleEvents: [mark('m1', '2026-12-20')] })
    expect(rows).toEqual(['Отметка: Стрижка, 20.12.2026', 'Позиция циклов: Стрижка'])
  })

  it('быстрая кнопка без своего названия — по позициям', () => {
    const items = [item('i1', 'Стрижка')]
    expect(titles({ items, templates: [button('')] })).toEqual(['Быстрая кнопка: Стрижка'])
    expect(titles({ items, templates: [button('Утро')] })).toEqual(['Быстрая кнопка: Утро'])
    expect(titles({ templates: [button('')] })).toEqual(['Быстрая кнопка'])
  })

  it('здоровье и контент — строкой ленты с датой', () => {
    expect(
      titles({
        episodes: [{ ...base('e1'), title: 'ОРВИ', source: 'self', start: '2026-12-01', end: null, symptoms: [] }],
      }),
    ).toEqual(['Болезнь: ОРВИ, 01.12.2026'])
    expect(titles({ measures: [{ ...base('w1'), metric: 'weight', date: '2026-12-02', value: 77.3 }] })).toEqual([
      expect.stringMatching(/^Измерение: Вес 77,3.*, 02\.12\.2026$/),
    ])
    expect(
      titles({
        tags: [{ ...base('t1', false), name: 'Бег', scope: 'activity' }],
        sessions: [{ ...base('s1'), activity: 't1', date: '2026-12-03' }],
      }),
    ).toEqual(['Тренировка: Бег, 03.12.2026'])
  })

  it('«к просмотру» без читаемого дня добавления всё равно в списке', () => {
    const entry = { ...base('старый'), type: 'film' as const, title: 'Дюна', start: null, end: null, status: 'planned' as const, score: null }
    expect(titles({ content: [entry] })).toEqual(['Контент: Дюна'])
  })
})
