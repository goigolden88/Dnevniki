import { describe, expect, it } from 'vitest'
import { askPeriod } from '../shared/core/ask.ts'
import type { Data } from '../registry.ts'
import { ASK_QUESTIONS, ASK_SECTIONS, ASK_UNKNOWN, askMarkdown } from './ask.ts'

const at = '2026-09-07T00:00:00.000Z'
const day = '2026-09-10'

function data(): Data {
  return {
    items: [],
    categories: [],
    tags: [{ id: 'a1', updatedAt: at, name: 'бег', scope: 'activity' }],
    templates: [],
    cycleEvents: [],
    episodes: [],
    measures: [
      { id: 'm1', updatedAt: at, metric: 'weight', date: '2026-09-04', value: 72 },
      { id: 'm2', updatedAt: at, metric: 'weight', date: '2026-09-03', value: 73 },
    ],
    sessions: [
      { id: 's1', updatedAt: at, activity: 'a1', date: '2026-09-10', durationMin: 25 },
      { id: 's2', updatedAt: at, activity: 'a1', date: '2026-08-01', durationMin: 45 },
    ],
    content: [],
  }
}

describe('«Спросить ИИ» — Я-50 «FamilyCore»', () => {
  const week = askPeriod('week', day)
  const all = ASK_SECTIONS.map((each) => each.id)

  it('за 7 дней — только записи периода, период назван в шапке', () => {
    const text = askMarkdown(data(), day, week, all)
    expect(text).toContain('Период: 4–10 сентября 2026.')
    expect(text).toContain('- 04.09.2026 — 72 кг')
    expect(text).toContain('- 10.09.2026 — бег · 25 мин')
    expect(text).not.toContain('73 кг')
    expect(text).not.toContain('45 мин')
  })

  it('один выбранный раздел — только он', () => {
    const text = askMarkdown(data(), day, week, ['session'])
    expect(text).toContain('## Тренировки')
    for (const heading of ['## Циклы', '## Болезни', '## Измерения', '## Контент']) {
      expect(text).not.toContain(heading)
    }
  })

  it('разделы — пять видов событий', () => {
    expect(ASK_SECTIONS.map((each) => each.label)).toEqual([
      'Циклы',
      'Болезни',
      'Измерения',
      'Тренировки',
      'Контент',
    ])
  })

  it('вопросов два, id разные, в текстах нет цифр (Р-65)', () => {
    expect(ASK_QUESTIONS).toHaveLength(2)
    expect(new Set(ASK_QUESTIONS.map((each) => each.id)).size).toBe(2)
    for (const question of ASK_QUESTIONS) expect(question.text).not.toMatch(/\d/)
    expect(ASK_UNKNOWN).not.toMatch(/\d/)
  })
})
