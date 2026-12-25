import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './core.ts'
import { editFresh, settled, showAndWrite } from './fresh.ts'
import type { ContentEntry } from './model.ts'
import type { Edited } from '../shared/core/edited.ts'

/** Правка поверх свежей записи (Р-128): «другое окно» здесь — запись прямо в базу. */

const film: ContentEntry = {
  id: 'film',
  updatedAt: '2026-01-01T10:00:00.000Z',
  type: 'film',
  title: 'Фильм',
  start: '2026-01',
  end: null,
  status: 'done',
  score: null,
}

const rate = (entry: ContentEntry): ContentEntry => ({ ...entry, score: 8 })
const same = (entry: ContentEntry) => entry

/** Положить как есть, со своим временем: `put` поставил бы «сейчас». */
const lay = (entry: ContentEntry) => db.merge('content', [entry], 'remote')

beforeEach(async () => {
  await db.put('content', film)
})

describe('editFresh', () => {
  it('чужое поле цело: правится то, что лежит в базе', async () => {
    await db.put('content', { ...film, comment: 'из другого окна' })
    const result = await editFresh('content', 'film', rate)
    expect(result).toMatchObject({ kind: 'saved', record: { score: 8, comment: 'из другого окна' } })
    expect(await db.get('content', 'film')).toMatchObject({ score: 8, comment: 'из другого окна' })
  })

  it('удалённую не будит и называет', async () => {
    await db.remove('content', 'film')
    expect(await editFresh('content', 'film', rate)).toMatchObject({ kind: 'gone', was: { id: 'film', deleted: true } })
    expect(await db.get('content', 'film')).toMatchObject({ deleted: true, score: null })
    // И ради одного времени — тоже: «Ещё смотрю» не возвращает удалённое.
    expect((await editFresh('content', 'film', same, { touch: true })).kind).toBe('gone')
  })

  it('«вернуть» — правка поверх того, что было в удалённой', async () => {
    await db.put('content', { ...film, comment: 'дописано до удаления' })
    await db.remove('content', 'film')
    const result = await editFresh('content', 'film', rate, { revive: true })
    expect(result.kind).toBe('saved')
    const back = await db.get('content', 'film')
    expect(back).toMatchObject({ score: 8, comment: 'дописано до удаления' })
    expect(back).not.toHaveProperty('deleted')
  })

  it('без правки время прежнее; «Ещё смотрю» двигает одно время', async () => {
    await lay({ ...film, updatedAt: '2099-01-01T10:00:00.000Z' })
    const before = await db.get('content', 'film')
    await editFresh('content', 'film', same)
    expect(await db.get('content', 'film')).toEqual(before)

    await editFresh('content', 'film', same, { touch: true })
    const after = await db.get('content', 'film')
    expect((after?.updatedAt ?? '') > (before?.updatedAt ?? '')).toBe(true)
    expect({ ...after, updatedAt: '' }).toEqual({ ...before, updatedAt: '' })
  })
})

describe('список экрана', () => {
  /** Состояние и `commit`, как у хуков, — без React. */
  function screen(...list: ContentEntry[]) {
    const seen: ContentEntry[][] = []
    const state = { list, seen }
    const set = (next: (all: ContentEntry[]) => ContentEntry[]) => {
      state.list = next(state.list)
      seen.push(state.list)
    }
    const commit = async <T,>(show: () => void, revert: () => void, write: () => Promise<T>) => {
      show()
      try {
        return await write()
      } catch (failure) {
        revert()
        throw failure
      }
    }
    return { state, save: (write: () => Promise<Edited<ContentEntry>>) => showAndWrite(commit, set, 'film', rate, write) }
  }
  const other = { ...film, id: 'other' }

  it('правка видна сразу, потом — то, что легло в базу', async () => {
    const { state, save } = screen(film, other)
    await db.put('content', { ...film, comment: 'из другого окна' })
    await save(() => editFresh('content', 'film', rate))
    expect(state.seen[0]?.[0]).toMatchObject({ score: 8 })
    expect(state.seen[0]?.[0]).not.toHaveProperty('comment')
    expect(state.list[0]).toEqual(await db.get('content', 'film'))
    expect(state.list[1]).toBe(other)
  })

  it('сбой — прежняя запись на месте, исключение — форме', async () => {
    const { state, save } = screen(film, other)
    await expect(save(() => Promise.reject(new Error('места нет')))).rejects.toThrow('места нет')
    expect(state.list).toEqual([film, other])
  })

  it('удалённой в списке нет, возвращённая — есть', () => {
    expect(settled([film, other], 'film', { kind: 'gone', was: undefined })).toEqual([other])
    expect(settled([other], 'film', { kind: 'saved', record: film })).toEqual([other, film])
  })
})
