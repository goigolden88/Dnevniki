import { describe, expect, it } from 'vitest'
import { askChoice, askPeriod, askSpans, OWN_QUESTION } from '../shared/core/ask.ts'
import { formatPeriod } from '../shared/core/dates.ts'
import { markdownExport, type Data } from '../registry.ts'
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
    const text = askMarkdown(data(), day, week, all, '₽')
    expect(text).toContain('Период: 4–10 сентября 2026.')
    expect(text).toContain('- 04.09.2026 — 72 кг')
    expect(text).toContain('- 10.09.2026 — бег · 25 мин')
    expect(text).not.toContain('73 кг')
    expect(text).not.toContain('45 мин')
  })

  it('один выбранный раздел — только он', () => {
    const text = askMarkdown(data(), day, week, ['session'], '₽')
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

describe('период и разделы вопроса — Р-117', () => {
  /** Контент, который в квартал не попадает, — и одна запись, которая попадает. */
  function shelf(): Data {
    const entry = { updatedAt: at, type: 'film' as const, end: null, status: 'done' as const, score: 8 }
    return {
      ...data(),
      content: [
        { ...entry, id: 'k1', title: 'Без даты', start: null },
        { ...entry, id: 'k2', title: 'До месяца', start: '2025-11' },
        { ...entry, id: 'k3', title: 'Трёхлетней давности', start: '2023-09-10', end: '2023-09-12' },
        { ...entry, id: 'k4', title: 'Кривая дата', start: 'весной' },
        { ...entry, id: 'k5', title: 'Недавнее', start: '2026-09-01' },
        { ...entry, id: 'k6', title: 'Из списка', start: null, status: 'planned', score: null },
      ],
    }
  }
  const old = ['Без даты', 'До месяца', 'Трёхлетней давности', 'Кривая дата']

  it('«всё время» — вся выгрузка контента, как в «Настройках», и записи без даты', () => {
    const text = askMarkdown(shelf(), day, askPeriod('all', day), ['content'], '₽')
    for (const title of [...old, 'Недавнее', 'Из списка']) expect(text).toContain(title)
    expect(text).not.toContain('Период:')
    expect(text).toBe(markdownExport(shelf(), day, '₽', ['content']))
  })

  it('«Квартал» — давнего и записей без даты нет, период в шапке', () => {
    const quarter = askPeriod('quarter', day)
    const text = askMarkdown(shelf(), day, quarter, ['content'], '₽')
    for (const title of old) expect(text).not.toContain(title)
    expect(text).toContain('Недавнее')
    expect(text).toContain('Из списка')
    expect(text).toContain(
      `Период: ${formatPeriod(quarter)}. Записи с неразобранной датой — только в выгрузке за всё время.`,
    )
  })

  it('здоровье — квартал и три раздела, контент — всё время и один', () => {
    const chosen = ASK_QUESTIONS.map(({ id, span, sections }) => ({ id, span, sections }))
    expect(chosen).toEqual([
      { id: 'health', span: 'quarter', sections: ['episode', 'measure', 'session'] },
      { id: 'content', span: 'all', sections: ['content'] },
    ])
  })

  it('каждый названный раздел есть среди разделов: незнакомый ядро молча пропустило бы', () => {
    const known = ASK_SECTIONS.map((each) => each.id)
    for (const question of ASK_QUESTIONS) {
      for (const id of question.sections) expect(known).toContain(id)
    }
  })

  it('«Свой вопрос» — неделя и все разделы, «Всё время» на выбор есть', () => {
    const own = askChoice(ASK_QUESTIONS, OWN_QUESTION, ASK_SECTIONS, { span: null, sections: null })
    expect(own).toEqual({ span: 'week', sections: ASK_SECTIONS.map((each) => each.id), fits: null })
    expect(askSpans(ASK_QUESTIONS).map((each) => each.span)).toContain('all')
  })
})
