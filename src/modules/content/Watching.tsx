import { Link } from 'react-router-dom'
import { today } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { AfterTap } from './AfterTap.tsx'
import { isFinished, isPlannedFilm, staleAfter, staleDays, watching, watchingWith } from './content.ts'
import { entryText, reasonText, releaseText, staleText } from './labels.ts'
import { suggestForToday } from './reasons.ts'
import { releaseState } from './release.ts'
import { useClosedHere, type ClosedList } from './useClosedHere.ts'
import type { Content } from './useContent.ts'

/**
 * «Что посмотреть» на месте пустого «Смотрю сейчас» (Р-108): одна запись,
 * первая из предложенных на «Контенте», с причиной и «Начал», а у фильма —
 * «Посмотрел» (Р-131). Стоящая ниже, в «Выходит», здесь не повторяется
 * (Р-115). Предложить с причиной нечего — блока нет.
 */
function SuggestLine({ content, hold }: { content: Content; hold: ClosedList['hold'] }) {
  const day = today()
  const first = suggestForToday(content.entries, day, content.dates)
  if (first === null) return null
  const { entry, reason } = first
  const film = isPlannedFilm(entry)

  return (
    <Fold id="today:suggest" title="Что посмотреть" summary={1} folded>
      <ul className="watch">
        <li className="watch__row">
          <div className="watch__line">
            <div className="watch__main">
              <Link className="watch__title watch__title--full" to={`/content?open=${entry.id}`}>
                {entry.title}
              </Link>
              <span className="muted reason">{reasonText(reason, day)}</span>
            </div>
            <button
              type="button"
              className="mark"
              onClick={(event) => {
                const row = event.currentTarget.parentElement
                guardTap(() => {
                  if (!film) return void content.startEntry(entry.id)
                  hold(entry, row)
                  void content.finishEntry(entry.id)
                })
              }}
            >
              {film ? 'Посмотрел' : 'Начал'}
            </button>
          </div>
        </li>
      </ul>
    </Fold>
  )
}

/**
 * «Смотрю сейчас» на главном экране.
 *
 * Ничего не начато — на этом месте «Что посмотреть» (`SuggestLine`). Стоит ниже открытых эпизодов и выше
 * циклов: болезнь важнее сериала, а сериал — не срок, который горит.
 *
 * Кнопка ровно одна, и та же, что на вкладке модуля: досмотрел. Это
 * единственное, что делают с записью каждый день, и ради него не должно
 * приходиться никуда заходить — иначе запись зависает в «смотрю»
 * месяцами, ровно как незакрытый эпизод болезни.
 *
 * Строками, а не карточками (Р-73): здесь это напоминание, а пять крупных
 * карточек занимали весь первый экран и уводили просроченное под сгиб.
 * Карточки целиком — на вкладке «Контент».
 *
 * Досмотренная строка стоит на месте с «Отменить» и рядом оценок под ней,
 * пока не ушли с экрана (Р-104, Р-107). В числе у заголовка её уже нет, но последняя держит блок —
 * и предложения рядом с ней нет. Фильм, закрытый прямо из предложения, стоит
 * так же, и блок пока остаётся «Что посмотреть»: сменись он — строка с
 * «Отменить» спряталась бы в свёрнутое (Р-131).
 */
export function Watching({ content }: { content: Content }) {
  const { closed, wishes, hold, holdScore } = useClosedHere(content.entries)

  const shown = watchingWith(content.entries, closed)
  if (shown.length === 0) return <SuggestLine content={content} hold={hold} />
  const day = today()
  const offered = shown.every((entry) => wishes.has(entry.id))
  const block = offered
    ? { id: 'today:suggest', title: 'Что посмотреть' }
    : { id: 'today:watching', title: 'Смотрю сейчас' }

  return (
    <Fold key={block.id} {...block} summary={watching(content.entries).length} folded>
      <ul className="watch">
        {shown.map((entry) => {
          // Название ведёт к самой записи, а не просто на вкладку (Р-56).
          // У зависшей там же ответы на «Ещё смотришь?» (Р-58).
          // Предложенная стояла с названием целиком — такой и остаётся.
          const title = (
            <Link className={wishes.has(entry.id) ? 'watch__title watch__title--full' : 'watch__title'} to={`/content?open=${entry.id}`}>
              {entry.title}
            </Link>
          )
          const held = closed.get(entry.id)
          if (held !== undefined && isFinished(entry)) {
            return (
              <li className="watch__row" key={entry.id}>
                <AfterTap
                  entry={entry}
                  height={held.height}
                  onUndo={() => void content.reopenEntry(entry.id, held)}
                  onRate={(score) => {
                    holdScore(entry.id, score)
                    void content.rateEntry(entry.id, score)
                  }}
                >
                  {title}
                </AfterTap>
              </li>
            )
          }

          const stale = staleDays(entry, day, staleAfter(entry.type), content.dates)
          const release = releaseState(entry, day, content.dates)
          return (
            <li className="watch__row" key={entry.id}>
              <div className="watch__line">
                <div className="watch__main">
                  {title}
                  {/* Кончившееся расписание здесь молчит: обновляют его в карточке (Р-109). */}
                  {release !== null && release.kind !== 'over' && (
                    <span className="release-line">{releaseText(release, day)}</span>
                  )}
                  <span className="muted">{entryText(entry)}</span>
                  {stale !== null && <span className="error">{staleText(stale)} — ещё смотришь?</span>}
                </div>
                <button
                  type="button"
                  className="mark"
                  onClick={(event) => {
                    const row = event.currentTarget.parentElement
                    guardTap(() => {
                      hold(entry, row)
                      void content.finishEntry(entry.id)
                    })
                  }}
                >
                  Досмотрел
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </Fold>
  )
}
