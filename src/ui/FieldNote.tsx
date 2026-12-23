/**
 * Замечание под полем: ввод не понят, ничего не записано.
 *
 * Стоит под своим полем или под рядом полей, введённое остаётся на месте.
 * Когда показать и когда убрать, решает форма: после отказа — пока ввод
 * не поправлен. Пустой текст — замечания нет.
 */
export function FieldNote({ text }: { text: string | false }) {
  if (!text) return null
  return (
    <small className="field__error" role="alert">
      {text}
    </small>
  )
}
