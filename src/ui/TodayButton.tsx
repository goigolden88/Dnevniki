import { addDays, today, type DateStr } from '../shared/core/dates.ts'

type Props = {
  value: string | null
  onPick: (day: DateStr) => void
}

/**
 * Чип «сегодня» рядом с полем даты (Р-51).
 *
 * Виден всегда, а не только когда дата другая: место под пальцем не должно
 * прыгать от того, что выбрано. Когда дата уже сегодняшняя, чип нажат —
 * это заодно и подсказка, какой день сейчас стоит в поле.
 *
 * Лежит в `ui`, потому что им пользуются все модули. Про сами модули
 * ничего не знает: на входе строка, на выходе строка.
 */
export function TodayButton(props: Props) {
  return <DayButton {...props} day={today()} label="сегодня" />
}

/** «Вчера» — где вечером чаще всего вносят вчерашнее: у просмотренного фильма (Р-130). */
export function YesterdayButton(props: Props) {
  return <DayButton {...props} day={addDays(today(), -1)} label="вчера" />
}

function DayButton({ value, onPick, day, label }: Props & { day: DateStr; label: string }) {
  const on = value === day

  return (
    <button
      type="button"
      className={on ? 'chip chip--today chip--on' : 'chip chip--today'}
      aria-pressed={on}
      onClick={() => onPick(day)}
    >
      {label}
    </button>
  )
}
