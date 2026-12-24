import { useEffect, useRef, useState } from 'react'
import { today } from '../../shared/core/dates.ts'
import { guardTap } from '../../ui/tapGuard.ts'
import { AfterTap } from './AfterTap.tsx'
import { isFinished, scoreOf, staleAfter, staleDays } from './content.ts'
import { entryText, releaseText, staleText, statusLabel } from './labels.ts'
import { EntryForm } from './EntryForm.tsx'
import { FindDate } from './FindDate.tsx'
import { canFind, linkOf } from './found.ts'
import { awaitsRelease, isFound, releaseState } from './release.ts'
import { ReleaseForm } from './ReleaseForm.tsx'
import { ScoreRow } from './ScoreRow.tsx'
import { showPage } from './tvmaze.ts'
import type { ClosedHere } from './useClosedHere.ts'
import type { Content } from './useContent.ts'
import { useOpenEntry } from './useOpenEntry.ts'
import type { ContentEntry } from '../../app/model.ts'

/** Что предлагается сделать с записью в один тап. Зависит от статуса. */
function actionFor(
  entry: ContentEntry,
  content: Content,
  finish: () => void,
): { label: string; run: () => void } | null {
  if (entry.status === 'active') {
    return { label: 'Досмотрел', run: finish }
  }
  if (entry.status === 'planned') {
    return { label: 'Начал', run: () => void content.startEntry(entry.id) }
  }
  return null
}

/**
 * Карточка записи: название, факты, действие в один тап.
 *
 * Название раскрывает подробности, а не ведёт на свой экран. Комментарии
 * в перенесённых записях длинные, и держать их развёрнутыми во всём
 * списке значит сделать список нечитаемым.
 *
 * `closed` и `onClose` даёт только «Смотрю сейчас»: там карточка после
 * «Досмотрел» и «Бросил» стоит на месте с «Отменить» (Р-104) и рядом оценок.
 * `rating` — тот же ряд — только «Без оценки» (Р-107). В «Записях» и «Что
 * посмотреть» нет ни того ни другого — и карточка обычная. `reason` — почему
 * запись предложена — только у «Что посмотреть» (Р-108).
 */
export function EntryCard({
  entry: placed,
  content,
  focused = false,
  closed,
  onClose,
  rating = false,
  onRate,
  reason,
}: {
  entry: ContentEntry
  content: Content
  /** К этой записи пришли из ленты: развернуть и прокрутить к ней (Р-56). */
  focused?: boolean
  /** Запись закрыта на этом экране: какой была до тапа. */
  closed?: ClosedHere | undefined
  /** Перед «Досмотрел» и «Бросил»: запись и место под её названием. */
  onClose?: (entry: ContentEntry, place: HTMLElement | null) => void
  /** Ряд оценок прямо в карточке, без «Правки» (Р-107). */
  rating?: boolean
  /** Перед оценкой из ряда: запись, какой её дал список, и сама оценка. */
  onRate?: (entry: ContentEntry, score: ContentEntry['score']) => void
  /** Почему предложена: строка под названием (Р-108). */
  reason?: string
}) {
  const [open, setOpen] = useState(focused)
  const [editing, setEditing] = useState(false)
  /** Под ссылками раскрыт ввод «Когда выходит» (Р-109). */
  const [releasing, setReleasing] = useState(false)
  // Список даёт запись по её месту (`content.placed`), показывать надо нынешнюю.
  const entry = content.entryOf(placed.id) ?? placed
  const body = useRef<HTMLDivElement>(null)
  const held = isFinished(entry) ? closed : undefined
  const action = actionFor(entry, content, () => {
    onClose?.(entry, body.current)
    void content.finishEntry(entry.id)
  })
  const rate = (score: ContentEntry['score']) => {
    onRate?.(placed, score)
    void content.rateEntry(entry.id, score)
  }
  const day = today()
  const stale = staleDays(entry, day, staleAfter(entry.type), content.dates)
  const release = releaseState(entry, day, content.dates)
  const link = linkOf(entry)
  const hasRelease = awaitsRelease(entry) || canFind(entry)
  const card = useRef<HTMLLIElement>(null)
  const openEntry = useOpenEntry()

  // Цель перехода могла смениться без нового экрана — тапом по «Похожим»
  // (Р-101): карточка уже стоит, и развернуть её надо здесь, а не при создании.
  useEffect(() => {
    if (!focused) return
    setOpen(true)
    card.current?.scrollIntoView({ block: 'center' })
  }, [focused])

  // Пока форма открыта, карточка стоит, где стояла: переехала бы в другой
  // блок — форма закрылась бы вместе с набранным.
  // То же у «к просмотру» с раскрытым «Когда выходит»: дата меняет место
  // в списке (Р-110), и карточка уехала бы из-под пальца посреди ввода.
  // И у законченного: «Без оценки» стоит по времени правки, а связь — правка.
  const { pin } = content
  const still = editing || (open && releasing && entry.status !== 'active')
  useEffect(() => {
    if (still) return pin(placed)
    // Место — на момент открытия формы, а не каждой новой версии записи.
  }, [still, pin])

  if (editing) {
    return (
      <li className="cycle">
        <EntryForm
          entries={content.entries}
          selfId={entry.id}
          draft={{
            type: entry.type,
            title: entry.title,
            ...(entry.titleOrig === undefined ? {} : { titleOrig: entry.titleOrig }),
            start: entry.start,
            end: entry.end,
            status: entry.status,
            score: entry.score,
            ...(entry.comment === undefined ? {} : { comment: entry.comment }),
          }}
          submitLabel="Сохранить"
          onCancel={() => setEditing(false)}
          onSubmit={async (_, changed) => {
            await content.updateEntry(entry.id, changed)
            setEditing(false)
          }}
          onOpen={(id) => {
            setEditing(false)
            openEntry(id)
          }}
        />
      </li>
    )
  }

  return (
    <li
      ref={card}
      // Без цвета «подходит к сроку» у «смотрю»: жёлтое читалось как
      // предупреждение, а на «Сейчас» те же записи серые (Р-73).
      className={['cycle', focused ? 'cycle--focus' : '']
        .filter(Boolean)
        .join(' ')}
    >
      <div className="cycle__head">
        <button type="button" className="cycle__name plain-btn" onClick={() => setOpen(!open)}>
          {entry.title}
        </button>
        {/* «Смотрю» стоят только в блоке «Смотрю сейчас» — метка там лишняя (Р-73).
            У закрытой здесь — тоже: «Досмотрено сегодня» сказано ниже. */}
        {entry.status !== 'active' && held === undefined && (
          <span className="cycle__cat muted">{statusLabel(entry.status)}</span>
        )}
      </div>

      {held !== undefined ? (
        // Ниже прежней карточка не станет: ряд оценок занимает место вопроса
        // «Ещё смотришь?», а сожмись она — соседняя встала бы под палец.
        <div style={{ minHeight: held.height }}>
          <AfterTap
            entry={entry}
            onUndo={() => void content.reopenEntry(entry.id, held)}
            onRate={rate}
          >
            {entry.titleOrig && <span className="muted">{entry.titleOrig}</span>}
          </AfterTap>
        </div>
      ) : (
        <div ref={body}>
          <div className="cycle__foot">
            <div className="cycle__facts">
              {reason !== undefined && <span className="reason">{reason}</span>}
              {/* Когда выходит (Р-109). Кончилось — вопрос, и ответ в том же тапе. */}
              {release?.kind === 'over' ? (
                <button
                  type="button"
                  className="link-btn release-over"
                  onClick={() => {
                    setOpen(true)
                    setReleasing(true)
                  }}
                >
                  {releaseText(release, day)}
                </button>
              ) : (
                release !== null && <span className="release-line">{releaseText(release, day)}</span>
              )}
              {/* Источник называть обязывает лицензия базы, CC BY-SA (Р-111). */}
              {link !== null && isFound(release) && (
                <a className="release-source" href={showPage(link)} target="_blank" rel="noreferrer">
                  Даты: TVmaze
                </a>
              )}
              <span className="cycle__status">{entryText(entry)}</span>
              {entry.titleOrig && <span className="muted">{entry.titleOrig}</span>}
            </div>

            {action && (
              <button type="button" className="mark" onClick={() => guardTap(action.run)}>
                {action.label}
              </button>
            )}
          </div>

          {rating && <ScoreRow score={scoreOf(entry)} onPick={rate} />}

          {/* Зависла в «смотрю» (Р-58). У вопроса три ответа: «Досмотрел» —
              кнопка выше, «Ещё смотрю» и «Бросил» — здесь. */}
          {stale !== null && (
            <div className="entry__stale">
              <p className="muted">{staleText(stale)} — ещё смотришь?</p>
              <div className="row row--wrap">
                <button
                  type="button"
                  className="btn"
                  onClick={() => guardTap(() => void content.touchEntry(entry.id))}
                >
                  Ещё смотрю
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    guardTap(() => {
                      onClose?.(entry, body.current)
                      void content.dropEntry(entry.id)
                    })
                  }
                >
                  Бросил
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {open && (
        <div className="entry__more">
          {entry.comment ? (
            <p className="entry__comment">{entry.comment}</p>
          ) : (
            <p className="muted">Комментария нет.</p>
          )}

          <div className="row row--wrap row--end entry__links">
            {hasRelease && (
              <button
                type="button"
                className="link-btn"
                aria-expanded={releasing}
                onClick={() => setReleasing(!releasing)}
              >
                Когда выходит
              </button>
            )}
            <button type="button" className="link-btn" onClick={() => setEditing(true)}>
              Правка
            </button>
            <button
              type="button"
              className="link-btn btn--danger"
              onClick={() => {
                if (!window.confirm(`Удалить «${entry.title}»?`)) return
                void content.removeEntry(entry.id)
              }}
            >
              Удалить
            </button>
          </div>

          {releasing && canFind(entry) && <FindDate entry={entry} content={content} state={release} />}
          {releasing && awaitsRelease(entry) && (
            <ReleaseForm
              entry={entry}
              onSave={(next) => content.setRelease(entry.id, next)}
            />
          )}
        </div>
      )}
    </li>
  )
}
