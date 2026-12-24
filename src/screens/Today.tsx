import { Link } from 'react-router-dom'
import { OWN_STORES } from '../app/model.ts'
import { CHANGES } from '../changes.ts'
import { formatDateLong } from '../shared/core/dates.ts'
import { CycleList } from '../modules/cycles/CycleList.tsx'
import { OpenEpisodes } from '../modules/health/OpenEpisodes.tsx'
import { ContentNow } from '../modules/content/ContentNow.tsx'
import { DemoOffer } from '../shared/ui/Demo.tsx'
import { IosNote } from '../shared/ui/Install.tsx'
import { Nearby } from '../shared/ui/Nearby.tsx'
import { useSyncStatus } from '../shared/ui/useSync.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useFirstRun } from '../shared/screens/useFirstRun.ts'
import { useWhatsNew } from '../shared/screens/useWhatsNew.ts'
import { Welcome } from './Welcome.tsx'
import { WhatsNew } from '../shared/screens/WhatsNew.tsx'
import { AskAiLink } from '../shared/screens/AskAi.tsx'
import { OnThisDay } from '../shared/screens/OnThisDay.tsx'
import { kindLabel, memories, MEMORY_ORDER } from '../registry.ts'

export function Today() {
  // Число в шапке сменяется в полночь само, вместе с ним перерисовывается
  // «Смотрю сейчас»: свой день оно берёт при отрисовке.
  const day = useToday()
  const status = useSyncStatus()
  const first = useFirstRun(OWN_STORES)
  const news = useWhatsNew(first, CHANGES)

  // Синхронизация живёт в фоне, и единственное место, где о ней можно
  // узнать, — «Настройки». Точка на шестерёнке говорит, что туда стоит
  // заглянуть: красная — что-то сломалось, тусклая — очередь не ушла.
  // Раньше она стояла на вкладке настроек; вкладки не стало (Р-43),
  // и здесь её видно даже лучше — это первый экран при запуске.
  const mark = status.state === 'error' ? 'dot dot--error' : status.pending > 0 ? 'dot' : ''

  return (
    <>
      <header className="screen-head">
        <div className="screen-head__row">
          <h1>Сейчас</h1>
          {/* Справка рядом с настройками (Р-63): непонятное случается здесь,
              на главном экране, а не в настройках. «Спросить ИИ» — тоже здесь
              (Я-50 «FamilyCore»): спрятанной в «Настройках» выгрузкой не пользуются. */}
          <div className="screen-head__tools">
            <AskAiLink />
            <Link className="gear" to="/help" aria-label="Справка">
              <span aria-hidden="true">?</span>
            </Link>
            <Link className="gear" to="/settings" aria-label="Настройки">
              <span aria-hidden="true">⚙</span>
              {mark && <span className={mark} aria-hidden="true" />}
            </Link>
          </div>
        </div>
        <p className="muted">{formatDateLong(day)}</p>
      </header>

      {/* Первый запуск (Р-70): демо — один раз и только устройству без токена
          «семья» (Я-45 «FamilyCore»), затем приветствие, пока база пуста
          и его не закрыли. */}
      <DemoOffer own={OWN_STORES} />
      {first.welcome && <Welcome onDone={first.dismissWelcome} />}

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
          раньше сроков, потому что он про сегодня, а срок про календарь. */}
      <OpenEpisodes />

      {/* «Смотрю сейчас» и «Выходит» (Р-110). */}
      <ContentNow />

      <CycleList />

      {/* «Рядом» (Р-117): что ждёт в соседних приложениях. Под циклами —
          сначала свои дела; никто не зовёт — блока нет. */}
      <Nearby />

      {/* «В этот день» (Р-116). Последним: это повод вспомнить, а не дело на сегодня. */}
      <OnThisDay feedItems={memories} order={MEMORY_ORDER} kindLabel={kindLabel} />
    </>
  )
}
