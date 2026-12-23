import { describe, expect, it } from 'vitest'
import { changedFields, sameValue, unsavedEdits, withEdit } from './edits.ts'

type Form = { title: string; end: string | null; symptoms: string[]; note: string }

const record: Form = { title: 'ОРВИ', end: null, symptoms: ['a', 'b'], note: 'дома' }

/** Как в форме: правки поверх записи и то, что из них уйдёт в запись. */
const patch = (now: Form, edits: Partial<Form>) =>
  changedFields(now, { ...now, ...edits }, Object.keys(edits) as (keyof Form)[])

describe('правки формы', () => {
  it('ничего не менял — менять нечего', () => {
    expect(patch(record, {})).toEqual({})
  })

  it('одно поле — только оно', () => {
    expect(patch(record, withEdit(record, {}, { title: 'Грипп' }))).toEqual({ title: 'Грипп' })
  })

  it('стёртый текст — изменение, пустой строкой', () => {
    expect(patch(record, withEdit(record, {}, { note: '' }))).toEqual({ note: '' })
  })

  it('тот же набор симптомов в другом порядке — не изменение', () => {
    expect(sameValue(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameValue(['a'], ['a', 'b'])).toBe(false)
    expect(sameValue(['a', 'b'], ['a'])).toBe(false)
    expect(withEdit(record, { symptoms: ['b'] }, { symptoms: ['b', 'a'] })).toEqual({})
  })

  it('вернул прежнее значение — правки больше нет', () => {
    expect(withEdit(record, { title: 'Грипп' }, { title: 'ОРВИ' })).toEqual({})
  })

  it('кнопка рядом поменяла другое поле — в правку оно не попадает', () => {
    const edits = withEdit(record, {}, { title: 'Грипп' })
    const closed = { ...record, end: '2026-09-05' }
    expect({ ...closed, ...edits }).toMatchObject({ title: 'Грипп', end: '2026-09-05' })
    expect(patch(closed, edits)).toEqual({ title: 'Грипп' })
  })

  it('нетронутое не приводится: пробелы записи — не изменение', () => {
    const spaced = { ...record, note: ' дома ' }
    expect(changedFields(spaced, { ...spaced, note: 'дома', title: 'Грипп' }, ['title'])).toEqual({
      title: 'Грипп',
    })
  })

  it('тронутое, но после приведения прежнее — не изменение', () => {
    const edits = withEdit(record, {}, { title: 'ОРВИ ' })
    expect(edits).toEqual({ title: 'ОРВИ ' })
    expect(changedFields(record, { ...record, title: 'ОРВИ' }, ['title'])).toEqual({})
  })

  it('после записи остаётся только набранное, пока она шла', () => {
    const saved: Partial<Form> = { title: 'Грипп', note: 'врач' }
    expect(unsavedEdits(saved, saved)).toEqual({})
    expect(unsavedEdits({ ...saved, note: 'врач был' }, saved)).toEqual({ note: 'врач был' })
  })
})
