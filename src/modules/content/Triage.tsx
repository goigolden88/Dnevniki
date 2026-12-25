import { useMemo, useState } from 'react'
import { today } from '../../shared/core/dates.ts'
import { guardTap } from '../../ui/tapGuard.ts'
import { EntryEdit } from './EntryEdit.tsx'
import {
  answeredText,
  listedText,
  repeatText,
  statusLabel,
  triagedText,
  typeLabel,
  type TriageAnswer,
} from './labels.ts'
import { repeatsOf, triageQueue } from './triage.ts'
import type { Content } from './useContent.ts'
import type { ContentEntry } from '../../app/model.ts'

const ANSWERS: readonly { did: TriageAnswer; label: string }[] = [
  { did: 'removed', label: 'Убрать' },
  { did: 'kept', label: 'Жду' },
  { did: 'started', label: 'Начал' },
]

/**
 * Разбор «к просмотру» по одной карточке (Р-112). Стоит вместо остального
 * экрана: его держит `ContentScreen`.
 *
 * Кнопки — над карточкой, а не под ней: длина названия и комментария их
 * не двигает, и палец может не сходить с места. Вопроса перед «Убрать» нет,
 * вместо него — «Вернуть» для последнего действия.
 *
 * Каждый ответ пишется сразу, поэтому «Хватит» ничего не сохраняет. Экран
 * помнит только, кого уже спросили сейчас и кто на карточке: пришедшая
 * синхронизация не подменит её под пальцем.
 */
export function Triage({ content, onClose }: { content: Content; onClose: () => void }) {
  const day = today()
  const [answers, setAnswers] = useState<readonly { id: string; did: TriageAnswer }[]>([])
  const [last, setLast] = useState<{ did: TriageAnswer; before: ContentEntry } | null>(null)
  const [held, setHeld] = useState<string | null>(null)
  /**
   * Запись, а не «да»: удалили её в другом окне — форма с набранным стоит на ней
   * (Р-128), а не достаётся соседней.
   */
  const [editing, setEditing] = useState<ContentEntry | null>(null)

  const { entries, dates } = content
  const queue = useMemo(() => triageQueue(entries, day, dates), [entries, day, dates])
  const left = queue.filter((entry) => !answers.some(({ id }) => id === entry.id))

  const own =
    held === null || answers.some(({ id }) => id === held)
      ? null
      : (content.entryOf(held) ?? (editing?.id === held ? editing : null))
  const stays = own !== null && (own.status === 'planned' || editing?.id === own.id)
  const card = stays ? own : (left[0] ?? null)
  if ((card?.id ?? null) !== held) setHeld(card?.id ?? null)

  const place = answers.length + 1
  const total = place + left.filter((entry) => entry.id !== card?.id).length
  // Считаются те, кого и правда нет: не записалось — запись осталась.
  const removed = answers.filter(({ id, did }) => did === 'removed' && content.entryOf(id) === null).length

  const answer = (entry: ContentEntry, did: TriageAnswer) => {
    setAnswers((all) => [...all, { id: entry.id, did }])
    setLast({ did, before: entry })
    if (did === 'removed') void content.removeEntry(entry.id)
    else if (did === 'kept') void content.touchEntry(entry.id)
    else void content.startEntry(entry.id)
  }

  const undo = (before: ContentEntry) => {
    setAnswers((all) => all.filter(({ id }) => id !== before.id))
    setLast(null)
    setHeld(before.id)
    void content.returnEntry(before)
  }

  const count = <p className="triage__count muted">{card === null ? 'Готово' : `${place} из ${total}`}</p>

  if (card !== null && editing?.id === card.id) {
    return (
      <section className="block triage">
        <h2>Разбор «{statusLabel('planned')}»</h2>
        <div className="triage__head">{count}</div>
        <EntryEdit
          key={card.id}
          entry={card}
          content={content}
          onClose={() => setEditing(null)}
          onLeave={onClose}
        />
      </section>
    )
  }

  return (
    <section className="block triage">
      <h2>Разбор «{statusLabel('planned')}»</h2>

      <div className="triage__head">
        {count}
        <button type="button" className="btn" onClick={() => guardTap(onClose)}>
          {card === null ? 'К списку' : 'Хватит'}
        </button>
      </div>

      {card !== null && (
        <div className="triage__answers">
          {ANSWERS.map(({ did, label }) => (
            <button
              key={did}
              type="button"
              className={did === 'removed' ? 'mark triage__remove' : 'mark'}
              onClick={() => guardTap(() => answer(card, did))}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {last !== null && (
        <div className="triage__last">
          <span className="triage__done muted">{answeredText(last.did, last.before.title)}</span>
          <button type="button" className="btn" onClick={() => guardTap(() => undo(last.before))}>
            Вернуть
          </button>
        </div>
      )}

      {card === null ? (
        <p className="lead" role="status">
          Список разобран. {triagedText(removed)}
        </p>
      ) : (
        <TriageCard
          entry={card}
          repeat={repeatText(repeatsOf(entries, card))}
          listed={listedText(card, day)}
          onEdit={() => guardTap(() => setEditing(card))}
        />
      )}
    </section>
  )
}

function TriageCard({
  entry,
  repeat,
  listed,
  onEdit,
}: {
  entry: ContentEntry
  repeat: string
  listed: string
  onEdit: () => void
}) {
  return (
    <div className="cycle triage__card">
      <div className="cycle__name">{entry.title}</div>
      {entry.titleOrig && <div className="triage__orig muted">{entry.titleOrig}</div>}
      <div className="muted">{[typeLabel(entry.type).toLowerCase(), listed].filter(Boolean).join(' · ')}</div>
      {repeat && <p className="triage__repeat">{repeat}</p>}
      {entry.comment && <p className="entry__comment">{entry.comment}</p>}
      <button type="button" className="link-btn triage__edit" onClick={onEdit}>
        Правка
      </button>
    </div>
  )
}
