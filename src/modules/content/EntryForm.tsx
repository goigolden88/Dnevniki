import { useState, type FormEvent, type Ref } from 'react'
import { duplicateText, formatScore, kindText, SCORE_NOTE, statusLabel, TYPES } from './labels.ts'
import {
  datesAsked,
  entryChanges,
  parseScore,
  SCORE_MAX,
  SCORE_MIN,
  scoreRejected,
  sameTitle,
  similarTitles,
} from './content.ts'
import {
  afterPick,
  editsOneDate,
  isWatchedFilm,
  newEntryFields,
  oneDateEnd,
  pickedDates,
  withOneDate,
  type OwnChoice,
} from './form.ts'
import { ScoreRow } from './ScoreRow.tsx'
import type { EntryDraft } from './useContent.ts'
import type { ContentEntry } from '../../app/model.ts'
import { FieldNote } from '../../ui/FieldNote.tsx'
import { oddDate, oneQuestion } from '../../ui/oddDate.ts'
import { OddDate } from '../../ui/OddDate.tsx'
import { TodayButton, YesterdayButton } from '../../ui/TodayButton.tsx'
import { useEdits } from '../../ui/useEdits.ts'
import { useOddDate } from '../../ui/useOddDate.ts'
import { today } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { askToLeave, differs, leaveQuietly } from '../../shared/ui/leave.ts'
import { notSaved, useOnce } from '../../shared/ui/once.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'

const STATUSES: ContentEntry['status'][] = ['planned', 'active', 'done', 'dropped']

/**
 * Дата с выбором точности (Р-25).
 *
 * По умолчанию месяц: в дневнике просмотренного дней не было ни у одной
 * из 72 записей, и подставлять первое число значит записать выдумку
 * фактом. День доступен переключателем — для того, что заводится сегодня
 * и дату которого помнишь точно.
 *
 * `<input type="month">` отдаёт ровно `YYYY-MM`, а `type="date"` —
 * `YYYY-MM-DD`. Ни то ни другое дополнительного разбора не требует.
 *
 * `dayFirst` — пустое поле спрашивает сразу день: у даты выхода (Р-109) он
 * обычно объявлен, а месяц — запасной случай. `yesterday` — рядом с «сегодня»
 * ещё и «вчера»: у просмотренного фильма (Р-130).
 */
export function PrecisionDate({
  label,
  value,
  onChange,
  dayFirst = false,
  yesterday = false,
  field,
}: {
  label: string
  value: string | null
  onChange: (value: string | null) => void
  dayFirst?: boolean
  yesterday?: boolean
  /** Само поле — форме, которая поставит в него курсор. */
  field?: Ref<HTMLInputElement>
}) {
  // Точность выводится из самого значения, отдельного поля нет — ровно
  // по той причине, по которой его нет и в модели: забыть невозможно.
  // Помнится только просьба «Уточнить день», пока дня ещё нет: значение
  // под полем меняет и синхронизация, и поле показывает его как есть.
  const [asked, setAsked] = useState(dayFirst && value === null)
  const precise = asked || (value !== null && value.length > 7)

  function toggle() {
    // День → месяц: хвост отрезается, месяц остаётся.
    if (precise) onChange(value === null ? null : value.slice(0, 7))
    setAsked(!precise)
  }

  function pick(next: string | null) {
    // Стёр день — поле остаётся полем дня, а не превращается в месяц.
    setAsked(precise)
    onChange(next)
  }

  return (
    <div className="field">
      <span>{label}</span>
      <div className="row row--wrap">
        <input
          ref={field}
          type={precise ? 'date' : 'month'}
          value={precise ? (value ?? '') : (value ?? '').slice(0, 7)}
          onChange={(event) => pick(event.target.value || null)}
        />
        {/* «Сегодня» ставит день, а не месяц (Р-51): месяц по умолчанию нужен
            там, где день забыт, а сегодняшний день известен наверняка. */}
        <TodayButton value={value} onPick={onChange} />
        {yesterday && <YesterdayButton value={value} onPick={onChange} />}
        <button type="button" className="btn" onClick={toggle}>
          {precise ? 'Только месяц' : 'Уточнить день'}
        </button>
      </div>
    </div>
  )
}

/**
 * Форма записи — общая для заведения и правки.
 *
 * Статус правит форму, а не украшает её: у «к просмотру» даты начала нет
 * по определению (Р-21), и поле для неё не показывается вовсе. Дата
 * окончания спрашивается только у законченного — и остаётся
 * необязательной: у всех перенесённых записей её нет, и это нормально (Р-42).
 *
 * У просмотренного фильма дата одна — «Когда посмотрел», а у нового под ней
 * ещё и ряд оценок (Р-130). Правило — в `form.ts`.
 *
 * Помнит только поменянные поля (`useEdits`): остальные показывают запись,
 * какая она сейчас, — синхронизация меняет её под открытой формой.
 */
export function EntryForm({
  draft,
  entries,
  selfId,
  submitLabel,
  onSubmit,
  onCancel,
  onOpen,
}: {
  draft: EntryDraft
  /** Записи, среди которых ищется совпадение названия. */
  entries: readonly ContentEntry[]
  /** Правимая запись: о самой себе форма не предупреждает. */
  selfId?: string
  submitLabel: string
  /**
   * Заведению нужна форма целиком, правке — только `changed`; `revive` — человек
   * ответил «вернуть» об удалённой. Правка отдаёт, чем кончилось (Р-128).
   */
  onSubmit: (
    draft: EntryDraft,
    changed: Partial<EntryDraft>,
    revive: boolean,
  ) => Promise<Edited<ContentEntry> | void>
  onCancel?: () => void
  /**
   * Тап по строке «Похожие уже есть» (Р-101): форма закрывается без записи,
   * открывается та запись. Нет — подсказок под названием нет.
   */
  onOpen?: (id: string) => void
}) {
  const record: Required<EntryDraft> = {
    ...draft,
    titleOrig: draft.titleOrig ?? '',
    comment: draft.comment ?? '',
  }
  const written = { ...record, score: draft.score === null ? '' : formatScore(draft.score) }
  const { form: edited, touched, edit, saved } = useEdits(written)
  const isNew = selfId === undefined
  // У новой записи статус и даты не хранятся, а считаются: своё помнится
  // отдельно — тап по уже выбранному чипу тоже выбор (Р-130). В «Правке» оно
  // отличает вписанную дату от подставленной (Р-131).
  const [own, setOwn] = useState<OwnChoice>(() => ({ day: today() }))
  const form = isNew ? { ...edited, ...newEntryFields(edited.type, own) } : edited
  const { type, title, status, start, end } = form
  const oneDate = isNew ? isWatchedFilm(type, status) && start === end : editsOneDate(record, form)
  const dirty = differs(written, form)
  useUnsaved(dirty)
  const { busy, once } = useOnce()
  const [failure, setFailure] = useState('')
  /** Ответ на «Сохранить», когда запись тем временем удалили. */
  const [result, setResult] = useState<Edited<ContentEntry> | null>(null)
  const [checked, setChecked] = useState(false)
  // Нетронутая оценка не проверяется: кривая из файла не запирает форму.
  const badScore = touched.includes('score') && scoreRejected(form.score)
  // Непонятое, набранное до «Фильма», остаётся на виду: ряд его не показал бы.
  const scoreRow = isNew && isWatchedFilm(type, status) && !scoreRejected(form.score)

  // Предупреждение, а не запрет: сохранить можно и с ним.
  const duplicate = duplicateText(sameTitle(entries, title, selfId))
  // «Может, ты про эту?» (Р-101): то, что уже заведено под похожим именем.
  const similar = onOpen ? similarTitles(entries, title, selfId) : []

  const asked = datesAsked(status)
  // О будущем не спрашивается: премьеру вписывают и заранее (Р-129).
  const startLabel = oneDate ? 'Когда посмотрел' : 'Начало'
  const oddStart = asked.start && start !== record.start ? oddDate(startLabel, start, today()) : null
  const oddEnd = asked.end && !oneDate && end !== record.end ? oddDate('Окончание', end, today()) : null
  const odd = useOddDate(oneQuestion(oddStart, oddEnd))

  /**
   * Смена статуса чинит дату, а не оставляет её в противоречии: начатое без
   * даты потеряет год и уедет в `undated.json` (Р-34). Дату, которая у записи
   * уже есть, она не трогает — статус можно вернуть обратно. У новой записи
   * и у фильма из «к просмотру» остаётся и вписанная (Р-131).
   */
  function pickStatus(next: ContentEntry['status']) {
    const picked = afterPick(own, today(), next)
    setOwn(picked)
    if (!isNew) edit({ status: next, ...pickedDates(record, form, next, picked) })
  }

  function pickType(next: ContentEntry['type']) {
    edit({ type: next })
    if (isNew) setOwn((now) => afterPick(now, today()))
  }

  function editStart(value: string | null) {
    setOwn((now) => (oneDate ? withOneDate(now, value) : { ...now, start: value }))
    if (!isNew) edit(oneDate ? { start: value, end: oneDateEnd(record, value) } : { start: value })
  }

  function editEnd(value: string | null) {
    setOwn((now) => ({ ...now, end: value }))
    if (!isNew) edit({ end: value })
  }

  /**
   * Тап по «Похожим» закрывает форму и уходит к другой записи одним шагом:
   * спроси об этом сам переход, формы к вопросу уже не было бы (Р-125). Одно
   * название у новой записи терять не жалко — его набирали ради подсказки.
   */
  function openSimilar(id: string) {
    if (!onOpen) return
    const leave = () => onOpen(id)
    if (!dirty) return leave()
    const onlyTitle = isNew &&!differs({ ...written, title }, form)
    if (onlyTitle) leaveQuietly(leave)
    else askToLeave(leave)
  }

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
    setChecked(badScore)
    if (badScore) return

    const clean = title.trim()
    if (!clean) return
    if (!sure && odd.asks(revive)) return

    const titleOrig = form.titleOrig.trim()
    const comment = form.comment.trim()
    // «Просмотрено» могли выбрать здесь же: дата подставлена, а окончания ещё нет.
    const closing = oneDate && !isNew ? oneDateEnd(record, start) : end
    const after = {
      type,
      title: clean,
      start: asked.start ? start : null,
      end: asked.end ? closing : null,
      status,
      score: parseScore(form.score),
    }
    const next: EntryDraft = {
      ...after,
      ...(titleOrig ? { titleOrig } : {}),
      ...(comment ? { comment } : {}),
    }
    const changed = entryChanges(record, { ...after, titleOrig, comment }, oneDate ? [...touched, 'end'] : touched)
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

  return (
    <form className="form block" onSubmit={submit}>
      <div className="field">
        <span>Что это</span>
        <div className="chips">
          {TYPES.map((each) => (
            <button
              key={each.key}
              type="button"
              className={each.key === type ? 'chip chip--on' : 'chip'}
              aria-pressed={each.key === type}
              onClick={() => pickType(each.key)}
            >
              {each.label}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>Название</span>
        <input
          value={title}
          placeholder="Фрирен"
          autoFocus
          onChange={(event) => edit({ title: event.target.value })}
        />
        {duplicate && (
          <small className="field__warn" role="status">
            {duplicate}
          </small>
        )}
      </label>

      {/* Не внутри подписи поля: кнопка в <label> отдавала бы тап полю. */}
      {onOpen && similar.length > 0 && (
        <div className="similar">
          <span className="similar__head muted">Похожие уже есть</span>
          <ul className="similar__list">
            {similar.map((entry) => {
              const kind = kindText(entry)
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="similar__item"
                    title={`${entry.title} — ${kind}`}
                    onClick={() => openSimilar(entry.id)}
                  >
                    <span className="similar__title">{entry.title}</span>
                    <span className="similar__kind muted">— {kind}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <label className="field">
        <span>Оригинальное название</span>
        <input
          value={form.titleOrig}
          placeholder="необязательно"
          onChange={(event) => edit({ titleOrig: event.target.value })}
        />
      </label>

      <div className="field">
        <span>Статус</span>
        <div className="chips">
          {STATUSES.map((each) => (
            <button
              key={each}
              type="button"
              className={each === status ? 'chip chip--on' : 'chip'}
              aria-pressed={each === status}
              onClick={() => pickStatus(each)}
            >
              {statusLabel(each)}
            </button>
          ))}
        </div>
      </div>

      {asked.start && (
        <PrecisionDate
          label={startLabel}
          value={start}
          onChange={editStart}
          yesterday={oneDate}
          field={oddStart ? odd.field : undefined}
        />
      )}
      {asked.end && !oneDate && (
        <PrecisionDate
          label="Окончание, если помнишь"
          value={end}
          onChange={editEnd}
          field={oddStart ? undefined : odd.field}
        />
      )}

      {scoreRow ? (
        <div className="field">
          <span>Оценка, если хочешь</span>
          <ScoreRow
            score={parseScore(form.score)}
            onPick={(score) => edit({ score: score === null ? '' : formatScore(score) })}
          />
        </div>
      ) : (
        <label className="field">
          <span>Оценка</span>
          <input
            className="score-input"
            value={form.score}
            inputMode="decimal"
            placeholder={`${SCORE_MIN}–${SCORE_MAX}, можно с десятыми`}
            onChange={(event) => edit({ score: event.target.value })}
          />
          <FieldNote text={checked && badScore && SCORE_NOTE} />
        </label>
      )}

      <label className="field">
        <span>Комментарий</span>
        <textarea
          rows={3}
          value={form.comment}
          onChange={(event) => edit({ comment: event.target.value })}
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
      <EditedNote result={result} names={{}} onRevive={() => save(true)} onClose={() => onCancel?.()} />
    </form>
  )
}
