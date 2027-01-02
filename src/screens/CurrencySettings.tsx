import { useState } from 'react'
import { CURRENCY_HINTS, CURRENCY_NOTE, DEFAULT_CURRENCY } from '../app/currency.ts'
import { currency as store, useCurrency } from '../app/useCurrency.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { notSaved } from '../shared/ui/once.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { FieldNote } from '../ui/FieldNote.tsx'
import { useEdits } from '../ui/useEdits.ts'

/**
 * Валюта цен (Р-135): подсказка пишется тапом, своя — «Сохранить», Enter или
 * уход с поля. Непонятое остаётся в поле с замечанием (Р-126).
 */
export function CurrencySettings() {
  const currency = useCurrency()
  const { form, edit, saved, forget } = useEdits({ currency })
  /** Почему набранное не записалось. К другому вводу уже не относится. */
  const [note, setNote] = useState('')
  const { currency: draft } = form
  // Стёртое поле терять нечего: валюта осталась прежней.
  useUnsaved(draft.trim() !== '' && differs(currency, draft))

  async function save(input: string) {
    setNote('')
    if (input.trim() === currency) {
      forget()
      return
    }
    try {
      if (await store.choose(input)) saved()
      else setNote(CURRENCY_NOTE)
    } catch (error) {
      setNote(notSaved(error))
    }
  }

  return (
    <Fold id="settings:currency" title="Валюта" summary={currency} folded>
      <p className="muted">
        С этим знаком показываются все цены: у отметок и быстрых кнопок, в «Тратах», в «Ленте»
        и в выгрузке. По умолчанию — {DEFAULT_CURRENCY}. Записанные цены не пересчитываются:
        меняется только знак.
      </p>
      <p className="muted">
        Выбирается на каждом устройстве отдельно: синхронизация и файл-копия валюту не переносят.
      </p>
      <div className="chips" role="group" aria-label="Подсказки валюты">
        {CURRENCY_HINTS.map((hint) => (
          <button
            key={hint}
            type="button"
            className={hint === currency ? 'chip chip--on' : 'chip'}
            aria-pressed={hint === currency}
            onClick={() => {
              forget()
              void save(hint)
            }}
          >
            {hint}
          </button>
        ))}
      </div>
      <div className="row row--wrap">
        <label className="field">
          <span>Своя</span>
          <input
            name="currency"
            value={draft}
            autoComplete="off"
            onChange={(event) => {
              edit({ currency: event.target.value })
              setNote('')
            }}
            onBlur={() => void save(draft)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void save(draft)
            }}
          />
        </label>
        <button
          type="button"
          className="btn"
          disabled={draft.trim() === currency}
          onClick={() => void save(draft)}
        >
          Сохранить
        </button>
        <FieldNote text={note} />
      </div>
    </Fold>
  )
}
