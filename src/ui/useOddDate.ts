import { useRef, useState } from 'react'
import type { DateQuestion } from './oddDate.ts'
import { guardTap } from './tapGuard.ts'

/**
 * Вопрос о необычной дате в форме (Р-129). `question` — что спросить о датах,
 * какие в полях сейчас: поменяли дату — прежнего вопроса больше нет, и
 * прежнее «записать как есть» к новой не относится.
 *
 * Форма зовёт `asks` перед записью: true — спросила, не писать. Показывает
 * вопрос `OddDate` — на месте кнопок формы.
 */
export function useOddDate(question: DateQuestion | null) {
  const [asked, setAsked] = useState<{ text: string; revive: boolean } | null>(null)
  const [agreed, setAgreed] = useState('')
  /** Поле с этой датой: «Поправить дату» ставит в него курсор. */
  const field = useRef<HTMLInputElement>(null)

  return {
    question: question !== null && asked?.text === question.text ? question : null,
    field,
    /** `revive` — писали ли в ответ на «вернуть» (Р-128): повтор пойдёт так же. */
    asks(revive: boolean): boolean {
      if (question === null || question.text === agreed) return false
      // Кнопки сменились под пальцем: второй тап вдогонку не должен согласиться за человека.
      guardTap(() => {})
      setAsked({ text: question.text, revive })
      return true
    },
    fix(): void {
      setAsked(null)
      field.current?.focus()
    },
    /** «Записать как есть»; отдаёт `revive` той попытки. Об этой дате форма больше не спросит. */
    agree(): boolean {
      if (question !== null) setAgreed(question.text)
      setAsked(null)
      return asked?.revive ?? false
    },
  }
}

export type OddDateState = ReturnType<typeof useOddDate>
