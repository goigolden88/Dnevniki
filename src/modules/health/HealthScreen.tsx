import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { today } from '../../shared/core/dates.ts'
import type { Episode } from '../../app/model.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { TodayButton } from '../../ui/TodayButton.tsx'
import type { EpisodeState } from './health.ts'
import { episodeText, sourceText, symptomNames } from './labels.ts'
import { Measures } from './Measures.tsx'
import { Sessions } from './Sessions.tsx'
import { Stats } from './Stats.tsx'
import { SymptomPicker } from './Symptoms.tsx'
import { useHealth, type EpisodeDraft, type Health } from './useHealth.ts'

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
          <button type="button" className="mark" onClick={() => void onClose()}>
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
  const [open, setOpen] = useState(false)

  if (!open) {
    return (
      <button type="button" className="btn btn--wide" onClick={() => setOpen(true)}>
        Завести эпизод
      </button>
    )
  }

  return (
    <EpisodeForm
      health={health}
      draft={{
        title: '',
        source: 'self',
        start: today(),
        end: null,
        symptoms: [],
      }}
      submitLabel="Завести"
      onCancel={() => setOpen(false)}
      onSubmit={async (draft) => {
        await health.addEpisode(draft)
        setOpen(false)
      }}
    />
  )
}

/**
 * Форма эпизода — общая для заведения и правки.
 *
 * «Болею сейчас» — это отсутствие даты окончания, а не отдельное поле:
 * в модели открытость эпизода выражена `end: null`, и второе состояние
 * рядом с ней разъехалось бы с первым.
 */
export function EpisodeForm({
  health,
  draft,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  health: Health
  draft: EpisodeDraft
  submitLabel: string
  onSubmit: (draft: EpisodeDraft) => Promise<void>
  onCancel?: () => void
}) {
  const [title, setTitle] = useState(draft.title)
  const [source, setSource] = useState<Episode['source']>(draft.source)
  const [start, setStart] = useState(draft.start)
  const [end, setEnd] = useState<string | null>(draft.end)
  const [symptoms, setSymptoms] = useState<string[]>(draft.symptoms)
  const [note, setNote] = useState(draft.note ?? '')
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')

  /**
   * Одна запись за раз (Я-49 ядра): второй тап, пока идёт первый, ничего
   * не пишет. Сбой оставляет форму открытой с введённым и строкой под ней.
   */
  function submit(event: FormEvent) {
    event.preventDefault()
    const clean = title.trim()
    if (!clean) return

    const next: EpisodeDraft = {
      title: clean,
      source,
      start,
      end,
      symptoms,
      ...(note.trim() ? { note: note.trim() } : {}),
    }
    void once(async () => {
      setFailure('')
      try {
        await onSubmit(next)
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
          value={title}
          placeholder="ОРВИ, поясница, зуб"
          autoFocus
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>

      <div className="field">
        <span>Диагноз</span>
        <div className="row">
          <button
            type="button"
            className={source === 'self' ? 'btn btn--primary' : 'btn'}
            onClick={() => setSource('self')}
          >
            Сам
          </button>
          <button
            type="button"
            className={source === 'doctor' ? 'btn btn--primary' : 'btn'}
            onClick={() => setSource('doctor')}
          >
            Врач
          </button>
        </div>
      </div>

      <div className="field">
        <span>Начало</span>
        <div className="row">
          <input type="date" value={start} onChange={(event) => setStart(event.target.value)} />
          <TodayButton value={start} onPick={setStart} />
        </div>
      </div>

      <div className="field">
        <span>Окончание</span>
        <div className="row row--wrap">
          <input
            type="date"
            value={end ?? ''}
            onChange={(event) => setEnd(event.target.value || null)}
          />
          {/* Здесь «сегодня» — это «выздоровел сегодня» прямо из формы. */}
          <TodayButton value={end} onPick={setEnd} />
          <button type="button" className="btn" onClick={() => setEnd(null)} disabled={end === null}>
            {end === null ? 'Ещё болею' : 'Сбросить'}
          </button>
        </div>
      </div>

      <SymptomPicker
        selected={symptoms}
        tags={health.tags}
        episodes={health.episodes.map((state) => state.episode)}
        onChange={setSymptoms}
        onCreate={createSymptom}
      />

      <label className="field">
        <span>Заметка</span>
        <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>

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
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
    </form>
  )
}
