import { useId, useState, type FormEvent } from 'react'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { linkOf } from './found.ts'
import { FIND_EMPTY, FIND_FAILED, FIND_NOTHING, FIND_PRIVACY, linkedNote, showText } from './labels.ts'
import type { ReleaseState } from './release.ts'
import { showPage, type Show } from './tvmaze.ts'
import type { Content } from './useContent.ts'
import { CAN_SEARCH, searchShows } from './useFound.ts'
import type { ContentEntry } from '../../app/model.ts'

/**
 * «Найти дату выхода» рядом с вводом руками (Р-111): поиск в базе по кнопке,
 * выбор из найденного, а у привязанной — к чему привязана и «Отвязать».
 *
 * Выбирает всегда человек, даже из одного варианта: базе известно название,
 * а не то, что он смотрит. `state` — что карточка сейчас говорит о выходе.
 */
export function FindDate({
  entry,
  content,
  state,
}: {
  entry: ContentEntry
  content: Content
  state: ReleaseState | null
}) {
  const link = linkOf(entry)
  return link === null ? (
    <Search entry={entry} onPick={(show) => content.setLink(entry.id, show.id)} />
  ) : (
    <Linked
      name={content.knownOf(entry)?.name || entry.titleOrig || entry.title}
      page={showPage(link)}
      note={linkedNote(entry, content.knownOf(entry), state)}
      onUnlink={() => content.setLink(entry.id, null)}
    />
  )
}

function Linked({
  name,
  page,
  note,
  onUnlink,
}: {
  name: string
  page: string
  note: string
  onUnlink: () => Promise<void>
}) {
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')

  return (
    <div className="find">
      <p className="find__linked">
        Привязано к TVmaze:{' '}
        <a href={page} target="_blank" rel="noreferrer">
          {name}
        </a>
      </p>
      {note && <p className="muted">{note}</p>}
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          guardTap(() => void once(() => onUnlink().catch((error: unknown) => setFailure(notSaved(error)))))
        }
      >
        Отвязать
      </button>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
    </div>
  )
}

function Search({ entry, onPick }: { entry: ContentEntry; onPick: (show: Show) => Promise<void> }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(entry.titleOrig || entry.title)
  /** Уже отправляли: что уйдёт, человек прочитал. */
  const [sent, setSent] = useState(false)
  const [note, setNote] = useState('')
  const [shows, setShows] = useState<Show[]>([])
  const [failure, setFailure] = useState('')
  const { busy, once } = useOnce()

  function submit(event: FormEvent) {
    event.preventDefault()
    const text = query.trim()
    if (!text) return setNote(FIND_EMPTY)
    void once(async () => {
      setSent(true)
      setNote('')
      setShows([])
      const answer = await searchShows(text)
      if (answer.kind !== 'ok') setNote(FIND_FAILED)
      else if (answer.value.length === 0) setNote(FIND_NOTHING)
      else setShows(answer.value)
    })
  }

  function pick(show: Show) {
    void once(async () => {
      setFailure('')
      try {
        await onPick(show)
      } catch (error) {
        setFailure(notSaved(error))
      }
    })
  }

  return (
    <div className="find">
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        Найти дату выхода
      </button>

      {open && !CAN_SEARCH && <p className="muted">В демо поиска нет: выдуманное в сеть не уходит.</p>}

      {open && CAN_SEARCH && (
        <form className="field" onSubmit={submit}>
          <label htmlFor={id}>Название — лучше оригинальное</label>
          <div className="row">
            <input id={id} value={query} onChange={(event) => setQuery(event.target.value)} />
            <button type="submit" className="btn" disabled={busy}>
              Найти
            </button>
          </div>
          {!sent && <small>{FIND_PRIVACY}.</small>}
          {busy && shows.length === 0 && <small role="status">Ищу…</small>}
          <FieldNote text={note === FIND_EMPTY && !query.trim() && note} />
          {/* Не нашлось и не ответила — обычное дело, а не ошибка: без красного. */}
          {note && note !== FIND_EMPTY && <p role="status">{note}.</p>}
        </form>
      )}

      {open && shows.length > 0 && (
        <ul className="find__list" aria-label="Найдено">
          {shows.map((show) => (
            <li key={show.id}>
              <button
                type="button"
                className="find__item"
                disabled={busy}
                onClick={() => guardTap(() => pick(show))}
              >
                <span className="find__name">{show.name}</span>
                <span className="muted">{showText(show)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
    </div>
  )
}
