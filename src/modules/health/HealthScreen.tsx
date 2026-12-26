import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Episode } from '../../app/model.ts'
import { today } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { changedFields } from '../../ui/edits.ts'
import { TodayButton } from '../../ui/TodayButton.tsx'
import { useEdits } from '../../ui/useEdits.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { dateNote, oddDate, oneQuestion } from '../../ui/oddDate.ts'
import { OddDate } from '../../ui/OddDate.tsx'
import { guardTap } from '../../ui/tapGuard.ts'
import { useOddDate } from '../../ui/useOddDate.ts'
import { episodeDatesProblem, type EpisodeState } from './health.ts'
import { episodeText, NOTES, sourceText, symptomNames } from './labels.ts'
import { Measures } from './Measures.tsx'
import { Sessions } from './Sessions.tsx'
import { Stats } from './Stats.tsx'
import { SymptomPicker } from './Symptoms.tsx'
import { useHealth, type EpisodeDraft, type Health } from './useHealth.ts'
import { useTellRow } from './useRowEdit.ts'

/**
 * Экран здоровья: болею сейчас, история эпизодов, заведение нового.
 *
 * Открытые эпизоды стоят наверху отдельным блоком. Это не украшение:
 * закрыть эпизод — единственное действие, которое делают в этом модуле
 * каждый день, и оно должно быть первым, что видно.
 */
export function HealthScreen() {
  const health = useHealth()
  // Измерение или тренировка, к которой пришли из ленты (Р-97): открыть
  // её на правку. Чьё это id, решают блоки — чужое каждый пропустит.
  const [params] = useSearchParams()
  const focusId = params.get('open')

  if (health.status === 'loading') return <p className="muted">Открываю базу…</p>
  if (health.status === 'failed') return <p className="error">База не открылась: {health.error}</p>

  const closed = health.episodes.filter((state) => !state.open)

  return (
    <>
      <header className="screen-head">
        <h1>Здоровье</h1>
      </header>

      {health.error && <p className="error">Не сохранилось: {health.error}</p>}

      {/* Пустой экран говорит, что сюда писать (Р-70). */}
      {health.episodes.length === 0 && health.measures.length === 0 && health.sessions.length === 0 && (
        <p className="stub">
          Здесь болезни, измерения и тренировки. Заболел — «Завести эпизод»: он повиснет в «Болею
          сейчас» и на главном экране, пока не отметишь выздоровление. Вес и давление — в «Измерениях»,
          зал и пробежки — в «Тренировках».
        </p>
      )}

      {health.open.length > 0 && (
        <Fold id="health:open" title="Болею сейчас" summary={health.open.length}>
          <ul className="cycles">
            {health.open.map((state) => (
              <EpisodeCard
                key={state.episode.id}
                state={state}
                health={health}
                onClose={() => health.closeEpisode(state.episode.id)}
              />
            ))}
          </ul>
        </Fold>
      )}

      <NewEpisode health={health} />

      <Stats health={health} />

      {/* Ключ по цели: переход к другой записи заново выставляет метрику и правку. */}
      <Measures key={`m:${focusId ?? ''}`} health={health} focusId={focusId} />

      <Sessions key={`s:${focusId ?? ''}`} health={health} focusId={focusId} />

      <Fold id="health:history" title="История" summary={closed.length}>
        {closed.length === 0 ? (
          <p className="muted">Закрытых эпизодов пока нет.</p>
        ) : (
          <ul className="cycles">
            {closed.map((state) => (
              <EpisodeCard key={state.episode.id} state={state} health={health} />
            ))}
          </ul>
        )}
      </Fold>

      {health.episodes.length > 0 && (
        <Link className="btn btn--wide" to="/health/summary">
          Сводка для врача
        </Link>
      )}
    </>
  )
}

/** Карточка эпизода. У открытого — кнопка «Выздоровел», у закрытого нет. */
function EpisodeCard({
  state,
  health,
  onClose,
}: {
  state: EpisodeState
  health: Health
  onClose?: () => Promise<void>
}) {
  const { episode } = state
  const symptoms = symptomNames(episode.symptoms, health.tags)

  return (
    <li className={state.open ? 'cycle cycle--overdue' : 'cycle'}>
      <div className="cycle__head">
        <Link className="cycle__name" to={`/episode/${episode.id}`}>
          {episode.title}
        </Link>
        <span className="cycle__cat muted">{sourceText(episode.source)}</span>
      </div>

      <div className="cycle__foot">
        <div className="cycle__facts">
          <span className="cycle__status">{episodeText(state)}</span>
          {symptoms.length > 0 && <span className="muted">{symptoms.join(', ')}</span>}
        </div>

        {onClose && (
          <button type="button" className="mark" onClick={() => guardTap(() => void onClose())}>
            Выздоровел
          </button>
        )}
      </div>
    </li>
  )
}

/**
 * Заведение эпизода.
 *
 * По умолчанию эпизод открытый и начинается сегодня: заводят его обычно
 * в тот день, когда заболел, а конца ещё не знают. Дата правится, если
 * записываешь задним числом.
 */
function NewEpisode({ health }: { health: Health }) {
  /** Заготовка — на момент открытия формы: «сегодня» в ней не сдвигается полночью. */
  const [draft, setDraft] = useState<EpisodeDraft | null>(null)

  if (draft === null) {
    return (
      <button
        type="button"
        className="btn btn--wide"
        onClick={() =>
          setDraft({ title: '', source: 'self', start: today(), end: null, symptoms: [] })
        }
      >
        Завести эпизод
      </button>
    )
  }

  return (
    <EpisodeForm
      health={health}
      draft={draft}
      submitLabel="Завести"
      onCancel={() => setDraft(null)}
      onSubmit={async (episode) => {
        await health.addEpisode(episode)
        setDraft(null)
      }}
    />
  )
}

/** Симптомы по порядку: снял чип и вернул — это не правка. */
function inOrder(draft: EpisodeDraft): EpisodeDraft {
  return { ...draft, symptoms: [...draft.symptoms].sort() }
}

/**
 * Форма эпизода — общая для заведения и правки.
 *
 * «Болею сейчас» — это отсутствие даты окончания, а не отдельное поле:
 * в модели открытость эпизода выражена `end: null`, и второе состояние
 * рядом с ней разъехалось бы с первым.
 *
 * Помнит только поменянные поля (`useEdits`): остальные показывают запись,
 * какая она сейчас, — кнопка рядом и синхронизация меняют её под формой.
 */
export function EpisodeForm({
  health,
  draft,
  submitLabel,
  onSubmit,
  onCancel,
  onDirty,
}: {
  health: Health
  draft: EpisodeDraft
  submitLabel: string
  /**
   * Заведению нужна форма целиком, правке — только `changed`; `revive` — человек
   * ответил «вернуть» об удалённой. Правка отдаёт, чем кончилось (Р-128).
   */
  onSubmit: (
    draft: EpisodeDraft,
    changed: Partial<EpisodeDraft>,
    revive: boolean,
  ) => Promise<Edited<Episode> | void>
  onCancel?: () => void
  /** Правка: набрано ли в ней — экрану, который её держит. */
  onDirty?: (dirty: boolean) => void
}) {
  const record: Required<EpisodeDraft> = { ...draft, note: draft.note ?? '' }
  const { form, touched, edit, saved, forget } = useEdits(record)
  const dirty = differs(inOrder(record), inOrder(form))
  useUnsaved(dirty)
  useTellRow(dirty, onDirty)
  const { source, start, end, symptoms } = form
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')
  /** Ответ на «Сохранить», когда запись тем временем удалили. */
  const [result, setResult] = useState<Edited<Episode> | null>(null)
  /** Нажимали «Сохранить» с кривыми датами: замечание видно, пока их не поправят. */
  const [checked, setChecked] = useState(false)
  const problem = episodeDatesProblem(form, touched)
  /** Начало уже случилось, конец вписывают и заранее: о будущем конце не спрашивать (Р-129). */
  const oddStart = start === record.start ? null : oddDate('Начало', start, today(), { past: true })
  const oddEnd = end === record.end ? null : oddDate('Окончание', end, today())
  const odd = useOddDate(oneQuestion(oddStart, oddEnd))

  /**
   * Одна запись за раз (Я-49 ядра): второй тап, пока идёт первый, ничего
   * не пишет. Сбой оставляет форму открытой с введённым и строкой под ней.
   */
  function submit(event: FormEvent) {
    event.preventDefault()
    save(false)
  }

  /** `sure` — о необычной дате уже ответили «записать как есть». */
  function save(revive: boolean, sure = false) {
    setChecked(problem !== null)
    if (problem !== null) return

    const title = form.title.trim()
    if (!title) return
    if (!sure && odd.asks(revive)) return

    const note = form.note.trim()
    const next: EpisodeDraft = { title, source, start, end, symptoms, ...(note ? { note } : {}) }
    const changed = changedFields(record, { ...form, title, note }, touched)
    void once(async () => {
      setFailure('')
      setResult(null)
      try {
        const answer = await onSubmit(next, changed, revive)
        if (answer) setResult(answer)
        if (answer?.kind !== 'gone') saved()
      } catch (error) {
        setFailure(notSaved(error))
      }
    })
  }

  /** Новый симптом пишется сразу; не записался — та же строка под формой. */
  async function createSymptom(name: string) {
    try {
      return await health.ensureTag(name, 'symptom')
    } catch (error) {
      setFailure(notSaved(error))
      return null
    }
  }

  return (
    <form className="form block" onSubmit={submit}>
      <label className="field">
        <span>Что за эпизод</span>
        <input
          value={form.title}
          placeholder="ОРВИ, поясница, зуб"
          autoFocus
          onChange={(event) => edit({ title: event.target.value })}
        />
      </label>

      <div className="field">
        <span>Диагноз</span>
        <div className="row">
          <button
            type="button"
            className={source === 'self' ? 'btn btn--primary' : 'btn'}
            onClick={() => edit({ source: 'self' })}
          >
            Сам
          </button>
          <button
            type="button"
            className={source === 'doctor' ? 'btn btn--primary' : 'btn'}
            onClick={() => edit({ source: 'doctor' })}
          >
            Врач
          </button>
        </div>
      </div>

      <div className="field">
        <span>Начало</span>
        <div className="row">
          <input
            ref={oddStart ? odd.field : undefined}
            type="date"
            value={start}
            onChange={(event) => edit({ start: event.target.value })}
          />
          <TodayButton value={start} onPick={(day) => edit({ start: day })} />
        </div>
        <FieldNote text={checked && problem === 'no-start' && dateNote(start)} />
      </div>

      <div className="field">
        <span>Окончание</span>
        <div className="row row--wrap">
          <input
            ref={oddStart ? undefined : odd.field}
            type="date"
            value={end ?? ''}
            onChange={(event) => edit({ end: event.target.value || null })}
          />
          {/* Здесь «сегодня» — это «выздоровел сегодня» прямо из формы. */}
          <TodayButton value={end} onPick={(day) => edit({ end: day })} />
          <button
            type="button"
            className="btn"
            onClick={() => edit({ end: null })}
            disabled={end === null}
          >
            {end === null ? 'Ещё болею' : 'Сбросить'}
          </button>
        </div>
        <FieldNote text={checked && problem === 'end-before-start' && NOTES.endBeforeStart} />
      </div>

      <SymptomPicker
        selected={symptoms}
        tags={health.tags}
        episodes={health.episodes.map((state) => state.episode)}
        onChange={(ids) => edit({ symptoms: ids })}
        onCreate={createSymptom}
      />

      <label className="field">
        <span>Заметка</span>
        <textarea
          rows={2}
          value={form.note}
          onChange={(event) => edit({ note: event.target.value })}
        />
      </label>

      <OddDate odd={odd} busy={busy} onWrite={(revive) => save(revive, true)}>
        <div className="form__actions">
          {onCancel && (
            <button type="button" className="btn" onClick={onCancel}>
              Отмена
            </button>
          )}
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {submitLabel}
          </button>
        </div>
      </OddDate>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
      <EditedNote
        result={result}
        names={{}}
        onRevive={() => save(true)}
        onClose={() => {
          if (result?.kind === 'gone') forget()
          setResult(null)
        }}
      />
    </form>
  )
}
