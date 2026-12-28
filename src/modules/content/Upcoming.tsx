import { Link } from 'react-router-dom'
import { today } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { isPlannedFilm } from './content.ts'
import { entryText, releaseText } from './labels.ts'
import { upcoming } from './release.ts'
import type { Content } from './useContent.ts'

/**
 * «Выходит» на главном экране (Р-110): записи «к просмотру», которые выходят
 * на днях или только что вышли, и новый сезон высоко оценённого (Р-111).
 * У того, что выходит по серии, — начало сезона и его конец (Р-120).
 * Показать нечего — блока нет.
 *
 * Строки те же, что в «Смотрю сейчас», под которым он стоит: «Начал» уводит
 * запись туда. Поэтому `content` у них общий — свой экземпляр об этой правке
 * не узнал бы. У фильма — «Посмотрел»: строка уходит, оценка — в «Без оценки»
 * на «Контенте» (Р-131).
 */
export function Upcoming({ content }: { content: Content }) {
  const day = today()
  const shown = upcoming(content.entries, day, content.dates)
  if (shown.length === 0) return null

  return (
    <Fold id="today:upcoming" title="Выходит" summary={shown.length} folded>
      <ul className="watch">
        {shown.map(({ entry, state }) => (
          <li className="watch__row" key={entry.id}>
            <div className="watch__line">
              <div className="watch__main">
                <Link className="watch__title watch__title--full" to={`/content?open=${entry.id}`}>
                  {entry.title}
                </Link>
                <span className="release-line">{releaseText(state, day)}</span>
                <span className="muted">{entryText(entry)}</span>
              </div>
              {/* Новый сезон просмотренного «Начал» не предлагает: тап вернул бы
                  в «смотрю» запись о прежнем (Р-111). */}
              {entry.status === 'planned' && (
                <button
                  type="button"
                  className="mark"
                  onClick={() =>
                    guardTap(
                      () => void (isPlannedFilm(entry) ? content.finishEntry(entry.id) : content.startEntry(entry.id)),
                    )
                  }
                >
                  {isPlannedFilm(entry) ? 'Посмотрел' : 'Начал'}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Fold>
  )
}
