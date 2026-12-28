import { useCallback, useMemo, useState } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { useToday } from '../../shared/ui/useToday.ts'
import { suggestPlanned, type EntryType } from './content.ts'
import { EntryCard } from './EntryCard.tsx'
import { RANDOM_TEXT, reasonText, statusLabel, TYPES } from './labels.ts'
import { suggestByReason } from './reasons.ts'
import { isUnreleased } from './release.ts'
import { useForgetOnHide } from '../../ui/useForgetOnHide.ts'
import type { ClosedAt, ClosedList } from './useClosedHere.ts'
import type { Content } from './useContent.ts'
import type { ContentEntry } from '../../app/model.ts'

type Moment = { entries: readonly ContentEntry[]; day: DateStr }

/**
 * По каким записям считать предложения: какими они были, когда было что
 * предложить, — до ухода с экрана, сворачивания или полуночи.
 *
 * Не по нынешним: после «Начал» на место ушедшей встала бы следующая, и
 * список прыгал бы под пальцем. Показать пока нечего — по нынешним: занимать
 * ещё некому, а записи могли только что приехать синхронизацией.
 */
function useMoment({ entries, dates }: Content): Moment {
  const day = useToday()
  const [held, setHeld] = useState<Moment | null>(null)
  useForgetOnHide(useCallback(() => setHeld(null), []))

  if (held !== null && held.day === day) return held
  const now = { entries, day }
  if (suggestByReason(entries, day, null, dates).length > 0) setHeld(now)
  return now
}

/**
 * Записи, у карточек которых здесь открыта форма, и `content` для этих
 * карточек. Записал в карточке дату впереди — она стоит, пока форма открыта:
 * исчезни карточка сразу, форма закрылась бы под пальцем (Р-115).
 */
function useOpenHere(content: Content): { open: ReadonlySet<string>; cards: Content } {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const { pin } = content
  const pinHere = useCallback(
    (entry: ContentEntry, form: boolean) => {
      const unpin = pin(entry, form)
      setOpen((all) => new Set(all).add(entry.id))
      return () => {
        unpin()
        setOpen((all) => new Set([...all].filter((id) => id !== entry.id)))
      }
    },
    [pin],
  )
  return { open, cards: { ...content, pin: pinHere } }
}

/**
 * «Что посмотреть»: до трёх записей «к просмотру» с причиной (Р-108), под
 * ними — «3 случайных», над ними — чипы типов, если их в списке больше одного.
 *
 * Только показ: ни предложения, ни случайные, ни выбранный тип никуда не
 * пишутся и живут, пока открыт экран. Карточки те же, что в «Записях», и
 * тап по ним делает то же самое.
 *
 * Хранятся номера, а не сами записи: начал смотреть, удалил или вписал дату
 * впереди — запись уходит из набора сразу, без нового нажатия. Фильм после
 * «Посмотрел» стоит с рядом оценок, пока не ушли с экрана (Р-131).
 *
 * Не вышедшее не предлагается (Р-115). Записи для причин — на момент, а
 * найденные даты — нынешние: читаются они позже записей.
 */
export function Suggest({
  content,
  placed,
  closedHere,
}: {
  content: Content
  /** `content.placed`, где фильм, закрытый здесь, ещё «к просмотру» (Р-131). */
  placed: readonly ContentEntry[]
  closedHere: ClosedList
}) {
  const moment = useMoment(content)
  const [type, setType] = useState<EntryType | null>(null)
  const [ids, setIds] = useState<string[]>([])
  const { open, cards } = useOpenHere(content)
  const { dates } = content
  const offers = useMemo(() => {
    // Привязал в открытой карточке к сериалу, который ещё не вышел, — она стоит.
    const known = new Map([...dates].filter(([id]) => !open.has(id)))
    return suggestByReason(moment.entries, moment.day, type, known)
  }, [moment, type, dates, open])

  const planned = placed.filter((entry) => entry.status === 'planned')
  if (planned.length === 0) return null
  // Закрытый здесь стоит, но в счёт списка уже не идёт.
  const waiting = planned.filter((entry) => !closedHere.wishes.has(entry.id))

  /** По записи, какая она сейчас: в `placed` правимая — какой была. */
  const isAhead = (entry: ContentEntry) =>
    !open.has(entry.id) && isUnreleased(content.entryOf(entry.id) ?? entry, moment.day, dates)
  const find = (id: string) => planned.find((entry) => entry.id === id && !isAhead(entry))
  // Начал последнюю из выбранного типа — его чип остаётся: иначе выбор
  // сбросился бы сам, и на место ушедшей встали бы записи других типов.
  const types = TYPES.filter(({ key }) => key === type || planned.some((entry) => entry.type === key))
  const reasons = offers.flatMap(({ entry, reason }) => {
    const now = find(entry.id)
    return now === undefined ? [] : [{ entry: now, reason: reasonText(reason, moment.day) }]
  })
  const random = ids.flatMap((id) => find(id) ?? [])
  const left = waiting.filter((entry) => type === null || entry.type === type)

  /** Карточка в одном из двух списков: закрытая здесь стоит на месте с «Отменить» (Р-131). */
  const card = (entry: ContentEntry, at: ClosedAt, reason?: string) => (
    <EntryCard
      key={entry.id}
      entry={entry}
      content={cards}
      closed={closedHere.closedAt(at, entry.id)}
      onClose={(each, place) => closedHere.hold(each, place, at)}
      onRate={(each, score) => closedHere.holdScore(each.id, score)}
      {...(reason === undefined ? {} : { reason })}
    />
  )

  const draw = (of: EntryType | null, previous: readonly string[]) => {
    // Отбор — до `suggestPlanned`: она общая со срезом, а тот выбирает из всего списка.
    const fits = (entry: ContentEntry) => of === null || entry.type === of
    const pool = content.entries.filter((entry) => fits(entry) && !isAhead(entry))
    // Закрытый здесь стоит с «Отменить» и рядом оценок и после нового набора.
    const stays = random.filter((entry) => fits(entry) && closedHere.closedAt('random', entry.id) !== undefined)
    const shown = previous.filter((id) => !closedHere.wishes.has(id))
    setIds([...stays, ...suggestPlanned(pool, shown)].map((entry) => entry.id))
  }
  const pick = (next: EntryType | null) => {
    if (next === type) return
    setType(next)
    // Случайные уже на экране — новый набор из выбранного типа.
    if (random.length > 0) draw(next, [])
  }

  return (
    <Fold id="content:suggest" title="Что посмотреть" summary={waiting.length}>
      <div className="suggest">
        {types.length > 1 && (
          <div className="chips">
            {[{ key: null, label: 'Всё' }, ...types].map((each) => (
              <button
                key={each.key ?? ''}
                type="button"
                className={each.key === type ? 'chip chip--on' : 'chip'}
                aria-pressed={each.key === type}
                onClick={() => pick(each.key)}
              >
                {each.label}
              </button>
            ))}
          </div>
        )}

        {reasons.length > 0 && (
          <ul className="cycles">
            {reasons.map(({ entry, reason }) => card(entry, 'offers', reason))}
          </ul>
        )}

        {left.length === 0 ? (
          <p className="muted">
            {type === null
              ? `В «${statusLabel('planned')}» больше ничего нет.`
              : `Этого типа в «${statusLabel('planned')}» больше нет.`}
          </p>
        ) : left.every(isAhead) ? (
          <p className="muted">Всё из этого списка ещё не вышло.</p>
        ) : (
          <button type="button" className="btn btn--wide" onClick={() => draw(type, ids)}>
            {RANDOM_TEXT}
          </button>
        )}

        {random.length > 0 && (
          <ul className="cycles">
            {random.map((entry) => card(entry, 'random'))}
          </ul>
        )}
      </div>
    </Fold>
  )
}
