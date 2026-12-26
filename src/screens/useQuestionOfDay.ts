import { useEffect, useState } from 'react'
import { db } from '../app/core.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { questionOfDay, type TodayFact } from './facts.ts'

/** Ключ памяти «Заголовка» в `settings`. Пишет её ядро (`shared/screens/Headline.tsx`), здесь она только читается. */
const HEADLINE_KEY = 'headline'

/**
 * О чём сегодня вопрос (Р-129): id факта, null — ни о чём, undefined — память
 * показа ещё не прочитана.
 *
 * Найденный держится до конца дня: ответили «Жду» — первой в разборе стала
 * другая запись, а вопрос сегодня уже был. Иначе предложение, которое стоит
 * крупно, сменилось бы посреди дня.
 */
export function useQuestionOfDay(
  facts: readonly TodayFact[] | null,
  day: DateStr,
  lastEntry: DateStr | null,
): string | null | undefined {
  const [memory, setMemory] = useState<{ day: DateStr; value: unknown } | null>(null)
  const [pinned, setPinned] = useState<{ day: DateStr; id: string } | null>(null)

  useEffect(() => {
    let left = false
    void db.settings
      .get<unknown>(HEADLINE_KEY)
      // Не читается — выбирать, как в первый раз: так же поступит и ядро.
      .catch(() => null)
      .then((value) => {
        if (!left) setMemory({ day, value })
      })
    return () => {
      left = true
    }
  }, [day])

  const known = facts !== null && memory?.day === day
  const held = pinned?.day === day ? pinned.id : null
  const id = held ?? (known ? questionOfDay(facts, day, memory.value, lastEntry) : null)

  useEffect(() => {
    if (known && id !== null && held === null) setPinned({ day, id })
  }, [known, id, held, day])

  return known ? id : undefined
}
