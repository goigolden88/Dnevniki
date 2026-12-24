import { guardTap } from '../../ui/tapGuard.ts'
import { SCORE_NUMBERS, scoreAfterHalf, scoreAfterNumber, scoreMarks } from './content.ts'
import { formatScore } from './labels.ts'

/** Две половины ряда: на телефоне — друг под другом, шире — в одну строку. */
const HALVES = [
  SCORE_NUMBERS.slice(0, SCORE_NUMBERS.length / 2),
  SCORE_NUMBERS.slice(SCORE_NUMBERS.length / 2),
]

/**
 * Ряд оценок в один тап (Р-107): в строке после «Досмотрел» и «Бросил»
 * и на карточках «Без оценки».
 *
 * Место под половинку занято всегда: появись оно вместе с ней, числа
 * сжались бы под пальцем. Тапы — через общую защиту (Р-104): ряд встаёт
 * под палец, и второй тап по «Досмотрел» поставил бы оценку.
 */
export function ScoreRow({
  score,
  onPick,
}: {
  score: number | null
  onPick: (score: number | null) => void
}) {
  const { picked, half, halfOn, exact } = scoreMarks(score)
  const button = (value: number, on: boolean, next: () => number | null) => (
    <button
      key={value}
      type="button"
      className={on ? 'chip chip--on score-row__btn' : 'chip score-row__btn'}
      aria-pressed={on}
      onClick={() => guardTap(() => onPick(next()))}
    >
      {formatScore(value)}
    </button>
  )

  return (
    <div className="score-row" role="group" aria-label="Оценка">
      <div className="score-row__numbers">
        {HALVES.map((numbers) => (
          <div className="score-row__part" key={numbers[0]}>
            {numbers.map((value) => button(value, value === picked, () => scoreAfterNumber(score, value)))}
          </div>
        ))}
      </div>
      <div className="score-row__half">
        {half !== null && button(half, halfOn, () => scoreAfterHalf(score))}
        {exact !== null && <b>{formatScore(exact)}</b>}
      </div>
    </div>
  )
}
