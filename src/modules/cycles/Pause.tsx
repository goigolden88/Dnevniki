import { useId, useState, type FormEvent } from 'react'
import { today, type DateStr } from '../../shared/core/dates.ts'
import { differs } from '../../shared/ui/leave.ts'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { pauseChoices, type CycleState } from './cycles.ts'
import { pauseNote, pauseText } from './labels.ts'

/** «Вернуть сейчас» у отложенной: срок снова от последней отметки (Р-118). */
export function ReturnNow({ onReturn }: { onReturn: () => Promise<void> }) {
  return (
    <button type="button" className="link-btn" onClick={() => guardTap(() => void onReturn())}>
      Вернуть сейчас
    </button>
  )
}

/**
 * «Отложить» под «Отметить» на экране позиции (Р-118): неделя и месяц — одним
 * тапом, дата — кнопкой: пока её набирают с клавиатуры, поле отдаёт
 * недобранные годы. У отложенной здесь же «Вернуть сейчас».
 *
 * Все тапы — через `guardTap`: ряд раскрывается и закрывается под пальцем.
 */
export function Pause({
  state,
  onPause,
  onReturn,
}: {
  state: CycleState
  onPause: (until: DateStr) => Promise<void>
  onReturn: () => Promise<void>
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  /** Введённое в поле. Null — не трогали: у отложенной там её нынешняя дата. */
  const [typed, setTyped] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const { busy, once } = useOnce()

  const choices = pauseChoices(state)
  const paused = state.status === 'paused'
  /** Нынешняя дата отложенной: с неё поле и открывается. */
  const written = paused ? (state.next ?? '') : ''
  // Срока не стало — нет и поля: спрашивать не о чем.
  useUnsaved(choices !== null && open && typed !== null && differs(written, typed))
  if (choices === null) return null

  const date = typed ?? written

  function toggle(on: boolean) {
    setOpen(on)
    setTyped(null)
    setNote('')
  }

  function pause(until: DateStr) {
    void once(async () => {
      setNote('')
      try {
        await onPause(until)
        toggle(false)
      } catch (error) {
        setNote(notSaved(error))
      }
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    // День — на момент тапа: экран мог простоять через полночь.
    const refused = pauseNote(state, date, today())
    setNote(refused)
    if (!refused) guardTap(() => pause(date))
  }

  return (
    <div className="pause">
      <div className="pause__links">
        {paused && <ReturnNow onReturn={onReturn} />}
        <button
          type="button"
          className="link-btn pause__open"
          aria-expanded={open}
          onClick={() => guardTap(() => toggle(!open))}
        >
          {open ? 'Отмена' : 'Отложить'}
        </button>
      </div>

      {open && (
        <>
          <div className="chips">
            <button type="button" className="chip" onClick={() => guardTap(() => pause(choices.week))}>
              {pauseText('На неделю', choices.week, state)}
            </button>
            <button type="button" className="chip" onClick={() => guardTap(() => pause(choices.month))}>
              {pauseText('На месяц', choices.month, state)}
            </button>
          </div>
          <form className="field" onSubmit={submit}>
            <label htmlFor={id}>До даты</label>
            <div className="row row--wrap">
              <input
                id={id}
                type="date"
                value={date}
                onChange={(event) => {
                  setTyped(event.target.value)
                  setNote('')
                }}
              />
              <button type="submit" className="btn" disabled={busy}>
                Отложить
              </button>
            </div>
            <FieldNote text={note} />
          </form>
        </>
      )}
    </div>
  )
}
