import type { ReactNode } from 'react'
import { today } from '../../shared/core/dates.ts'
import { guardTap } from '../../ui/tapGuard.ts'
import { closedText } from './labels.ts'
import type { ContentEntry } from '../../app/model.ts'

/**
 * То, что стоит на месте записи после «Досмотрел» и «Бросил» (Р-104):
 * что записано и «Отменить» там, где была кнопка.
 *
 * Один на «Сейчас» и на «Контент». `children` — что стоит над строкой
 * «Досмотрено сегодня»: у строки «Сейчас» это название, у карточки —
 * оригинальное название, если оно есть.
 */
export function AfterTap({
  entry,
  onUndo,
  children,
}: {
  entry: ContentEntry
  onUndo: () => void
  children?: ReactNode
}) {
  return (
    <div className="after-tap">
      <div className="after-tap__main">
        {children}
        <span>{closedText(entry, today())}</span>
      </div>
      <button type="button" className="mark" onClick={() => guardTap(onUndo)}>
        Отменить
      </button>
    </div>
  )
}
