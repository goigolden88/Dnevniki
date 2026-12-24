import { describe, expect, it } from 'vitest'
import { editedEntry, finishPatch, startPatch } from './content.ts'
import { importContent } from './import.ts'
import type { ContentEntry } from '../../app/model.ts'

/** Раздел «content» импорта записей — Р-60. */

const T = '2026-09-11T10:00:00.000Z'
let counter = 0
const ctx = { newId: () => `id${++counter}`, now: T }

const existing: ContentEntry = {
  id: 'k1',
  updatedAt: T,
  type: 'anime',
  title: 'Магическая битва 3',
  start: '2026-01',
  end: null,
  status: 'done',
  score: 7,
}

describe('импорт контента — Р-60', () => {
  it('совпадение по типу, названию и началу пропускается; другое начало — новая запись', () => {
    const plan = importContent(
      [
        { type: 'anime', title: 'магическая битва 3', start: '2026-01', status: 'done' },
        { type: 'anime', title: 'Магическая битва 3', start: '2026-02', status: 'done' },
        { type: 'film', title: 'Магическая битва 3', start: '2026-01', status: 'done' },
      ],
      { content: [existing] },
      ctx,
    )
    expect(plan.skipped).toBe(1)
    expect(plan.writes.content?.map((entry) => [entry.type, entry.start])).toEqual([
      ['anime', '2026-02'],
      ['film', '2026-01'],
    ])
  })

  it('оценка округляется до десятых, вне шкалы — в отчёт', () => {
    const plan = importContent(
      [
        { type: 'film', title: 'Дюна', status: 'done', score: '8,46' },
        { type: 'film', title: 'Кошки', status: 'done', score: 0 },
      ],
      { content: [] },
      ctx,
    )
    expect(plan.writes.content?.[0]?.score).toBe(8.5)
    expect(plan.issues.map((issue) => issue.title)).toEqual(['Кошки'])
  })

  it('тип и статус — только из списка', () => {
    const plan = importContent(
      [
        { type: 'мультфильм', title: 'Шрек', status: 'done' },
        { type: 'film', title: 'Шрек', status: 'просмотрено' },
      ],
      { content: [] },
      ctx,
    )
    expect(plan.issues.map((issue) => issue.reason)).toEqual([
      'тип «мультфильм» — не из списка',
      'статус «просмотрено» — не из списка',
    ])
  })

  it('месячная дата годится (Р-25), кривая — нет; у намерения даты нет', () => {
    const plan = importContent(
      [
        { type: 'book', title: 'Солярис', start: '2026-03', status: 'done' },
        { type: 'book', title: 'Пикник', start: 'весна 2026', status: 'done' },
        { type: 'book', title: 'Улитка на склоне', status: 'planned' },
      ],
      { content: [] },
      ctx,
    )
    expect(plan.writes.content?.map((entry) => [entry.title, entry.start])).toEqual([
      ['Солярис', '2026-03'],
      ['Улитка на склоне', null],
    ])
    expect(plan.issues.map((issue) => issue.title)).toEqual(['Пикник'])
  })

  describe('«к просмотру» с датой начала — Р-112', () => {
    const raw = [{ type: 'film', title: 'Дюна', start: '2026-03', status: 'planned' }]
    const load = (records: unknown, known: ContentEntry[]) => importContent(records, { content: known }, ctx)

    it('ложится без даты, и об этом сказано', () => {
      const plan = load(raw, [])
      expect(plan.writes.content?.map((entry) => [entry.title, entry.status, entry.start])).toEqual([
        ['Дюна', 'planned', null],
      ])
      expect(plan.notes).toEqual([
        { section: 'content', title: 'Дюна', text: 'дата начала не взята, у «к просмотру» её не бывает' },
      ])
      expect(plan.issues).toEqual([])
    })

    it('без даты — молча', () => {
      expect(load([{ type: 'film', title: 'Дюна', status: 'planned' }], []).notes).toEqual([])
    })

    it('повтор файла ничего не удваивает: загруженное теперь, прежним импортом и начатое с тех пор', () => {
      const once = load(raw, []).writes.content ?? []
      const legacy: ContentEntry = { ...once[0]!, start: '2026-03' }
      for (const known of [once[0]!, legacy, { ...legacy, status: 'active' as const }]) {
        const again = load(raw, [known])
        expect([again.writes.content, again.skipped, again.notes]).toEqual([[], 1, []])
      }
      expect(load([...raw, { ...raw[0], start: '2026-04' }], []).skipped).toBe(1)
    })
  })

  describe('«к просмотру» узнаётся по типу и названию — Р-119', () => {
    const TODAY = '2026-12-24'
    const load = (records: unknown, known: ContentEntry[]) => importContent(records, { content: known }, ctx)
    const bare = { type: 'series', title: 'Сёгун', status: 'planned' }
    const dated = { ...bare, start: '2026-03' }
    const loaded = (record: object) => load([record], []).writes.content![0]!
    const begun = (record: object) => editedEntry(loaded(record), startPatch(loaded(record), TODAY))

    it('загрузил, «Начал», «Досмотрел» или «Бросил», загрузил снова — ничего не добавлено', () => {
      for (const record of [bare, dated]) {
        const active = begun(record)
        expect(active).toMatchObject({ status: 'active', start: TODAY })
        const closed = (['done', 'dropped'] as const).map((status) =>
          editedEntry(active, finishPatch(active, status, TODAY)),
        )
        for (const known of [active, ...closed]) {
          const again = load([record], [known])
          expect([again.writes.content, again.skipped, again.notes]).toEqual([[], 1, []])
        }
      }
    })

    it('даты ни в файле, ни в записи не мешают, регистр названия — тоже', () => {
      const known = { ...loaded(bare), status: 'done' as const, start: '2024-05-01' }
      expect(load([{ ...dated, title: 'сёгун' }], [known]).skipped).toBe(1)
      expect(load([dated], [{ ...known, status: 'planned' }]).skipped).toBe(1)
    })

    it('другой тип, другое название и удалённая — не совпадение', () => {
      const known = begun(bare)
      for (const other of [
        { ...known, type: 'book' as const },
        { ...known, title: 'Сёгун 2' },
        { ...known, deleted: true as const },
      ]) {
        expect(load([bare], [other]).writes.content).toHaveLength(1)
      }
    })

    it('остальные статусы — по-прежнему ещё и по началу: пересмотренное добавляется', () => {
      const known = { ...begun(bare), status: 'done' as const }
      for (const status of ['active', 'done', 'dropped']) {
        expect(load([{ ...bare, status, start: '2026-11' }], [known]).writes.content).toHaveLength(1)
        expect(load([{ ...bare, status, start: TODAY }], [known]).skipped).toBe(1)
      }
    })

    it('просмотренное и «к просмотру» в одном файле: сначала добавятся оба, потом — ничего', () => {
      const file = [{ ...bare, status: 'done', start: '2025-01' }, bare]
      const first = load(file, []).writes.content ?? []
      expect(first.map((entry) => entry.status)).toEqual(['done', 'planned'])
      expect(load(file, first).skipped).toBe(2)
    })
  })
})
