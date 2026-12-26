import { describe, expect, it } from 'vitest'
import { DATE_NOTE } from './notes.ts'
import { dateNote, oddDate, oneQuestion } from './oddDate.ts'

const TODAY = '2026-12-26'

describe('о какой дате спрашивать (Р-129)', () => {
  // Случившееся: измерение, тренировка, начало болезни. Прочее: даты контента, конец болезни.
  it.each([
    ['сегодня', '2026-12-26', false, false],
    ['вчера', '2026-12-25', false, false],
    ['завтра', '2026-12-27', true, false],
    ['2062', '2062-12-26', true, false],
    ['первый день обычных', '2000-01-01', false, false],
    ['последний день необычных', '1999-12-31', true, true],
    ['0226', '0226-12-26', true, true],
    ['год двумя цифрами', '0026-12-26', true, true],
    ['год пятью цифрами', '20262-12-26', true, true],
    ['нынешний месяц', '2026-12', false, false],
    ['следующий месяц', '2027-01', true, false],
    ['первый месяц обычных', '2000-01', false, false],
    ['последний месяц необычных', '1999-12', true, true],
    ['месяц с годом двумя цифрами', '0026-05', true, true],
    ['дата не заполнена', '', false, false],
    ['даты нет', null, false, false],
    ['кривая из старого файла', '17.12', false, false],
  ])('%s', (_name, value, past, other) => {
    expect(oddDate('Дата', value, TODAY, { past: true }) !== null).toBe(past)
    expect(oddDate('Дата', value, TODAY) !== null).toBe(other)
  })

  it('вопрос называет дату, как она вписана', () => {
    expect(oddDate('Дата', '2062-12-24', TODAY, { past: true })?.text).toContain('Дата — 24.12.2062: этот день ещё не наступил')
    expect(oddDate('Начало', '1026-12-24', TODAY)?.text).toContain('Начало — 24.12.1026: это раньше 2000 года')
    expect(oddDate('Начало', '1026-05', TODAY)?.text).toContain('Начало — май 1026')
    expect(oddDate('Начало', '0026-12-24', TODAY)?.text).toContain('24.12.0026')
  })

  it('записать как есть можно читаемую дату; год двумя или пятью цифрами — нет', () => {
    const writable = (value: string) => oddDate('Дата', value, TODAY, { past: true })?.writable
    expect(['2062-12-24', '0226-12-24', '1999-12'].map(writable)).toEqual([true, true, true])
    expect(['0026-12-24', '0026-05', '20262-12-24'].map(writable)).toEqual([false, false, false])
  })

  it('две необычные — один вопрос; одну из них не записать — не записать обе', () => {
    const old = oddDate('Начало', '1999-01', TODAY)
    const bad = oddDate('Окончание', '0026-01-05', TODAY)
    expect(oneQuestion(null, null)).toBeNull()
    expect(oneQuestion(old, null)).toEqual(old)
    expect(oneQuestion(old, bad)).toEqual({ text: `${old?.text} ${bad?.text}`, writable: false })
  })

  it('замечание под непрочитанной датой: пустая — выбери день, иначе — какой год не прочитан', () => {
    expect(dateNote('')).toBe(DATE_NOTE)
    expect(dateNote('0026-12-24')).toContain('24.12.0026')
  })
})
