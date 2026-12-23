import { describe, expect, it } from 'vitest'
import { finishPatch } from './content.ts'
import { contentFeed, contentMarkdown } from './feed.ts'
import { filterFeed } from '../../shared/core/feed.ts'
import { ulid } from '../../shared/core/id.ts'
import type { ContentEntry } from '../../app/model.ts'

function entry(id: string, over: Partial<ContentEntry> = {}): ContentEntry {
  return {
    id,
    updatedAt: '2026-09-07T00:00:00.000Z',
    type: 'anime',
    title: 'Фрирен',
    start: '2026-09',
    end: null,
    status: 'done',
    score: 8.5,
    ...over,
  }
}

const entries = [
  entry('a', { titleOrig: 'Sousou no Frieren', comment: 'лучшее за год' }),
  entry('b', { title: 'Ведьмак', type: 'series', status: 'dropped', score: null, start: '2026-03-15' }),
  entry('c', { title: 'Дюна', type: 'book', status: 'planned', start: null, score: null }),
  entry('d', { title: 'Кривая', start: 'весной' }),
  entry('e', { title: 'Удалённое', deleted: true }),
  entry('f', { title: 'Смотрю', status: 'active', start: '2026-09-02', score: null }),
]

describe('contentFeed', () => {
  const feed = contentFeed(entries)
  const byId = (id: string) => feed.find((each) => each.id === id)

  it('удалённое и «к просмотру» без читаемого времени в id в ленту не входят — Р-84, Р-93', () => {
    expect(feed.map((each) => each.id).sort()).toEqual(['a', 'b', 'd', 'f'])
  })

  it('месячная дата остаётся месяцем — Р-25', () => {
    expect(byId('a')?.date).toBe('2026-09')
  })

  it('нечитаемая дата отдаётся как есть — Р-34', () => {
    expect(byId('d')?.date).toBe('весной')
  })

  it('в подписи тип, необычный исход и оценка', () => {
    expect(byId('a')?.detail).toBe('аниме · 8,5')
    expect(byId('b')?.detail).toBe('сериал · брошено')
    expect(byId('f')?.detail).toBe('аниме · смотрю')
  })

  it('оригинальное название и комментарий ищутся', () => {
    expect(byId('a')?.extra).toBe('Sousou no Frieren лучшее за год')
  })

  it('тап ведёт к самой записи, а не просто на вкладку — Р-56', () => {
    expect(byId('a')?.link).toBe('/content?open=a')
  })
})

describe('«к просмотру» в ленте — Р-93', () => {
  // Полдень по местному времени: день добавления не уезжает от часового пояса.
  const added = ulid(new Date(2026, 8, 5, 12).getTime())
  const startedId = ulid(new Date(2026, 7, 1, 12).getTime())
  const removedId = ulid(new Date(2026, 8, 6, 12).getTime())
  const feed = contentFeed([
    entry(added, { title: 'Дюна', type: 'film', status: 'planned', start: null, score: null, titleOrig: 'Dune' }),
    entry(startedId, { title: 'Фрирен', status: 'active', start: '2026-09-02', score: null }),
    entry(removedId, { title: 'Удалённое', status: 'planned', start: null, score: null, deleted: true }),
  ])
  const byId = (id: string) => feed.filter((each) => each.id === id)

  it('строка — в день добавления, из времени в id', () => {
    expect(byId(added).map((each) => each.date)).toEqual(['2026-09-05'])
  })

  it('подпись — тип и «к просмотру»', () => {
    expect(byId(added)[0]?.detail).toBe('фильм · к просмотру')
  })

  it('тап ведёт в «Контент», к самой записи', () => {
    expect(byId(added)[0]?.link).toBe(`/content?open=${added}`)
  })

  it('поиск ленты её находит — по названию, подписи и дню добавления', () => {
    for (const query of ['дюна', 'к просмотру', 'dune', '05.09.2026']) {
      expect(filterFeed(feed, { query }).map((each) => each.id)).toEqual([added])
    }
  })

  it('начатая — одной строкой по дате начала, без строки «добавлено»', () => {
    expect(byId(startedId).map((each) => each.date)).toEqual(['2026-09-02'])
  })

  it('удалённая не видна', () => {
    expect(byId(removedId)).toEqual([])
  })
})

describe('contentMarkdown', () => {
  const text = contentMarkdown(entries)

  it('разделы по месяцам, новые сверху', () => {
    expect(text).toContain('### Сентябрь 2026')
    expect(text).toContain('### Март 2026')
    expect(text.indexOf('### Сентябрь 2026')).toBeLessThan(text.indexOf('### Март 2026'))
  })

  it('день — только когда известен', () => {
    expect(text).toContain('- 15.03.2026 · Ведьмак — сериал · брошено')
    expect(text).toContain('- Фрирен (Sousou no Frieren) — аниме · 8,5 — просмотрено — лучшее за год')
  })

  it('«к просмотру» — своим разделом в конце', () => {
    expect(text).toContain('### К просмотру')
    expect(text.indexOf('### К просмотру')).toBeGreaterThan(text.indexOf('### Март 2026'))
    expect(text).toContain('- Дюна — книга')
  })

  it('нечитаемая дата названа, а не спрятана', () => {
    expect(text).toContain('### Без даты')
    expect(text).toContain('дата не разобрана: «весной»')
  })

  it('удалённое не выгружается', () => {
    expect(text).not.toContain('Удалённое')
  })
})

describe('contentMarkdown за период', () => {
  // Неделя 04–10.09.2026: первый и последний день — внутри, 03.09 — снаружи.
  const week = { from: '2026-09-04', to: '2026-09-10' }
  const day = '2026-09-10'
  const list = [
    entry('a', { title: 'Кончил в первый день', start: '2026-08-01', end: '2026-09-04' }),
    entry('b', { title: 'Кончил за день до', start: '2026-08-01', end: '2026-09-03' }),
    entry('c', { title: 'Начал в последний день', start: '2026-09-10', status: 'active', score: null }),
    entry('d', { title: 'Смотрю с весны', start: '2026-03-01', status: 'active', score: null }),
    entry('e', { title: 'Месяц сентябрь', start: '2026-09' }),
    entry('f', { title: 'Месяц август', start: '2026-08' }),
    entry('g', { title: 'Конец месяцем', start: '2026-07-01', end: '2026-09' }),
    entry('h', { title: 'Дюна', type: 'book', status: 'planned', start: null, score: null }),
    entry('i', { title: 'Кривая', start: 'весной' }),
    entry('j', { title: 'Брошен до', start: '2026-09-03', status: 'dropped', score: null }),
  ]
  const text = contentMarkdown(list, day, week)

  it('граница периода — внутри, день до — снаружи', () => {
    expect(text).toContain('Кончил в первый день')
    expect(text).toContain('Начал в последний день')
    expect(text).not.toContain('Кончил за день до')
    expect(text).not.toContain('Брошен до')
  })

  it('«смотрю» без конца — по сегодня', () => {
    expect(text).toContain('Смотрю с весны')
  })

  it('начато до периода, «Досмотрел» нажат в нём — внутри (Р-103)', () => {
    const watching = entry('k', {
      title: 'Сериал с ноября',
      start: '2026-11-02',
      status: 'active',
      score: null,
      updatedAt: '2026-11-02T10:00:00.000Z',
    })
    const finished = { ...watching, ...finishPatch(watching, 'done', '2026-12-20') }
    const lately = { from: '2026-12-17', to: '2026-12-23' }
    expect(contentMarkdown([finished], '2026-12-23', lately)).toContain('Сериал с ноября')
  })

  it('месячная дата, задевшая период, — внутри', () => {
    expect(text).toContain('Месяц сентябрь')
    expect(text).toContain('Конец месяцем')
    expect(text).not.toContain('Месяц август')
  })

  it('«к просмотру» — всегда целиком', () => {
    expect(text).toContain('### К просмотру')
    expect(text).toContain('- Дюна — книга')
    expect(contentMarkdown(list, day, { from: '2020-01-01', to: '2020-01-07' })).toContain('- Дюна — книга')
  })

  it('кривая дата — только во всём времени', () => {
    expect(text).not.toContain('Кривая')
    expect(contentMarkdown(list)).toContain('Кривая')
  })

  it('пусто за период — та же строка', () => {
    expect(contentMarkdown(list.slice(0, 2), day, { from: '2020-01-01', to: '2020-01-07' })).toContain(
      'Записей нет.',
    )
  })
})
