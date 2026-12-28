import type { ReactNode } from 'react'
import { today } from '../../shared/core/dates.ts'
import { guardTap } from '../../ui/tapGuard.ts'
import { scoreOf } from './content.ts'
import { closedText } from './labels.ts'
import { ScoreRow } from './ScoreRow.tsx'
import type { ContentEntry } from '../../app/model.ts'

/**
 * То, что стоит на месте записи после «Досмотрел», «Посмотрел» и «Бросил» (Р-104):
 * что записано и «Отменить» там, где была кнопка, под ними — ряд оценок
 * (Р-107).
 *
 * Один на «Сейчас» и на «Контент». `children` — что стоит над строкой
 * «Досмотрено сегодня»: у строки «Сейчас» это название, у карточки —
 * оригинальное название, если оно есть.
 */
export function AfterTap({
  entry,
  height,
  onUndo,
  onRate,
  children,
}: {
  entry: ContentEntry
  /** Высота прежней строки: ниже строка с «Отменить» не станет, ряд — под ней. */
  height?: number
  onUndo: () => void
  onRate: (score: number | null) => void
  children?: ReactNode
}) {
  return (
    <div className="after-tap">
      <div className="after-tap__head" style={{ minHeight: height }}>
        <div className="after-tap__main">
          {children}
          <span>{closedText(entry, today())}</span>
        </div>
        <button type="button" className="mark" onClick={() => guardTap(onUndo)}>
          Отменить
        </button>
      </div>
      <ScoreRow score={scoreOf(entry)} onPick={onRate} />
    </div>
  )
}
