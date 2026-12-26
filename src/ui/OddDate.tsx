import type { ReactNode } from 'react'
import { guardTap } from './tapGuard.ts'
import type { OddDateState } from './useOddDate.ts'

/**
 * Кнопки формы — или вопрос о необычной дате на их месте (Р-129): поля над ним
 * стоят как набраны. `onWrite` — записать как есть.
 */
export function OddDate({
  odd,
  busy = false,
  onWrite,
  children,
}: {
  odd: OddDateState
  busy?: boolean
  onWrite: (revive: boolean) => void
  /** Обычные кнопки формы. */
  children: ReactNode
}) {
  if (odd.question === null) return children
  return (
    <div className="odd-date" role="alert">
      <p>
        {odd.question.text}
        {odd.question.writable && ' Похоже на опечатку.'}
      </p>
      <div className="row row--wrap">
        <button type="button" className="btn btn--primary" onClick={odd.fix}>
          Поправить дату
        </button>
        {odd.question.writable && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => guardTap(() => onWrite(odd.agree()))}
          >
            Записать как есть
          </button>
        )}
      </div>
    </div>
  )
}
