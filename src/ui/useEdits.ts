import { useState } from 'react'
import { unsavedEdits, withEdit } from './edits.ts'

/**
 * Состояние формы правки поверх живой записи — см. `edits.ts`.
 *
 * `record` — запись в виде полей формы, на каждую отрисовку свежая.
 * `saved` зовётся после удачной записи: поля снова идут за записью.
 *
 * Здесь решается, что показать в полях. Что записать и жива ли запись, решает
 * база — `app/fresh.ts` (Р-128).
 */
export function useEdits<T extends object>(record: T) {
  const [edits, setEdits] = useState<Partial<T>>({})

  return {
    /** Что показывать в полях. */
    form: { ...record, ...edits } as T,
    /** Поля, которые человек поменял. */
    touched: Object.keys(edits) as (keyof T)[],
    edit: (change: Partial<T>) => setEdits((now) => withEdit(record, now, change)),
    saved: () => setEdits((now) => unsavedEdits(now, edits)),
    /** Набранное не нужно: запись удалена, и человек согласился. */
    forget: () => setEdits({}),
  }
}
