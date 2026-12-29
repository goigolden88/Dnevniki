import { describe, expect, it } from 'vitest'
import {
  averageText,
  closedText,
  contentNotice,
  duplicateText,
  entriesText,
  entryText,
  formatScore,
  foundText,
  monthHeading,
  monthsText,
  peakMonthText,
  periodText,
  staleNotice,
  staleText,
  startedText,
  statusLabel,
  typeCountText,
  typeLabel,
  unratedText,
} from './labels.ts'
import { contentStats } from './content.ts'
import type { ContentEntry } from '../../app/model.ts'

const T = '2026-09-07T00:00:00.000Z'

function entry(over: Partial<ContentEntry> = {}): ContentEntry {
  return {
    id: 'c1',
    updatedAt: T,
    type: 'anime',
    title: 'Магическая битва 3',
    start: '2026-01',
    end: null,
    status: 'done',
    score: 7,
    ...over,
  }
}

describe('duplicateText', () => {
  it('нет совпадений — пусто', () => {
    expect(duplicateText([])).toBe('')
  })

  it('называет запись и её состояние', () => {
    const text = duplicateText([entry({ title: 'Фрирен', status: 'planned' })])
    expect(text).toBe('Такая запись уже есть: «Фрирен» — аниме, к просмотру.')
  })

  it('несколько записей — списком', () => {
    const text = duplicateText([
      entry({ title: 'Фрирен', status: 'done' }),
      entry({ id: 'c2', title: 'фрирен', type: 'series', status: 'dropped' }),
    ])
    expect(text).toBe(
      'Такие записи уже есть: «Фрирен» — аниме, просмотрено; «фрирен» — сериал, брошено.',
    )
  })
})

describe('closedText — строка после «Досмотрел» и «Бросил», Р-104', () => {
  const TODAY = '2026-09-11'

  it('день тапа — сегодня', () => {
    expect(closedText(entry({ status: 'done', end: TODAY }), TODAY)).toBe('Досмотрено сегодня')
    expect(closedText(entry({ status: 'dropped', end: TODAY }), TODAY)).toBe('Брошено сегодня')
  })

  it('зависшая — день не записан', () => {
    expect(closedText(entry({ status: 'done', end: null }), TODAY)).toBe('Досмотрено, день не записан')
  })

  it('другая дата называется как есть', () => {
    expect(closedText(entry({ status: 'done', end: '2026-09-10' }), TODAY)).toBe('Досмотрено: 10.09.2026')
    expect(closedText(entry({ status: 'done', end: '2026-07' }), TODAY)).toBe('Досмотрено: июль 2026')
  })
})

describe('«Ещё смотришь?» — Р-58', () => {
  it('строка на карточке', () => {
    expect(staleText(94)).toBe('без новостей 94 дня')
  })

  it('спрашивать не о чем — молчит', () => {
    expect(staleNotice([])).toBeNull()
  })

  it('одна запись — вопрос с названием, тап к самой записи', () => {
    const notice = staleNotice([{ entry: entry({ id: 'c1', title: 'Забытый сериал' }), days: 103 }])
    expect(notice).toEqual({
      title: 'Ещё смотришь?',
      body: 'Забытый сериал — без новостей 103 дня. Досмотрел, бросил или ещё смотришь?',
      target: '/content?open=c1',
    })
  })

  it('несколько — списком не длиннее пяти, тап на «Контент»', () => {
    const many = Array.from({ length: 7 }, (_, index) => ({
      entry: entry({ id: `c${index}`, title: `Сериал ${index}` }),
      days: 100 - index,
    }))
    const notice = staleNotice(many)
    const lines = notice?.body.split('\n') ?? []
    expect(notice?.target).toBe('/content')
    expect(lines).toHaveLength(7)
    expect(lines[5]).toBe('и ещё 2')
    expect(lines[6]).toBe('Досмотрел, бросил или ещё смотришь?')
  })
})

describe('«Ещё смотришь?» с просмотренным без оценки', () => {
  const stale = { entry: entry({ id: 's1', title: 'Забытый сериал', status: 'active' }), days: 103 }
  const dune = entry({ id: 'u1', title: 'Дюна', score: null })
  const shogun = entry({ id: 'u2', title: 'Шогун', score: null })

  it('ни зависшего, ни без оценки — молчит', () => {
    expect(contentNotice([], [])).toBeNull()
    expect(unratedText([])).toBe('')
  })

  it('только без оценки — одна часть, тап на «Контент»', () => {
    expect(contentNotice([], [dune, shogun])).toEqual({
      title: 'Без оценки',
      body: 'Без оценки — 2: Дюна, Шогун. Поставь оценку',
      target: '/content',
    })
  })

  it('одна запись без оценки — тап к её карточке', () => {
    expect(contentNotice([], [dune])?.target).toBe('/content?open=u1')
  })

  it('только зависшее — как было', () => {
    expect(contentNotice([stale], [])).toEqual(staleNotice([stale]))
  })

  it('обе части — обе в тексте, тап на «Контент»', () => {
    expect(contentNotice([stale], [dune])).toEqual({
      title: 'Ещё смотришь?',
      body:
        'Забытый сериал — без новостей 103 дня. Досмотрел, бросил или ещё смотришь?\n' +
        'Без оценки — 1: Дюна. Поставь оценку',
      target: '/content',
    })
  })

  it('длинный список без оценки — пять названий и «и ещё»', () => {
    const many = Array.from({ length: 7 }, (_, index) => entry({ id: `u${index}`, title: `Фильм ${index}`, score: null }))
    expect(unratedText(many)).toBe(
      'Без оценки — 7: Фильм 0, Фильм 1, Фильм 2, Фильм 3, Фильм 4 и ещё 2. Поставь оценку',
    )
  })
})

describe('типы', () => {
  it('название типа по-русски', () => {
    expect(typeLabel('anime')).toBe('Аниме')
    expect(typeLabel('course')).toBe('Курс')
  })

  it('склоняет по числу', () => {
    expect(typeCountText({ type: 'series', count: 1 })).toBe('1 сериал')
    expect(typeCountText({ type: 'series', count: 3 })).toBe('3 сериала')
    expect(typeCountText({ type: 'series', count: 19 })).toBe('19 сериалов')
    expect(typeCountText({ type: 'game', count: 3 })).toBe('3 игры')
  })

  it('аниме не склоняется, и это не ошибка', () => {
    expect(typeCountText({ type: 'anime', count: 1 })).toBe('1 аниме')
    expect(typeCountText({ type: 'anime', count: 27 })).toBe('27 аниме')
  })
})

describe('статусы', () => {
  it('все четыре названы по-русски', () => {
    expect(statusLabel('planned')).toBe('к просмотру')
    expect(statusLabel('active')).toBe('смотрю')
    expect(statusLabel('done')).toBe('просмотрено')
    expect(statusLabel('dropped')).toBe('брошено')
  })
})

describe('formatScore', () => {
  it('целая оценка без хвоста, дробная с запятой', () => {
    expect(formatScore(7)).toBe('7')
    expect(formatScore(7.5)).toBe('7,5')
    expect(formatScore(6.4)).toBe('6,4')
  })
})

describe('entryText', () => {
  it('тип, месяц и оценка', () => {
    expect(entryText(entry())).toBe('аниме · январь 2026 · 7')
  })

  it('полный день показывается днём — Р-25', () => {
    expect(entryText(entry({ start: '2026-01-05' }))).toBe('аниме · 05.01.2026 · 7')
  })

  it('без оценки — без хвоста', () => {
    expect(entryText(entry({ status: 'active', score: null }))).toBe('аниме · январь 2026')
  })

  it('без даты — только тип: у «к просмотру» даты нет по определению', () => {
    expect(entryText(entry({ status: 'planned', start: null, score: null }))).toBe('аниме')
  })

  it('брошенное называется брошенным', () => {
    expect(entryText(entry({ status: 'dropped', score: 4 }))).toBe('аниме · январь 2026 · брошено · 4')
  })

  it('нечитаемая дата называется прямо, а не прячется', () => {
    const text = entryText(entry({ start: 'прошлой весной' }))
    expect(text).toContain('дата не разобрана')
    expect(text).toContain('прошлой весной')
  })
})

describe('startedText', () => {
  const stats = (entries: ContentEntry[]) => contentStats(entries, '2026')

  it('начато и закончено вместе', () => {
    const text = startedText(
      stats([
        entry({ id: '1', status: 'done' }),
        entry({ id: '2', status: 'done' }),
        entry({ id: '3', status: 'active', score: null }),
      ]),
    )
    expect(text).toBe('Начато 3 · закончено 2 · смотрю 1')
  })

  it('брошенное называется отдельно', () => {
    const text = startedText(
      stats([entry({ id: '1', status: 'done' }), entry({ id: '2', status: 'dropped' })]),
    )
    expect(text).toBe('Начато 2 · закончено 2 · из них брошено 1')
  })

  it('нулевые части не показываются', () => {
    expect(startedText(stats([entry({ status: 'done' })]))).toBe('Начато 1 · закончено 1')
  })

  it('пусто, когда за период ничего не начато', () => {
    expect(startedText(stats([]))).toBe('')
  })
})

describe('averageText', () => {
  it('среднее идёт с числом записей — Р-38', () => {
    const text = averageText(
      contentStats(
        [
          entry({ id: '1', score: 7 }),
          entry({ id: '2', score: 6 }),
          entry({ id: '3', score: null, status: 'active' }),
        ],
        '2026',
      ),
    )
    expect(text).toBe('Средняя оценка 6,5 — по 2 записям из 3')
  })

  it('когда оценены все, второе число не дублируется', () => {
    const text = averageText(
      contentStats([entry({ id: '1', score: 7 }), entry({ id: '2', score: 6 })], '2026'),
    )
    expect(text).toBe('Средняя оценка 6,5 — по 2 записям')
  })

  it('одна запись склоняется правильно', () => {
    expect(averageText(contentStats([entry({ score: 8 })], '2026'))).toBe(
      'Средняя оценка 8 — по 1 записи',
    )
  })

  it('пусто, когда оценок нет вовсе', () => {
    expect(averageText(contentStats([entry({ score: null, status: 'active' })], '2026'))).toBe('')
  })
})

describe('entriesText', () => {
  it('склоняет записи по числу', () => {
    expect(entriesText(1)).toBe('1 запись')
    expect(entriesText(2)).toBe('2 записи')
    expect(entriesText(12)).toBe('12 записей')
  })
})

describe('foundText — строка над найденным лупой, Р-133', () => {
  it('сколько нашлось, не нашлось, поле пустое', () => {
    expect(foundText('маяк', 2)).toBe('Нашлось: 2 записи')
    expect(foundText(' Маяк ', 0)).toBe('Не нашлось: „Маяк“')
    expect(foundText('  ', 0)).toContain('Ищет по всем записям')
  })
})

describe('monthHeading', () => {
  it('месяц с прописной — это заголовок, а не часть фразы', () => {
    expect(monthHeading('2026-01')).toBe('Январь 2026')
    expect(monthHeading('2026-09')).toBe('Сентябрь 2026')
  })

  it('записи без даты собираются под своим заголовком, а не прячутся', () => {
    expect(monthHeading(null)).toBe('Без даты')
  })
})

describe('monthsText и periodText', () => {
  it('сплошные месяцы пишутся отрезком', () => {
    expect(monthsText([1, 2, 3])).toBe('янв–мар')
    expect(monthsText([3])).toBe('мар')
    expect(monthsText([1, 2, 3, 5])).toBe('янв–мар, май')
  })

  it('пусто, когда месяцы не выбраны: говорить не о чем', () => {
    expect(monthsText([])).toBe('')
  })

  it('период называется словами', () => {
    expect(periodText('2026', [])).toBe('2026')
    expect(periodText('2026', [3, 4, 5])).toBe('2026, мар–май')
    expect(periodText(null, [])).toBe('всё время')
    expect(periodText(null, [1])).toBe('всё время, янв')
  })
})

describe('peakMonthText', () => {
  const at = (months: string[]) =>
    contentStats(
      months.map((start, index) => entry({ id: String(index), start })),
      '2026',
    )

  it('называет месяц, в котором начато больше всего', () => {
    expect(peakMonthText(at(['2026-04', '2026-04', '2026-01']))).toBe(
      'Плотнее всего апрель — 2 записи',
    )
  })

  it('молчит при ничьей: «самый плотный» из двух одинаковых — неправда', () => {
    expect(peakMonthText(at(['2026-01', '2026-01', '2026-04', '2026-04']))).toBe('')
  })

  it('молчит, когда в каждом месяце по одной: сравнивать нечего', () => {
    expect(peakMonthText(at(['2026-01', '2026-04']))).toBe('')
  })

  it('молчит на пустом периоде', () => {
    expect(peakMonthText(at([]))).toBe('')
  })
})
