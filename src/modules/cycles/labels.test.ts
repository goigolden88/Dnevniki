import { describe, expect, it } from 'vitest'
import { cyclePreset, cycleState, templateState } from './cycles.ts'
import type { CycleEvent, CycleItem, Template } from '../../app/model.ts'
import {
  barPercent,
  detailText,
  divergence,
  dueNotice,
  formatMoney,
  foundText,
  markNote,
  overdueNotice,
  parseInterval,
  parsePrice,
  pauseNote,
  pauseText,
  soonLine,
  spentText,
  statusText,
  templateButtonText,
  templateLabel,
} from './labels.ts'

function item(over: Partial<CycleItem> = {}): CycleItem {
  return {
    id: 'i1',
    updatedAt: '2026-09-07T00:00:00.000Z',
    name: 'Щётка',
    cat: 'Гигиена',
    intervalDays: null,
    ...over,
  }
}

function event(date: string): CycleEvent {
  return { id: `e${date}`, updatedAt: '2026-09-07T00:00:00.000Z', itemId: 'i1', date }
}

const monthly = [event('2026-06-01'), event('2026-07-01'), event('2026-07-31'), event('2026-08-30')]

describe('divergence', () => {
  it('считает, во сколько раз факт расходится с задуманным', () => {
    const gap = divergence(cycleState(item({ intervalDays: 90 }), monthly, '2026-09-07'))
    expect(gap).toEqual({ manual: 90, history: 30, times: 3 })
  })

  it('молчит, когда интервал не задан руками', () => {
    expect(divergence(cycleState(item(), monthly, '2026-09-07'))).toBeNull()
  })

  it('молчит, когда истории ещё не хватает', () => {
    expect(
      divergence(cycleState(item({ intervalDays: 90 }), [event('2026-08-01')], '2026-09-07')),
    ).toBeNull()
  })

  it('молчит при совпадении день в день', () => {
    expect(divergence(cycleState(item({ intervalDays: 30 }), monthly, '2026-09-07'))).toBeNull()
  })
})

describe('soonLine — строка «Скоро» (Р-114)', () => {
  /** Срок — 4, 5, 6… января: последняя отметка 5, 6, 7… декабря, раз в 30 дней. */
  const soon = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const date = `2026-12-${String(5 + i).padStart(2, '0')}`
      return cycleState(item({ id: `i${i}`, name: `П${i}`, intervalDays: 30 }), [{ ...event(date), itemId: `i${i}` }], '2026-12-24')
    })
  const text = (count: number, priceOf: (id: string) => number | null = () => null) =>
    soonLine(soon(count), priceOf, '₽')
      .map((each) => each.name + each.tail)
      .join('')

  it('названия со сроками, последнее без запятой', () => {
    expect(text(1)).toBe('П0 — 04.01')
    expect(text(2)).toBe('П0 — 04.01, П1 — 05.01')
  })

  it('три — все по имени, больше — «и ещё N»', () => {
    expect(text(3)).toBe('П0 — 04.01, П1 — 05.01, П2 — 06.01')
    expect(text(5)).toBe('П0 — 04.01, П1 — 05.01, П2 — 06.01 и ещё 2')
  })

  it('цена есть — в скобках, нет — скобок нет; ноль — тоже цена', () => {
    const prices: Record<string, number> = { i0: 1900, i2: 0 }
    expect(text(4, (id) => prices[id] ?? null)).toBe(
      `П0 — 04.01 (в прошлый раз 1${NBSP}900${NBSP}₽), П1 — 05.01, П2 — 06.01 (в прошлый раз 0${NBSP}₽) и ещё 1`,
    )
  })

  it('никого — пусто', () => {
    expect(soonLine([], () => null, '₽')).toEqual([])
  })
})

describe('foundText — строка под полем лупы, Р-134', () => {
  it('сколько нашлось, не нашлось, поле пустое', () => {
    expect(foundText('фильтр', 1)).toBe('Нашлось: 1 позиция')
    expect(foundText('фильтр', 3)).toBe('Нашлось: 3 позиции')
    expect(foundText(' Фильтр ', 0)).toBe('Не нашлось: „Фильтр“')
    expect(foundText('  ', 0)).toBe('Позиция, категория или группа')
  })
})

describe('statusText', () => {
  it('различает «нет срока» и «мало отметок» — причины разные', () => {
    const one = cycleState(item(), [event('2026-08-01')], '2026-09-07')
    const three = cycleState(item(), monthly.slice(0, 3), '2026-09-07')
    expect(statusText(one)).toBe('срок не задан')
    expect(statusText(three)).toBe('мало отметок')
  })
})

describe('«Отложить» словами — Р-118', () => {
  // Срок по отметке — 11 сентября.
  const at = (pausedUntil: string | null, now: string) =>
    cycleState(item({ intervalDays: 10, pausedUntil }), [event('2026-09-01')], now)

  it('до даты, в сам день и на следующий', () => {
    expect(statusText(at('2027-04-15', '2026-09-20'))).toBe('отложено до 15.04')
    expect(detailText(at('2027-04-15', '2026-09-20'))).toBe('19 дней назад')
    expect(statusText(at('2027-04-15', '2027-04-15'))).toBe('срок сегодня')
    expect(statusText(at('2027-04-15', '2027-04-16'))).toBe('перебор 1 день')
    expect(detailText(at('2027-04-15', '2027-04-16'))).toContain('срок был 15.04')
  })

  it('через год и дальше — с годом', () => {
    expect(statusText(at('2027-09-19', '2026-09-20'))).toBe('отложено до 19.09')
    expect(statusText(at('2027-09-20', '2026-09-20'))).toBe('отложено до 20.09.2027')
  })

  it('полоса до даты пустая, в день даты полная', () => {
    expect(barPercent(at('2027-04-15', '2026-09-20'))).toBe(0)
    expect(barPercent(at('2027-04-15', '2027-04-15'))).toBe(100)
  })

  it('на кнопке — дата, под полем — почему нельзя', () => {
    const early = at(null, '2026-09-05')
    expect(pauseText('На неделю', '2026-12-31', early)).toBe('На неделю · 31.12')
    expect(pauseNote(early, '2026-09-10', '2026-09-05')).toBe('Срок и так 11.09')
    expect(pauseNote(at(null, '2026-09-20'), '2026-09-20', '2026-09-20')).toContain('позже сегодняшнего')
    expect(pauseNote(early, '', '2026-09-05')).toBe('Дата пустая — выбери день')
    expect(pauseNote(early, '2026-09-12', '2026-09-05')).toBe('')
  })

  it('«Просрочено» отложенную не называет', () => {
    expect(overdueNotice([at('2027-04-15', '2026-09-20')])).toBeNull()
  })
})

/** Неразрывный пробел из `formatMoney`. Записан кодом, чтобы не спутать
 *  его в исходнике теста с обычным. */
const NBSP = '\u00A0'

describe('parsePrice', () => {
  it('берёт обычное число', () => {
    expect(parsePrice('700', '₽')).toBe(700)
  })

  it('терпит пробелы, запятую и знак рубля — цену вводят так, как в чеке', () => {
    expect(parsePrice('1 829', '₽')).toBe(1829)
    expect(parsePrice('1829,50', '₽')).toBe(1829.5)
    expect(parsePrice('700 ₽', '₽')).toBe(700)
    expect(parsePrice('700 руб.', '₽')).toBe(700)
  })

  it('терпит знак своей валюты, рубль — при любой, чужой — нет (Р-135)', () => {
    expect(parsePrice('1 829,50 zł', 'zł')).toBe(1829.5)
    expect(parsePrice('€700', '€')).toBe(700)
    expect(parsePrice('700 ₽', 'zł')).toBe(700)
    expect(parsePrice('700 руб.', 'zł')).toBe(700)
    expect(parsePrice('700 $', 'zł')).toBeNull()
  })

  it('пустое поле — это «цены нет», а не ошибка', () => {
    expect(parsePrice('', '₽')).toBeNull()
    expect(parsePrice('   ', '₽')).toBeNull()
  })

  it('мусор и отрицательное отвергает, а не превращает в ноль', () => {
    expect(parsePrice('дорого', '₽')).toBeNull()
    expect(parsePrice('-100', '₽')).toBeNull()
    expect(parsePrice('12abc', '₽')).toBeNull()
  })

  it('ноль принимает: замена по гарантии — тоже факт', () => {
    expect(parsePrice('0', '₽')).toBe(0)
  })

  it('копейки округляет до двух знаков', () => {
    expect(parsePrice('10,555', '₽')).toBe(10.56)
  })
})

describe('parseInterval', () => {
  it('целое число дней, пробелы по краям и слово после числа', () => {
    for (const text of ['45', ' 45 ', '45 дней', '45 дн.', '45дн']) expect(parseInterval(text)).toBe(45)
    expect(parseInterval('1 день')).toBe(1)
    expect(parseInterval('2 дня')).toBe(2)
  })

  it('пустое поле — срок по истории', () => {
    expect(parseInterval('')).toBeNull()
    expect(parseInterval('   ')).toBeNull()
  })

  it('остальное — не понято, а не «по истории»', () => {
    for (const text of ['4,5', '4.5', '0', '-3', 'месяц', '45 лет', '1e3']) {
      expect(parseInterval(text)).toBe('bad')
    }
  })
})

describe('markNote — что сказать под «Отметкой задним числом»', () => {
  const mark = { ...event('2026-12-23'), price: 500 }

  it('новая отметка — молчит', () => {
    expect(markNote({ kind: 'new' }, '2026-12-23', 700, '₽')).toBe('')
  })

  it('цена ушла в стоящую отметку', () => {
    expect(markNote({ kind: 'price', mark, price: 700 }, '2026-12-23', 700, '₽')).toBe(
      `Цена 700${NBSP}₽ — у отметки 23.12.2026`,
    )
  })

  it('день занят: с ценой — называет её и где поправить', () => {
    expect(markNote({ kind: 'taken', price: 500 }, '2026-12-23', 700, '₽')).toBe(
      `На 23.12.2026 отметка уже есть, цена 500${NBSP}₽. Поправить — тапом по цене в «Истории»`,
    )
  })

  it('день занят, цену не вводили — без цены', () => {
    expect(markNote({ kind: 'taken', price: 500 }, '2026-12-23', null, '₽')).toBe('На 23.12.2026 отметка уже есть')
    expect(markNote({ kind: 'taken', price: null }, '2026-12-23', null, '₽')).toBe('На 23.12.2026 отметка уже есть')
  })
})

describe('formatMoney', () => {
  it('разделяет разряды неразрывным пробелом', () => {
    expect(formatMoney(6118, '₽')).toBe(`6${NBSP}118${NBSP}₽`)
    expect(formatMoney(700, '₽')).toBe(`700${NBSP}₽`)
    expect(formatMoney(1234567, '₽')).toBe(`1${NBSP}234${NBSP}567${NBSP}₽`)
  })

  it('копейки показывает только когда они есть', () => {
    expect(formatMoney(1829, '₽')).toBe(`1${NBSP}829${NBSP}₽`)
    expect(formatMoney(1829.5, '₽')).toBe(`1${NBSP}829,50${NBSP}₽`)
    expect(formatMoney(0, '₽')).toBe(`0${NBSP}₽`)
  })

  it('знак — какой дали, число от него не меняется (Р-135)', () => {
    expect(formatMoney(1829.5, 'zł')).toBe(`1${NBSP}829,50${NBSP}zł`)
    expect(formatMoney(700, '$')).toBe(`700${NBSP}$`)
  })
})

describe('spentText', () => {
  it('называет число отметок и склоняет его', () => {
    expect(spentText({ sum: 700, priced: 1, marks: 1 }, '₽')).toBe(`700${NBSP}₽ за 1 отметку`)
    expect(spentText({ sum: 2800, priced: 4, marks: 4 }, '₽')).toBe(`2${NBSP}800${NBSP}₽ за 4 отметки`)
    expect(spentText({ sum: 3500, priced: 5, marks: 5 }, '₽')).toBe(`3${NBSP}500${NBSP}₽ за 5 отметок`)
  })

  it('говорит «из скольких», когда цена проставлена не везде', () => {
    expect(spentText({ sum: 6118, priced: 4, marks: 33 }, '₽')).toBe(
      `6${NBSP}118${NBSP}₽ за 4 отметки из 33`,
    )
  })

  it('молчит, когда цен нет ни одной: «0 ₽ за 0 отметок» ничего не сообщает', () => {
    expect(spentText({ sum: 0, priced: 0, marks: 12 }, '₽')).toBe('')
  })
})

describe('быстрые кнопки — Р-49', () => {
  const cut = item({ id: 'c1', name: 'Стрижка' })
  const filter = item({ id: 'f1', name: 'Барьер 3 стадии' })
  const second = item({ id: 'f2', name: 'Барьер 2 стадия' })

  function template(marks: { itemId: string; price?: number }[], label = ''): Template {
    return {
      id: 't1',
      updatedAt: '2026-09-07T00:00:00.000Z',
      label,
      kind: 'cycle',
      preset: cyclePreset(marks),
      order: 0,
    }
  }

  const state = (t: Template) => templateState(t, [cut, filter, second], [], '2026-09-10')

  it('без своего названия кнопка называется позициями через плюс', () => {
    const both = state(template([{ itemId: 'f1' }, { itemId: 'f2' }]))
    expect(templateLabel(both)).toBe('Барьер 3 стадии + Барьер 2 стадия')
  })

  it('своё название побеждает, пробелы по краям не в счёт', () => {
    const both = state(template([{ itemId: 'f1' }, { itemId: 'f2' }], '  Барьер целиком '))
    expect(templateLabel(both)).toBe('Барьер целиком')
    expect(templateLabel(state(template([{ itemId: 'c1' }], '   ')))).toBe('Стрижка')
  })

  it('цена на кнопке — только у одиночной позиции и только если она есть', () => {
    expect(templateButtonText(state(template([{ itemId: 'c1', price: 700 }])), '₽')).toBe(
      `Стрижка · ${formatMoney(700, '₽')}`,
    )
    expect(templateButtonText(state(template([{ itemId: 'c1' }])), '₽')).toBe('Стрижка')
    expect(
      templateButtonText(state(template([{ itemId: 'f1', price: 2500 }, { itemId: 'f2', price: 1089 }])), '₽'),
    ).toBe('Барьер 3 стадии + Барьер 2 стадия')
  })
})

describe('overdueNotice — Р-50', () => {
  const day = '2026-09-10'
  const long = [event('2026-07-01')]
  const overdue = (name: string, id: string) =>
    cycleState(item({ id, name, intervalDays: 10 }), long.map((e) => ({ ...e, itemId: id })), day)

  it('напоминать не о чем — null', () => {
    const fresh = cycleState(item({ intervalDays: 30 }), [event('2026-09-01')], day)
    expect(overdueNotice([fresh])).toBeNull()
    expect(overdueNotice([])).toBeNull()
  })

  it('одна позиция — в заголовке, перебор в тексте', () => {
    expect(overdueNotice([overdue('Таймер полива', 'a')])).toEqual({
      title: 'Просрочено: Таймер полива',
      body: 'перебор 61 день',
    })
  })

  it('«подходит к сроку» не напоминается', () => {
    const due = cycleState(item({ intervalDays: 10 }), [event('2026-09-01')], day)
    expect(due.status).toBe('due')
    expect(overdueNotice([due])).toBeNull()
  })

  it('несколько — число в заголовке и не больше пяти строк списка', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => overdue(`Позиция ${id}`, id))
    const notice = overdueNotice(many)
    expect(notice?.title).toBe('Просрочено 7 позиций')
    expect(notice?.body.split('\n')).toHaveLength(6)
    expect(notice?.body.split('\n').at(-1)).toBe('и ещё 2')
  })
})

describe('dueNotice — «Пора», Р-106', () => {
  const due = (name: string, id: string, day = '2026-09-11') =>
    cycleState(item({ id, name, intervalDays: 10 }), [{ ...event('2026-09-01'), itemId: id }], day)

  it('срока сегодня нет — null', () => {
    expect(dueNotice([])).toBeNull()
  })

  it('одна — в заголовке, тап на позицию', () => {
    expect(dueNotice([due('Стрижка', 'a')])).toEqual({
      title: 'Пора: Стрижка',
      body: 'срок сегодня',
      target: '/cycle/a',
    })
  })

  it('дошло на день позже — сказано, что срок был вчера', () => {
    expect(dueNotice([due('Стрижка', 'a', '2026-09-12')])?.body).toBe('перебор 1 день')
  })

  it('несколько — до трёх названий и «и ещё N», тап на «Сейчас»', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((id) => due(`Позиция ${id}`, id))
    expect(dueNotice(many)).toEqual({
      title: 'Пора: 5 позиций',
      body: 'Позиция a\nПозиция b\nПозиция c\nи ещё 2',
      target: '/',
    })
    expect(dueNotice(many.slice(0, 3))?.body).toBe('Позиция a\nПозиция b\nПозиция c')
  })
})
