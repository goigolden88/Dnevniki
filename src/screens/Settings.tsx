import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../app/core.ts'
import { useCurrency } from '../app/useCurrency.ts'
import { days, today, type DateStr } from '../shared/core/dates.ts'
import { OWN_STORES, SCHEMA_VERSION, SYNCED_STORES } from '../app/model.ts'
import type { EventKind, SyncedStore } from '../app/model.ts'
import { deletedRows } from '../deleted.ts'
import { CONTENT_EVERY_DAYS, enableReminders, reminders } from '../notify.ts'
import { CategorySettings } from '../modules/cycles/Categories.tsx'
import { STALE_RULE_TEXT, statusLabel } from '../modules/content/labels.ts'
import { QuickSettings } from '../modules/cycles/Quick.tsx'
import { HealthNames } from '../modules/health/Names.tsx'
import { importPrompt, KIND_ORDER, KINDS, markdownExport, planImport } from '../registry.ts'
import { backupNote, backupSummary } from '../shared/ui/backup.ts'
import { canShareFiles, deliver, type Via } from '../shared/ui/deliver.ts'
import { DemoSettings } from '../shared/ui/Demo.tsx'
import { Fold } from '../shared/ui/Fold.tsx'
import { CHANGES } from '../changes.ts'
import { RecentlyDeleted } from '../shared/screens/RecentlyDeleted.tsx'
import { ChangeList } from '../shared/screens/WhatsNew.tsx'
import { InstallNote } from '../shared/ui/Install.tsx'
import { NearbySetting } from '../shared/ui/Nearby.tsx'
import { ReportBug } from '../shared/ui/Report.tsx'
import { isEmptyBase } from '../shared/screens/firstRun.ts'
import { ImportRecords } from '../shared/screens/ImportRecords.tsx'
import { ReminderSettings } from '../shared/ui/ReminderSettings.tsx'
import { SyncSettings } from '../shared/ui/SyncSettings.tsx'
import { useSyncStatus } from '../shared/ui/useSync.ts'
import { CurrencySettings } from './CurrencySettings.tsx'

const LABELS: Record<SyncedStore, string> = {
  items: 'Позиции циклов',
  categories: 'Категории циклов',
  tags: 'Теги',
  templates: 'Шаблоны',
  cycleEvents: 'Отметки циклов',
  episodes: 'Эпизоды',
  measures: 'Измерения',
  sessions: 'Тренировки',
  content: 'Контент',
}

type Row = { store: SyncedStore; live: number; total: number }

type State =
  | { status: 'loading' }
  | { status: 'ready'; rows: Row[]; dirty: number }
  | { status: 'failed'; message: string }

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Настройки разделами (Р-61).
 *
 * Разделы свёрнуты, пока их не открыли: в настройки заходят за чем-то
 * одним, и экран читается как оглавление. Итог у заголовка говорит,
 * стоит ли разворачивать, — ошибка синхронизации и отсутствие копии
 * видны и у свёрнутого.
 */
export function Settings() {
  const [state, setState] = useState<State>({ status: 'loading' })

  const load = useCallback(async () => {
    try {
      await db.ready()
      const rows: Row[] = []
      for (const store of SYNCED_STORES) {
        rows.push({
          store,
          live: await db.count(store),
          total: await db.count(store, { includeDeleted: true }),
        })
      }
      const dirty = (await db.listDirty()).length
      setState({ status: 'ready', rows, dirty })
    } catch (error) {
      setState({ status: 'failed', message: describe(error) })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <header className="screen-head">
        <h1>Настройки</h1>
        <p className="muted">
          <Link to="/help">Справка</Link> — как всё устроено: синхронизация, импорт, напоминания.
        </p>
      </header>

      <SyncSettings onChanged={load} />

      <ReminderSettings reminders={REMINDERS} about={REMINDER_ABOUT} button="Напоминать о просроченном" />

      {/* «Рядом» (Р-117). В демо соседей не показывают — выключать нечего. */}
      {!db.demo && (
        <Fold id="settings:nearby" title="Рядом" folded>
          <NearbySetting />
          <p className="muted">
            Галочка — только для этого устройства. Соседние приложения видят от «Дневников» один повод,
            первый по порядку: «болезнь не закрыта», «просрочено в циклах обслуживания» или «зависло
            в „{statusLabel('active')}“» — и сколько таких, у болезни ещё день начала. Без названий
            и симптомов.
          </p>
        </Fold>
      )}

      {/* Раздел общий на модули (Р-59): каждый отдаёт свою часть,
          экран только ставит их рядом. */}
      <Fold id="settings:names" title="Категории и названия" folded>
        <p className="muted">
          Каждое название ниже — поле. Тапни, поправь и убери палец или нажми Enter — сохранится.
          Впишешь название, которое уже есть, — приложение сначала спросит; согласишься — два сольются
          в одно, записи перейдут к оставшемуся.
        </p>
        {/* Подгруппа на модуль: так видно, что к чему относится,
            и лишнее сворачивается. */}
        <Fold id="settings:names:cycles" title="Циклы" sub>
          <CategorySettings />
        </Fold>
        <Fold id="settings:names:health" title="Здоровье" sub>
          <HealthNames />
        </Fold>
      </Fold>

      <QuickSettings />

      <CurrencySettings />

      <DataTransfer onChanged={load} />

      {/* Удалённое можно вернуть (Я-54 «FamilyCore»). Отметка живёт и у удалённой
          позиции (Р-74): следом за отметкой позиция не возвращается. */}
      <RecentlyDeleted rows={deletedRows} soft={['itemId']} />

      {/* Демо-данные (Я-44 «FamilyCore»): вход в любой момент, в демо — выход. */}
      <DemoSettings />

      <About state={state} />
    </>
  )
}

/**
 * Версия, сборка и что лежит в базе. Сюда смотрят, когда что-то не так,
 * а не каждый раз, — поэтому бывшее «Хранилище» живёт здесь же.
 */
function About({ state }: { state: State }) {
  const [persistent, setPersistent] = useState<boolean | null | undefined>(undefined)

  useEffect(() => {
    void db.persisted().then(setPersistent)
  }, [])

  // Дата сборки — в итоге у заголовка: по ней проверяют, доехало ли
  // обновление, и разворачивать ради этого раздел незачем.
  const built = new Date(__BUILD_TIME__)
  const short = built.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })

  return (
    <Fold id="settings:about" title="О приложении" summary={`сборка ${short}`} folded>
      <dl className="facts">
        <dt>Версия схемы</dt>
        <dd>{SCHEMA_VERSION}</dd>
        <dt>Сборка</dt>
        <dd>{built.toLocaleString('ru-RU')}</dd>
        {persistent !== undefined && (
          <>
            {/* Не копия: данные те же и там же. Вопрос один — вправе ли
                браузер стереть их сам, никого не спросив (Р-61). */}
            <dt>Очистка браузером</dt>
            <dd>
              {persistent === true
                ? 'не грозит — стереть данные можно только самому'
                : persistent === false
                  ? 'возможна при нехватке места'
                  : 'браузер не сообщает'}
            </dd>
          </>
        )}
      </dl>

      {/* Установка (Р-69): сюда за ней возвращаются, когда приветствие закрыто. */}
      <h3 className="unit__name">Установка</h3>
      <InstallNote
        empty={
          state.status !== 'ready' ||
          isEmptyBase(
            Object.fromEntries(state.rows.map((row) => [row.store, row.live])),
            OWN_STORES,
          )
        }
      />

      {/* Весь список изменений (Р-71): блок на «Сейчас» закрыли, а спросить
          «что тогда поменялось» можно и потом. */}
      <Fold id="settings:about:changes" title="Что нового" sub>
        <ChangeList changes={CHANGES} />
      </Fold>

      {/* Отзыв доходит до кода, а не теряется в переписке (Р-78). */}
      <Fold id="settings:about:report" title="Сообщить об ошибке" sub folded>
        <ReportBug />
      </Fold>

      {state.status === 'loading' && <p className="muted">Открываю базу…</p>}

      {state.status === 'failed' && <p className="error">База не открылась: {state.message}</p>}

      {state.status === 'ready' && (
        <>
          <table className="stats">
            <tbody>
              {state.rows.map((row) => (
                <tr key={row.store}>
                  <td>{LABELS[row.store]}</td>
                  <td className="num">{row.live}</td>
                  <td className="num muted">
                    {row.total > row.live ? `+${row.total - row.live} удал.` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Ждут отправки: {state.dirty}</p>
        </>
      )}
    </Fold>
  )
}

/**
 * Ручной перенос файлом. До Этапа 2 это единственный способ увезти данные
 * на второе устройство, а после него — запасной, на случай отвалившейся
 * синхронизации, и способ забрать всё с собой при отказе от приложения.
 */
function DataTransfer({ onChanged }: { onChanged: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null)
  const sync = useSyncStatus()
  const currency = useCurrency()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [lastSaved, setLastSaved] = useState<string | null | undefined>(undefined)
  /** Какие разделы идут в markdown (Р-61). По умолчанию все. */
  const [kinds, setKinds] = useState<EventKind[]>([...KIND_ORDER])
  const [sharable] = useState(canShareFiles)

  // Дата последней выгрузки лежит в настройках: они не синхронизируются,
  // и это правильно — «когда я забирал копию» у каждого устройства своё.
  useEffect(() => {
    void db.settings.get<string>(LAST_EXPORT).then((value) => setLastSaved(value ?? null))
  }, [])

  async function save(via: Via) {
    setBusy(true)
    setNote('')
    setError('')
    try {
      const snapshot = await db.exportAll()
      const sent = await deliver(via, `dnevniki-${today()}.json`, JSON.stringify(snapshot, null, 2), 'application/json')
      if (!sent) return
      // Браузер не сообщает, дошёл ли файл до диска: диалог мог быть отменён.
      // Отметка означает «выгрузку запускали», а не «копия точно есть».
      const at = new Date().toISOString()
      await db.settings.set(LAST_EXPORT, at)
      setLastSaved(at)
      setNote(via === 'share' ? 'Копия отправлена' : 'Файл сохранён')
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  /**
   * Markdown — для чтения глазами и на случай отказа от приложения:
   * дневники остаются текстом, открываемым где угодно. Отметку о выгрузке
   * не ставит — это не копия, из которой можно восстановиться.
   */
  async function saveMarkdown(via: Via) {
    setBusy(true)
    setNote('')
    setError('')
    try {
      const snapshot = await db.exportAll()
      const text = markdownExport(snapshot.data, today(), currency, kinds)
      if (!(await deliver(via, `dnevniki-${today()}.md`, text, 'text/markdown'))) return
      setNote(
        `Markdown ${via === 'share' ? 'отправлен' : 'сохранён'}. Он для чтения: обратно в приложение загружается только JSON.`,
      )
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  async function open(file: File) {
    setBusy(true)
    setNote('')
    setError('')
    try {
      const snapshot = db.parseSnapshot(await file.text())
      const applied = await db.importAll(snapshot)
      await onChanged()
      setNote(
        applied === 0
          ? 'Ничего не изменилось: в файле нет записей новее здешних'
          : `Загружено записей: ${applied}`,
      )
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
      // Одинаковый файл должен открываться повторно — без сброса
      // второй выбор того же файла не даёт события.
      if (input.current) input.current.value = ''
    }
  }

  const summary = lastSaved === undefined ? undefined : backupSummary(lastSaved, sync, today())

  return (
    <Fold
      id="settings:transfer"
      title="Экспорт и импорт"
      summary={
        summary && (summary.tone === 'error' ? <span className="error">{summary.text}</span> : summary.text)
      }
      folded
    >
      {/* Подгруппы (Р-61): копия, markdown и импорт — разные вопросы,
          и раздел открывают ради одного из них. */}
      <Fold id="settings:transfer:copy" title="Копия всех данных" sub>
        <div className="row row--wrap">
          <button type="button" className="btn" onClick={() => void save('file')} disabled={busy}>
            Сохранить в файл
          </button>
          {/* На телефоне файл уходит сразу в мессенджер или на диск, а не
              ищется потом в «Загрузках» (Р-61). Не умеет браузер — кнопки нет. */}
          {sharable && (
            <button type="button" className="btn" onClick={() => void save('share')} disabled={busy}>
              Поделиться
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => input.current?.click()}
            disabled={busy}
          >
            Восстановить из копии
          </button>
        </div>

        <LastExport at={lastSaved} />

        <p className="muted">
          Восстановление не стирает то, что уже есть: записи сливаются по времени правки,
          побеждает более поздняя.
        </p>
      </Fold>

      <Fold id="settings:transfer:markdown" title="Markdown — для чтения" sub>
        <div className="chips">
          {KIND_ORDER.map((kind) => (
            <button
              key={kind}
              type="button"
              className={kinds.includes(kind) ? 'chip chip--on' : 'chip'}
              aria-pressed={kinds.includes(kind)}
              onClick={() =>
                setKinds(kinds.includes(kind) ? kinds.filter((each) => each !== kind) : [...kinds, kind])
              }
            >
              {KINDS[kind].label}
            </button>
          ))}
        </div>
        <div className="row row--wrap">
          <button
            type="button"
            className="btn"
            onClick={() => void saveMarkdown('file')}
            disabled={busy || kinds.length === 0}
          >
            Сохранить в markdown
          </button>
          {sharable && (
            <button
              type="button"
              className="btn"
              onClick={() => void saveMarkdown('share')}
              disabled={busy || kinds.length === 0}
            >
              Поделиться markdown
            </button>
          )}
        </div>
      </Fold>

      {/* .txt — копия, отправленная через «Поделиться» (см. deliver). */}
      <input
        ref={input}
        type="file"
        accept="application/json,.json,text/plain,.txt"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void open(file)
        }}
      />

      {note && <p className="muted">{note}</p>}
      {error && <p className="error">{error}</p>}

      {/* Два входа, а не один (Р-60): копия — свой файл, полный, ей верим;
          импорт — чужие записи, их проверяем по полю и показываем до записи. */}
      <Fold id="settings:transfer:import" title="Импорт записей" sub>
        <ImportRecords
          planImport={planImport}
          importPrompt={(day: DateStr) => importPrompt(day, currency)}
          intro={<p className="muted">Записи из других дневников и сервисов.</p>}
          onChanged={onChanged}
        />
      </Fold>
    </Fold>
  )
}

const LAST_EXPORT = 'lastExportAt'

/**
 * Раздел «Напоминания» — ядра (`ReminderSettings`, Я-51 «FamilyCore»); своё
 * включение снимает ещё и прежнюю проверку (Р-85).
 */
const REMINDERS = { ...reminders, enableReminders }

/** О чём и когда напоминаем — видно всегда, поэтому о звонке и о браузере сразу. */
const REMINDER_ABOUT =
  'Закрытое приложение напомнит о сроках в циклах и о болезни, которую не закрыли. В выбранный час — ' +
  'в день срока, а потом всё реже; без него — о просроченном и болезни примерно раз в сутки. ' +
  `О том, что висит в «смотрю» без новостей (${STALE_RULE_TEXT}), спросит ` +
  `не чаще раза в ${days(CONTENT_EVERY_DAYS)} — тогда же и о новом просмотренном без оценки. ` +
  'Пока впереди есть серия, не спрашивает.'

/**
 * Где лежит копия данных и стоит ли об этом беспокоиться.
 *
 * Само правило — в `shared/ui/backup.ts`: оно неочевидное и зависит от того,
 * проходила ли синхронизация хоть раз, а такое должно проверяться
 * тестами, а не глазами.
 */
function LastExport({ at }: { at: string | null | undefined }) {
  const sync = useSyncStatus()

  // undefined — настройки ещё читаются. Мигать тревогой на полсекунды
  // при каждом открытии экрана незачем.
  if (at === undefined) return null

  const note = backupNote(at, sync, today())
  return <p className={note.tone}>{note.text}</p>
}
