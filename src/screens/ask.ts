/**
 * «Спросить ИИ» (Я-50 «FamilyCore»): что «Дневники» дают общему экрану
 * ядра — готовые вопросы, разделы, оговорку и markdown за период.
 *
 * Чистые константы и функции: экран — `Ask.tsx`, сборка текста — ядра.
 */

import type { DateStr, Period } from '../shared/core/dates.ts'
import type { EventKind } from '../app/model.ts'
import { isAllTime, type AskQuestion } from '../shared/core/ask.ts'
import type { AskSection } from '../shared/screens/AskAi.tsx'
import { KIND_ORDER, KINDS, markdownExport, type Data } from '../registry.ts'

/** Вопрос «Дневников»: разделы — виды событий, опечатку поймает компилятор. */
type Question = AskQuestion & { sections: readonly EventKind[] }

/**
 * Готовые вопросы; «Свой вопрос» ядро добавляет само. Цифр в текстах нет (Р-65).
 * У каждого свой период и разделы (Р-117): вкус виден по годам, ход измерений —
 * за квартал, а не за неделю.
 */
export const ASK_QUESTIONS: readonly Question[] = [
  {
    id: 'health',
    label: 'Здоровье и тренировки',
    span: 'quarter',
    sections: ['episode', 'measure', 'session'],
    text:
      'Это мои записи о здоровье за период: болезни, измерения, тренировки. Разбери их: как ' +
      'менялись измерения, насколько регулярны тренировки, есть ли связь между болезнями, ' +
      'нагрузкой и самочувствием. Что стоит изменить? Ты не врач: где нужен врач, так и скажи ' +
      'и подскажи, о чём его спросить. Скажи, в чём сомневаешься: где записей мало и выводы ' +
      'ненадёжны.',
  },
  {
    id: 'content',
    label: 'Что смотреть дальше',
    span: 'all',
    sections: ['content'],
    text:
      'Это мой контент — аниме, сериалы, фильмы, игры, книги, курсы — с оценками ' +
      'и комментариями, и мой список «к просмотру». Что мне нравится, а что я бросаю? ' +
      'Посоветуй, что взять следующим — из списка и вне его, — и почему.',
  },
]

/** Разделы — виды событий, в порядке выгрузки; у «Своего вопроса» ядро выбирает все. */
export const ASK_SECTIONS: readonly AskSection[] = KIND_ORDER.map((kind) => ({
  id: kind,
  label: KINDS[kind].label,
}))

/** Чего приложение не знает — оговорка для ИИ, чтобы не делал выводов из пустоты. */
export const ASK_UNKNOWN =
  'День без записи о тренировке — «не тренировался» или «не записал»: приложение их не ' +
  'различает. Измерения — только внесённые руками. Сон, питание и время здесь не ведутся: ' +
  'еда — в «Трапезе», время — в «Делу Время». Даты контента бывают с точностью до месяца.'

/**
 * Markdown за период и выбранные разделы — та же выгрузка, что в «Настройках».
 * «Всё время» — выгрузка без периода: в промежуток, даже самый длинный,
 * записи без даты и с неразобранной датой не попадают.
 */
export function askMarkdown(
  data: Data,
  day: DateStr,
  period: Period,
  sections: readonly string[],
  currency: string,
): string {
  const kinds = KIND_ORDER.filter((kind) => sections.includes(kind))
  return markdownExport(data, day, currency, kinds, isAllTime(period) ? null : period)
}
