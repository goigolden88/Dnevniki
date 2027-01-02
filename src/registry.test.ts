import { describe, expect, it } from 'vitest'
import { onThisDay } from './shared/core/feed.ts'
import { ulid } from './shared/core/id.ts'
import { planTotal, type ImportPlan } from './shared/core/importing.ts'
import {
  feedItems,
  importPrompt,
  KIND_ORDER,
  KINDS,
  markdownExport,
  memories,
  MEMORY_ORDER,
  planImport,
  type Data,
} from './registry.ts'

const at = '2026-09-07T00:00:00.000Z'

function empty(): Data {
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
  }
}

describe('валюта — Р-135', () => {
  it('выгрузка и лента пишут суммы в валюте приложения, сами суммы — те же', () => {
    const text = (currency: string) => markdownExport(rich(), '2026-09-10', currency)
    expect(text('zł')).toBe(text('₽').replaceAll('₽', 'zł'))
    expect(text('zł')).toContain('zł')
    const details = feedItems(rich(), '2026-09-10', 'zł').map((each) => each.detail).join()
    expect(details).toContain('zł')
    expect(details).not.toContain('₽')
  })
})

describe('markdown по выбранным разделам — Р-61', () => {
  it('только выбранные разделы, в порядке таблицы', () => {
    const data = empty()
    data.items.push({ id: 'i1', updatedAt: at, name: 'Стрижка', cat: 'Гигиена', intervalDays: null })
    const all = markdownExport(data, '2026-09-10', '₽')
    const some = markdownExport(data, '2026-09-10', '₽', ['content', 'cycle'])
    expect(all).toContain('## Циклы')
    expect(some).toContain('## Циклы')
    expect(some).not.toContain(KINDS.episode.markdown(data, '2026-09-10', null, '₽'))
    expect(markdownExport(data, '2026-09-10', '₽', ['content'])).not.toContain('## Циклы')
  })
})

/**
 * Всего понемногу: границы недели 04–10.09.2026, кривые даты, месячные даты
 * контента, «к просмотру», идущая болезнь, отметки без позиции.
 */
function rich(): Data {
  const data = empty()
  data.tags.push({ id: 'a1', updatedAt: at, name: 'бег', scope: 'activity' })
  data.items.push(
    { id: 'i1', updatedAt: at, name: 'Стрижка', cat: 'Гигиена', intervalDays: 30 },
    { id: 'i2', updatedAt: at, name: 'Фильтр', cat: 'Дом', intervalDays: null },
  )
  data.cycleEvents.push(
    { id: 'c1', updatedAt: at, itemId: 'i1', date: '2026-09-04', price: 500 },
    { id: 'c2', updatedAt: at, itemId: 'i1', date: '2026-09-03', price: 700 },
    { id: 'c3', updatedAt: at, itemId: 'i2', date: '2026-08-01' },
    { id: 'c4', updatedAt: at, itemId: 'x', date: '2026-09-10', note: 'чужая' },
    { id: 'c5', updatedAt: at, itemId: 'x', date: '2026-07-01' },
  )
  data.episodes.push(
    { id: 'e1', updatedAt: at, title: 'ОРВИ', source: 'self', start: '2026-08-20', end: null, symptoms: [] },
    { id: 'e2', updatedAt: at, title: 'Мигрень', source: 'doctor', start: '2026-08-01', end: '2026-09-03', symptoms: [] },
    { id: 'e3', updatedAt: at, title: 'Отравление', source: 'self', start: '2026-09-10', end: '2026-09-10', symptoms: [] },
    { id: 'e4', updatedAt: at, title: 'Кривая болезнь', source: 'self', start: 'вчера', end: null, symptoms: [] },
  )
  data.measures.push(
    { id: 'm1', updatedAt: at, metric: 'weight', date: '2026-09-04', value: 75 },
    { id: 'm2', updatedAt: at, metric: 'weight', date: '2026-09-03', value: 76 },
    { id: 'm3', updatedAt: at, metric: 'bp', date: '2026-09-10', value: 120, value2: 80 },
    { id: 'm4', updatedAt: at, metric: 'weight', date: 'кривая', value: 77 },
  )
  data.sessions.push(
    { id: 's1', updatedAt: at, activity: 'a1', date: '2026-09-04', durationMin: 30 },
    { id: 's2', updatedAt: at, activity: 'a1', date: '2026-09-03', durationMin: 40 },
    { id: 's3', updatedAt: at, activity: 'a1', date: '2026-09-10', durationMin: 50 },
  )
  data.content.push(
    { id: 'k1', updatedAt: at, type: 'film', title: 'Дюна', start: '2026-09', end: null, status: 'done', score: 8 },
    { id: 'k2', updatedAt: at, type: 'anime', title: 'Фрирен', start: '2026-06-01', end: '2026-07-15', status: 'done', score: 9 },
    { id: 'k3', updatedAt: at, type: 'series', title: 'Ведьмак', start: '2026-01-10', end: null, status: 'active', score: null },
    { id: 'k4', updatedAt: at, type: 'book', title: 'Солярис', start: null, end: null, status: 'planned', score: null },
    { id: 'k5', updatedAt: at, type: 'game', title: 'Кривая игра', start: 'весной', end: null, status: 'done', score: null },
    { id: 'k6', updatedAt: at, type: 'course', title: 'Курс', start: '2026-08-01', end: '2026-09', status: 'done', score: null },
    { id: 'k7', updatedAt: at, type: 'film', title: 'Старый фильм', start: '2026-08-20', end: null, status: 'done', score: 6 },
  )
  return data
}

/** Суммы пишутся с неразрывным пробелом; к смыслу проверок он отношения не имеет. */
const flat = (text: string) => text.split(String.fromCharCode(0xa0)).join(' ')

/** Выгрузка `rich()` за всё время, снятая до того, как у выгрузки появился период. */
const BEFORE = `${[
  '# Дневники',
  '',
  'Выгрузка от 10.09.2026. Для чтения: обратно в приложение этот файл не загружается,',
  'для переноса данных есть выгрузка в JSON.',
  '',
  '## Циклы',
  '',
  '### Гигиена',
  '',
  '#### Стрижка',
  '',
  'Раз в 30 дней',
  '',
  '- 04.09.2026 — 500 ₽',
  '- 03.09.2026 — 700 ₽',
  '',
  'Потрачено: 1 200 ₽ за 2 отметки',
  '',
  '### Дом',
  '',
  '#### Фильтр',
  '',
  '- 01.08.2026',
  '',
  '### Без позиции',
  '',
  '- 10.09.2026 — чужая',
  '- 01.07.2026',
  '',
  '## Болезни',
  '',
  '- Кривая болезнь — дата не разобрана: «вчера»; диагноз: сам',
  '- ОРВИ — идёт 22-й день, с 20.08.2026; диагноз: сам',
  '- Отравление — 1 день · 10.09.2026 — 10.09.2026; диагноз: сам',
  '- Мигрень — 34 дня · 01.08.2026 — 03.09.2026; диагноз: врач',
  '',
  '## Измерения',
  '',
  '### Вес',
  '',
  '- кривая — 77 кг',
  '- 04.09.2026 — 75 кг',
  '- 03.09.2026 — 76 кг',
  '',
  '### Давление',
  '',
  '- 10.09.2026 — 120/80',
  '',
  '## Тренировки',
  '',
  '- 10.09.2026 — бег · 50 мин',
  '- 04.09.2026 — бег · 30 мин',
  '- 03.09.2026 — бег · 40 мин',
  '',
  '## Контент',
  '',
  '### Сентябрь 2026',
  '',
  '- Дюна — фильм · 8 — просмотрено',
  '',
  '### Август 2026',
  '',
  '- 20.08.2026 · Старый фильм — фильм · 6 — просмотрено',
  '- 01.08.2026 · Курс — курс — просмотрено',
  '',
  '### Июнь 2026',
  '',
  '- 01.06.2026 · Фрирен — аниме · 9 — просмотрено',
  '',
  '### Январь 2026',
  '',
  '- 10.01.2026 · Ведьмак — сериал · смотрю',
  '',
  '### Без даты',
  '',
  '- Кривая игра — игра — просмотрено — дата не разобрана: «весной»',
  '',
  '### К просмотру',
  '',
  '- Солярис — книга',
].join('\n')}\n`

describe('markdown за период — «Спросить ИИ»', () => {
  it('без периода выгрузка прежняя, до буквы — снимок строки до правки', () => {
    expect(flat(markdownExport(rich(), '2026-09-10', '₽'))).toBe(BEFORE)
    expect(flat(markdownExport(rich(), '2026-09-10', '₽', KIND_ORDER, null))).toBe(BEFORE)
  })

  // Неделя 04–10.09.2026: первый и последний день — внутри, 03.09 — снаружи.
  const week = { from: '2026-09-04', to: '2026-09-10' }
  const text = flat(markdownExport(rich(), '2026-09-10', '₽', KIND_ORDER, week))

  it('период назван в шапке', () => {
    expect(text).toContain(
      'Период: 4–10 сентября 2026. Записи с неразобранной датой — только в выгрузке за всё время.',
    )
  })

  it('границы периода — внутри, день до — снаружи', () => {
    expect(text).toContain('- 04.09.2026 — бег · 30 мин')
    expect(text).toContain('- 10.09.2026 — бег · 50 мин')
    expect(text).not.toContain('03.09.2026 — бег')
    expect(text).toContain('- 04.09.2026 — 75 кг')
    expect(text).toContain('- 10.09.2026 — 120/80')
    expect(text).not.toContain('76 кг')
  })

  it('кривые даты — только во всём времени', () => {
    expect(text).not.toContain('Кривая болезнь')
    expect(text).not.toContain('77 кг')
    expect(text).not.toContain('Кривая игра')
  })

  it('болезни — задевшие период, идущая — всегда', () => {
    expect(text).toContain('ОРВИ — идёт')
    expect(text).toContain('Отравление')
    expect(text).not.toContain('Мигрень')
  })

  it('циклы — отметки периода и сумма за них, срок — по всем', () => {
    expect(text).toContain('- 04.09.2026 — 500 ₽')
    expect(text).not.toContain('700 ₽')
    expect(text).not.toContain('1 200 ₽')
    expect(text).toContain('Раз в 30 дней')
    expect(text).not.toContain('Фильтр')
    expect(text).toContain('- 10.09.2026 — чужая')
    expect(text).not.toContain('01.07.2026')
  })

  it('контент — задевший период, «к просмотру» — всегда', () => {
    expect(text).toContain('Дюна')
    expect(text).toContain('Ведьмак')
    expect(text).toContain('Курс')
    expect(text).toContain('- Солярис — книга')
    expect(text).not.toContain('Фрирен')
    expect(text).not.toContain('Старый фильм')
  })

  it('пусто за период — та же строка, что у пустого раздела', () => {
    const old = { from: '2020-01-01', to: '2020-01-07' }
    const none = markdownExport(rich(), '2026-09-10', '₽', ['episode', 'measure', 'session', 'cycle'], old)
    for (const line of ['Позиций нет.', 'Эпизодов нет.', 'Измерений нет.', 'Тренировок нет.']) {
      expect(none).toContain(line)
    }
  })
})

describe('«В этот день» — Р-116', () => {
  const then = '2026-08-10'

  /** По записи каждого вида в один день; порядок в базе — не порядок блока. */
  function oneDay(): Data {
    const data = empty()
    data.tags.push({ id: 'a1', updatedAt: at, name: 'бег', scope: 'activity' })
    data.items.push({ id: 'i1', updatedAt: at, name: 'Стрижка', cat: 'Гигиена', intervalDays: 30 })
    data.cycleEvents.push({ id: 'c1', updatedAt: at, itemId: 'i1', date: then })
    data.sessions.push({ id: 's1', updatedAt: at, activity: 'a1', date: then, durationMin: 30 })
    data.measures.push({ id: 'm1', updatedAt: at, metric: 'weight', date: then, value: 75 })
    data.episodes.push({ id: 'e1', updatedAt: at, title: 'ОРВИ', source: 'self', start: then, end: null, symptoms: [] })
    data.content.push(
      { id: 'k1', updatedAt: at, type: 'film', title: 'Дюна', start: then, end: then, status: 'done', score: 8 },
      // Внесена в список в тот же день: время — в самом id.
      { id: ulid(Date.parse(`${then}T12:00:00`)), updatedAt: at, type: 'book', title: 'Солярис', start: null, end: null, status: 'planned', score: null },
    )
    return data
  }

  const shown = (data: Data) =>
    onThisDay(memories(data, '2026-09-10', '₽'), '2026-09-10', MEMORY_ORDER).flatMap((each) =>
      [...each.shown.map((item) => item.id), ...(each.rest > 0 ? [`и ещё ${each.rest}`] : [])],
    )

  it('контент, болезнь, измерение, тренировка; цикла и «к просмотру» нет', () => {
    // В ленте за тот день — все шесть: проверка не проходит впустую.
    expect(feedItems(oneDay(), '2026-09-10', '₽').filter((item) => item.date === then)).toHaveLength(6)
    expect(memories(oneDay(), '2026-09-10', '₽').map((item) => [item.kind, item.id])).toEqual([
      ['content', 'k1'],
      ['episode', 'e1'],
      ['measure', 'm1'],
      ['session', 's1'],
    ])
  })

  it('порядок видов — тот же и в самом блоке', () => {
    expect(shown(oneDay())).toEqual(['k1', 'e1', 'm1', 'и ещё 1'])
  })

  it('у каждой строки — адрес самой записи', () => {
    expect(memories(oneDay(), '2026-09-10', '₽').map((item) => item.link)).toEqual([
      '/content?open=k1',
      '/episode/e1',
      '/health?open=m1',
      '/health?open=s1',
    ])
  })

  it('удалённые не вспоминаются', () => {
    const data = oneDay()
    const gone = <T extends object>(list: T[]) => list.map((record) => ({ ...record, deleted: true as const }))
    const deleted: Data = {
      ...data,
      content: gone(data.content),
      episodes: gone(data.episodes),
      measures: gone(data.measures),
      sessions: gone(data.sessions),
    }
    expect(memories(deleted, '2026-09-10', '₽')).toEqual([])
  })

  it('пустая база — пусто', () => {
    expect(memories(empty(), '2026-09-10', '₽')).toEqual([])
    expect(shown(empty())).toEqual([])
  })
})

describe('импорт записей — Р-60', () => {
  let counter = 0
  const ctx = () => ({ newId: () => `n${++counter}`, now: at })

  /** Файл из примеров всех разделов — ровно то, что стоит в промпте. */
  function example(): Record<string, unknown> {
    const file: Record<string, unknown> = { format: 'dnevniki-import', version: 1 }
    for (const kind of KIND_ORDER) file[KINDS[kind].import.spec('₽').section] = KINDS[kind].import.spec('₽').example
    return file
  }

  /** База после записи плана. */
  function applied(data: Data, plan: ImportPlan): Data {
    const next = { ...data } as Record<string, unknown[]>
    for (const [store, records] of Object.entries(plan.writes)) {
      next[store] = [...(next[store] ?? []), ...(records ?? [])]
    }
    return next as unknown as Data
  }

  it('промпт называет все разделы, формат и сегодняшнюю дату', () => {
    const prompt = importPrompt('2026-09-11', '₽')
    for (const kind of KIND_ORDER) expect(prompt).toContain(`"${KINDS[kind].import.spec('₽').section}"`)
    expect(prompt).toContain('"format": "dnevniki-import"')
    expect(prompt).toContain('11.09.2026')
  })

  it('промпт называет валюту приложения — Р-135', () => {
    for (const sign of ['zł', '€']) expect(importPrompt('2026-09-11', sign)).toContain(`валюта — ${sign}`)
    expect(importPrompt('2026-09-11', 'zł')).not.toContain('₽')
  })

  it('пример из промпта проходит собственную проверку без единого замечания', () => {
    const plan = planImport(JSON.stringify(example()), empty(), ctx())
    expect(plan.issues).toEqual([])
    // Каждый раздел примера что-то добавил: ни один не разошёлся со своей проверкой.
    for (const store of ['items', 'cycleEvents', 'episodes', 'measures', 'sessions', 'content'] as const) {
      expect(plan.writes[store]?.length ?? 0).toBeGreaterThan(0)
    }
    expect(planTotal(plan)).toBeGreaterThan(5)
  })

  it('повторная загрузка того же файла ничего не удваивает', () => {
    const text = JSON.stringify(example())
    const first = planImport(text, empty(), ctx())
    const again = planImport(text, applied(empty(), first), ctx())
    expect(planTotal(again)).toBe(0)
    expect(again.skipped).toBeGreaterThan(0)
    expect(again.issues).toEqual([])
  })

  it('JSON в блоке ```json с текстом вокруг — как его отдаёт ИИ', () => {
    const text = `Вот файл:\n\`\`\`json\n${JSON.stringify(example())}\n\`\`\`\nНе разобрал: ничего.`
    expect(planImport(text, empty(), ctx()).issues).toEqual([])
  })

  it('незнакомый раздел — в отчёт, остальные разбираются', () => {
    const text = JSON.stringify({
      format: 'dnevniki-import',
      version: 1,
      food: [],
      content: [{ type: 'film', title: 'Дюна', status: 'done' }],
    })
    const plan = planImport(text, empty(), ctx())
    expect(plan.issues.map((issue) => issue.section)).toEqual(['food'])
    expect(plan.writes.content).toHaveLength(1)
  })

  it('копию приложения отправляет к «Восстановить из копии»', () => {
    expect(() => planImport(JSON.stringify({ schemaVersion: 2, data: {} }), empty(), ctx())).toThrow(
      'Восстановить из копии',
    )
  })

  it('не JSON и чужой JSON — внятный отказ', () => {
    expect(() => planImport('привет', empty(), ctx())).toThrow('не JSON')
    expect(() => planImport('{"items": []}', empty(), ctx())).toThrow('dnevniki-import')
  })
})

describe('реестр видов событий — Р-48', () => {
  it('все пять видов событий на месте, Р-19', () => {
    expect(KIND_ORDER).toEqual(['cycle', 'episode', 'measure', 'session', 'content'])
  })

  it('лента собирает все модули, и у каждой строки вид своего модуля', () => {
    const data = empty()
    data.items.push({ id: 'i1', updatedAt: at, name: 'Стрижка', cat: 'Гигиена', intervalDays: null })
    data.cycleEvents.push({ id: 'c1', updatedAt: at, itemId: 'i1', date: '2026-09-01' })
    data.episodes.push({ id: 'e1', updatedAt: at, title: 'ОРВИ', source: 'self', start: '2026-09-02', end: null, symptoms: [] })
    data.measures.push({ id: 'm1', updatedAt: at, metric: 'weight', date: '2026-09-03', value: 75 })
    data.sessions.push({ id: 's1', updatedAt: at, activity: 'a', date: '2026-09-04' })
    data.content.push({ id: 'k1', updatedAt: at, type: 'film', title: 'Дюна', start: '2026-09', end: null, status: 'done', score: 8 })

    const items = feedItems(data, '2026-09-10', '₽')
    expect(items.map((each) => [each.kind, each.id])).toEqual([
      ['cycle', 'c1'],
      ['episode', 'e1'],
      ['measure', 'm1'],
      ['session', 's1'],
      ['content', 'k1'],
    ])
  })

  it('выгрузка — заголовок и раздел на каждый вид даже без данных', () => {
    const text = markdownExport(empty(), '2026-09-10', '₽')
    expect(text.startsWith('# Дневники')).toBe(true)
    expect(text).toContain('Выгрузка от 10.09.2026')
    for (const heading of ['## Циклы', '## Болезни', '## Измерения', '## Тренировки', '## Контент']) {
      expect(text).toContain(heading)
    }
  })

  it('подписи видов не пустые', () => {
    for (const kind of KIND_ORDER) expect(KINDS[kind].label).not.toBe('')
  })
})
