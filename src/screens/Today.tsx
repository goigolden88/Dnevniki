import { useCallback } from 'react'
import { OWN_STORES } from '../app/model.ts'
import { useCurrency } from '../app/useCurrency.ts'
import { CHANGES } from '../changes.ts'
import { CycleList } from '../modules/cycles/CycleList.tsx'
import { CycleSearch } from '../modules/cycles/CycleSearch.tsx'
import { useCycles } from '../modules/cycles/useCycles.ts'
import { useMarkedHere } from '../modules/cycles/useMarkedHere.ts'
import { OpenEpisodes } from '../modules/health/OpenEpisodes.tsx'
import { useHealth } from '../modules/health/useHealth.ts'
import { ContentNow } from '../modules/content/ContentNow.tsx'
import { useContent } from '../modules/content/useContent.ts'
import { SearchButton, useSearchOver } from '../ui/SearchOver.tsx'
import { formatWeekday, formatWeekdayShort, type DateStr } from '../shared/core/dates.ts'
import { DemoOffer } from '../shared/ui/Demo.tsx'
import { IosNote } from '../shared/ui/Install.tsx'
import { Nearby } from '../shared/ui/Nearby.tsx'
import { TopBar, type TopBarItem } from '../shared/ui/TopBar.tsx'
import { useToday } from '../shared/ui/useToday.ts'
import { useFirstRun } from '../shared/screens/useFirstRun.ts'
import { useWhatsNew } from '../shared/screens/useWhatsNew.ts'
import { Welcome } from './Welcome.tsx'
import { WhatsNew } from '../shared/screens/WhatsNew.tsx'
import { Headline } from '../shared/screens/Headline.tsx'
import { OnThisDay } from '../shared/screens/OnThisDay.tsx'
import { kindLabel, memories, MEMORY_ORDER, type Data } from '../registry.ts'
import { headlineFacts, lastEntryDay, todayFacts, type FactButton, type TodayFact } from './facts.ts'
import { useQuestionOfDay } from './useQuestionOfDay.ts'

/** Меню «⋯» (Р-122). Точка о синхронизации — на кнопке и у «Настроек», рисует её ядро. */
const MENU: readonly TopBarItem[] = [
  { to: '/ai', name: 'Спросить ИИ' },
  { to: '/help', name: 'Справка' },
  { to: '/settings', name: 'Настройки', sync: true },
]

/**
 * `вторник, 22 декабря` → `вт 22 дек`: рядом с лупой на телефоне целиком не
 * помещается. Без запятой: на 320 px крупным шрифтом на счету каждый знак.
 */
function shortDay(day: DateStr): string {
  const [date = '', month = ''] = (formatWeekday(day).split(', ')[1] ?? '').split(' ')
  return `${formatWeekdayShort(day)} ${date} ${month.slice(0, 3)}`
}

export function Today() {
  // День — один на шапку, факты и «Заголовок»; сменяется в полночь сам.
  const day = useToday()
  const first = useFirstRun(OWN_STORES)
  const news = useWhatsNew(first, CHANGES)

  // Записи — здесь, а не в блоках: у «Заголовка» и блоков они общие, свой
  // экземпляр хука о правке из соседнего не узнал бы.
  const health = useHealth()
  const content = useContent()
  const cycles = useCycles()
  const marked = useMarkedHere(cycles.states)
  const currency = useCurrency()
  const onThisDay = useCallback((data: Data, on: DateStr) => memories(data, on, currency), [currency])

  const ready =
    health.status === 'ready' && content.status === 'ready' && content.datesRead && cycles.status === 'ready'
  const episodes = health.episodes.map((state) => state.episode)
  // Половины фактов не бывает: заголовок выбрался бы из неё и простоял до
  // завтра. День циклов в полночь расходится с `day` на отрисовку — тоже ждём.
  const data =
    ready && cycles.day === day
      ? {
          episodes,
          sessions: health.sessions,
          cycles: cycles.states,
          entries: content.entries,
          dates: content.dates,
        }
      : null
  const lastEntry = lastEntryDay(
    episodes,
    health.measures,
    health.sessions,
    content.entries,
    cycles.items,
    cycles.events,
  )
  // Одна запись — один раз (Р-129): о которой вопрос, ту «Заголовок» не предлагает.
  const question = useQuestionOfDay(data && todayFacts(data, day), day, lastEntry)
  const facts = data && question !== undefined ? headlineFacts(data, day, question) : null

  /** Кнопки пишут то же, что в карточках. Не записалось — факт остаётся, причина — под фразой. */
  async function act({ episode, item, entry }: TodayFact, action: string) {
    const button = action as FactButton
    if (button === 'recover' && episode) await health.closeEpisode(episode.id)
    if (button === 'mark' && item) await cycles.mark(item)
    if (button === 'start' && entry) await content.startEntry(entry.id)
    // Ответы на вопрос дня (Р-123) — те же, что в карточке; `finish` — и «Посмотрел» у фильма (Р-132).
    if (button === 'finish' && entry) await content.finishEntry(entry.id)
    if (button === 'drop' && entry) await content.dropEntry(entry.id)
    if (button === 'touch' && entry) await content.touchEntry(entry.id)
    if (button === 'remove' && entry) await content.removeEntry(entry.id)
  }

  async function undo({ episode, item, entry }: TodayFact, action: string) {
    const button = action as FactButton
    if (button === 'recover' && episode) await health.reopenEpisode(episode.id)
    // Повторная отметка снимает сегодняшнюю (Р-114).
    if (button === 'mark' && item) await cycles.mark(item)
    if ((button === 'start' || button === 'remove') && entry) await content.returnEntry(entry)
    // Не `returnEntry`: прежнее окончание, а фильму и начало, возвращает только эта (Р-104, Р-131).
    if ((button === 'finish' || button === 'drop') && entry) await content.reopenEntry(entry.id, entry)
  }

  // Сбой чтения базы скажет список циклов: читают они одну и ту же.
  const errors = ready ? [health.error, content.error, cycles.error].filter(Boolean) : []
  /** Сбой записи — здесь для всех блоков: сами они обычно свёрнуты. */
  const failure = errors.length > 0 && (
    <p className="error" role="alert">
      Не сохранилось: {errors.join('; ')}
    </p>
  )

  // Лупа в шапке (Р-134): поиск по циклам вместо остального экрана.
  const search = useSearchOver()

  return (
    <>
      {search.open && (
        <>
          {failure}
          <CycleSearch search={search} cycles={cycles} hold={marked.hold} />
        </>
      )}

      {/* На время поиска остальное спрятано, а не убрано: набранное в формах
          и раскрытые блоки на месте. */}
      <div hidden={search.open}>
        <TopBar title="Сейчас" day={day} items={MENU}>
          {/* На телефоне — вместо дня рядом с названием (стили). */}
          <span className="topbar__day" title={formatWeekday(day)}>
            {shortDay(day)}
          </span>
          {cycles.items.length > 0 && <SearchButton search={search} />}
        </TopBar>

        {/* Первый запуск (Р-70): демо — один раз и только устройству без токена
            «семья» (Я-45 «FamilyCore»), затем приветствие, пока база пуста
            и его не закрыли. */}
        <DemoOffer own={OWN_STORES} />
        {first.welcome && <Welcome onDone={first.dismissWelcome} />}

        {/* «Заголовок» (Р-122): главное на сегодня одной фразой, под ней строки. */}
        <Headline facts={facts} day={day} lastEntry={lastEntry} onAct={act} onUndo={undo} />

        {failure}

        {/* После обновления (Р-71): что поменялось. */}
        {news.show.length > 0 && <WhatsNew changes={news.show} onDone={news.dismiss} />}

        {/* iPhone во вкладке Safari (Р-69): у установленного своё хранилище. */}
        {first.iosNote && (
          <section className="stub block">
            <IosNote empty={first.iosNote === 'before'} />
            <button type="button" className="link-btn" onClick={first.hideIosNote}>
              Скрыть
            </button>
          </section>
        )}

        {/* Экран — единственное место, где модули встречаются: сами они
            друг про друга не знают (02-Архитектура, «Правила»).
            Порядок по срочности: болезнь идёт раньше сериала, сериал —
            раньше сроков, потому что он про сегодня, а срок про календарь.
            Блоки свёрнуты (Р-122): главное из них уже сказано выше. */}
        <OpenEpisodes health={health} />

        {/* «Смотрю сейчас» и «Выходит» (Р-110). */}
        <ContentNow content={content} />

        <CycleList cycles={cycles} marked={marked} />

        {/* «Рядом» (Р-117): что ждёт в соседних приложениях. Под циклами —
            сначала свои дела; никто не зовёт — блока нет. */}
        <Nearby />

        {/* «В этот день» (Р-116). Последним: это повод вспомнить, а не дело на сегодня. */}
        <OnThisDay feedItems={onThisDay} order={MEMORY_ORDER} kindLabel={kindLabel} />
      </div>
    </>
  )
}
