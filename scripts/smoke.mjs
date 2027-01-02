/**
 * Прогон собранного приложения в настоящем браузере.
 *
 * Зачем он есть. Тестов React-экранов в проекте нет и не будет (Р-41):
 * приложение однопользовательское, сломанный экран виден в тот же день,
 * а тесты экранов — самый хрупкий их вид. Но «виден в тот же день» —
 * это день, потраченный на выяснение, вместо минуты до пуша. Этот скрипт
 * закрывает разрыв: он не проверяет вёрстку и не заменяет тесты расчёта,
 * он отвечает на один вопрос — открывается ли приложение и не падает ли
 * оно на обычном пути.
 *
 * За две сессии поймал три ошибки, которых тесты поймать не могли:
 * исключение на нечитаемой дате в списке, лишнее поле у своей метрики
 * и строку «не болел столько-то», спрятанную фильтром по году.
 *
 * Почему не Playwright. Ради одного сценария он тянет свой Chromium
 * и сотню мегабайт в devDependencies. Здесь — уже установленный браузер
 * и протокол отладки поверх WebSocket, встроенного в Node 22+.
 * Ни одной зависимости.
 *
 * Данные не трогает: браузер запускается с пустым временным профилем,
 * и IndexedDB у него свой. На базу в твоём обычном браузере он повлиять
 * не может.
 *
 * Запуск: `npm run smoke`. Собирает сам, поэтому проверяет ровно тот код,
 * который лежит в `src/` сейчас. Падает с ненулевым кодом, если браузер
 * сообщил об ошибке или проверка не сошлась.
 *
 * Сценарии идут частями — несколько браузеров разом (`smoke-parts.mjs`), у
 * каждой части своя пустая база. Состав частей — `PARTS` внизу файла; новый
 * сценарий вписать туда, иначе прогон упадёт. Одна часть: `npm run smoke -- tap`.
 */

import { spawn } from 'node:child_process'
import { build, preview } from 'vite'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
// Из TypeScript здесь только этот файл: кроме типов, он ничего не импортирует,
// и Node (22.18+) читает его сам.
import { CHANGES } from '../src/changes.ts'
import { reportPart, runSteps, splitRun } from './smoke-parts.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Копия настоящих данных для прогона экранов (Р-72):
 * `npm run smoke -- --data <файл>`. Путь — от того места, где набрали
 * команду. Нет ключа — обычный сценарий.
 */
const DATA_AT = process.argv.indexOf('--data')
const DATA =
  DATA_AT === -1 ? null : resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[DATA_AT + 1] ?? '')

/** Адрес собранного приложения. Заполняется, когда поднимется сервер. */
let APP = ''

/**
 * Где искать браузер. Годится любой на Chromium: Chrome, Edge, Chromium.
 * Свой путь задаётся переменной CHROME_PATH.
 */
const BROWSERS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * Месяцы для проверок контента. Скрипт — обычный Node и TypeScript ядра
 * (`src/shared/core/dates.ts`) не читает, поэтому названия здесь свои:
 * нужны именно те, что рисует приложение — заголовок группы («Сентябрь 2026»)
 * и чип выбора месяца («сен»).
 */
const MONTH_HEADINGS = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
]
const MONTH_CHIPS = [
  'янв', 'фев', 'мар', 'апр', 'май', 'июн',
  'июл', 'авг', 'сен', 'окт', 'ноя', 'дек',
]

// ─── Запуск ────────────────────────────────────────────────────────────────

function findBrowser() {
  const found = BROWSERS.find((path) => path && existsSync(path))
  if (!found) {
    throw new Error(
      'Браузер на Chromium не найден. Укажите путь в переменной CHROME_PATH.',
    )
  }
  return found
}

/**
 * Поднимает просмотр собранного приложения.
 *
 * Через API Vite, а не отдельным процессом `npm run preview`: на Windows
 * Node не запускает `.cmd` без оболочки, а с оболочкой ругается на
 * аргументы. Заодно адрес берётся у самого сервера — вместе с `base`
 * из vite.config.ts, и держать его копию здесь не нужно.
 */
async function startServer() {
  // Порт — любой свободный: части идут разом, и рядом может идти другой прогон.
  const server = await preview({ root: ROOT, preview: { port: 0 } })
  const url = server.resolvedUrls?.local?.[0]
  if (!url) {
    await server.close()
    throw new Error('Сервер просмотра не назвал адрес')
  }

  APP = url
  return server
}

/** Адрес вкладки в протоколе отладки. Порт браузер выбирает сам и пишет в профиль. */
async function pageSocket() {
  for (let i = 0; i < 120; i++) {
    try {
      const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
      const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
      const page = tabs.find((tab) => tab.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {
      // Браузер ещё не открыл порт.
    }
    await sleep(250)
  }
  throw new Error('Браузер не отдал порт отладки')
}

// ─── Разговор с браузером ──────────────────────────────────────────────────

/** Ошибки, о которых сообщил сам браузер. Любая из них валит прогон. */
const problems = []

/** Проверки сценария: что должно было оказаться на экране. */
const checks = []

function check(what, passed, seen = '') {
  checks.push({ what, passed, seen })
}

/** Сколько запросов к api.github.com увидела вкладка. */
let githubHits = 0

/** Запросы страницы к TVmaze (Р-111). Наружу они не уходят: отвечает прогон. */
const datesAsked = []

/** Что ответить на запрос к TVmaze: код и тело. Меняет сценарий поиска. */
let datesReply = () => ({ status: 200, body: [] })

/** Выдано ли разрешение на уведомления: просит его `listen`, до первой загрузки. */
let granted = false

/** Сколько раз страница загрузилась: `send` ждёт по нему перезагрузку. */
let loads = 0

let socket
let seq = 0
const waiting = new Map()

function connect(url) {
  socket = new WebSocket(url)

  socket.onmessage = (event) => {
    const message = JSON.parse(event.data)

    if (message.id !== undefined) {
      waiting.get(message.id)?.(message)
      waiting.delete(message.id)
      return
    }

    if (message.method === 'Page.loadEventFired') loads++

    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails
      problems.push(details.exception?.description ?? details.text)
    }

    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      problems.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '))
    }

    // События сети приходят после `Network.enable`; демо считает по ним
    // запросы к GitHub — их не должно быть ни одного (Я-44 «FamilyCore»).
    if (message.method === 'Network.requestWillBeSent' && message.params.request.url.includes('api.github.com')) {
      githubHits++
    }

    // Перехвачены только адреса базы дат — `Fetch.enable` в начале сценария.
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params
      datesAsked.push(request)
      const { status, body } = datesReply(request.url)
      void send('Fetch.fulfillRequest', {
        requestId,
        responseCode: status,
        responseHeaders: [
          { name: 'Access-Control-Allow-Origin', value: '*' },
          { name: 'Content-Type', value: 'application/json' },
        ],
        body: Buffer.from(JSON.stringify(body)).toString('base64'),
      })
    }
  }

  return new Promise((done, fail) => {
    socket.onopen = done
    socket.onerror = fail
  })
}

function send(method, params = {}) {
  const id = ++seq
  const loadsBefore = loads
  const reply = new Promise((done) => {
    waiting.set(id, (message) => done(message.result))
    socket.send(JSON.stringify({ id, method, params }))
  })
  // Переход внутри страницы (сменился только `#…`) загрузки не даёт: у него нет `loaderId`.
  if (method === 'Page.reload') return reply.then((result) => shown(loadsBefore).then(() => result))
  if (method === 'Page.navigate') {
    const blank = params.url === 'about:blank'
    return reply.then((result) => (result?.loaderId ? shown(loadsBefore, blank) : Promise.resolve()).then(() => result))
  }
  return reply
}

/**
 * Ждёт, пока страница загрузится и что-то нарисует, — не дольше 20 с. Паузы
 * после перезагрузки в сценариях остаются: когда части стартуют разом на
 * слабой машине, одной паузы в две секунды может не хватить. Пустая страница
 * (`blank`) ничего не рисует: ей довольно загрузиться.
 */
async function shown(loadsBefore, blank = false) {
  for (let waited = 0; waited < 20_000; waited += 100) {
    if (loads > loadsBefore && blank) return
    if (loads > loadsBefore && (await run(`(document.querySelector('#root')?.innerText ?? '').trim() !== ''`))) return
    await sleep(100)
  }
}

/**
 * Выполняет выражение на странице.
 *
 * Исключение здесь — тоже ошибка прогона: если сценарий не нашёл кнопку,
 * значит экран не тот, каким его считали.
 */
async function run(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (result.exceptionDetails) {
    problems.push(result.exceptionDetails.exception?.description ?? 'ошибка в сценарии')
    return null
  }
  return result.result.value
}

/**
 * Помощники, доступные внутри каждого шага сценария.
 *
 * `set` пишет в поле так, как это делает человек: React слушает не
 * присваивание `value`, а событие с нативного сеттера. `blur` через
 * focusout по той же причине — обычный blur не всплывает, и onBlur
 * его не увидит.
 */
const HELPERS = `
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const blur = (el) => {
    el.blur()
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  }
  const byText = (tag, label) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim() === label)
  const startsWith = (tag, prefix) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim().startsWith(prefix))
`

const act = (body) => run(`(() => {${HELPERS}\n${body}\n})()`)

/** Текст всего экрана. По нему и делаются проверки. */
const screen = () => run('document.querySelector("#root")?.innerText ?? ""')

/**
 * Есть ли на экране такой текст.
 *
 * Сравнение без учёта регистра и неразрывных пробелов. Заголовки блоков
 * рисуются капителью средствами CSS, и `innerText` отдаёт их прописными;
 * суммы пишутся с неразрывным пробелом между разрядами. Ни то ни другое
 * к смыслу проверки отношения не имеет, а ловушка тут злая: проверка вида
 * «этого текста больше нет» проходит ложно просто потому, что регистр
 * оказался другим.
 */
function has(text, needle) {
  const flat = (value) => value.replace(/\u00A0/g, ' ').toLowerCase()
  return flat(text).includes(flat(needle))
}

/** Переход по хеш-роутингу с ожиданием перерисовки. */
async function go(hash) {
  await run(`location.hash = ${JSON.stringify(hash)}`)
  await sleep(700)
  if (hash === '/') await openToday()
}

/** Блоки «Сейчас», свёрнутые, пока их не трогали (Р-122): их содержимое уже сказано в «Заголовке». */
const TODAY_FOLDED = ['Болею сейчас', 'Смотрю сейчас', 'Что посмотреть', 'Выходит', 'Требует внимания']

/** Раскрывает их: сценарии проверяют то, что внутри. Раскрытое устройство помнит. */
async function openToday() {
  const opened = await act(`const names = ${JSON.stringify(TODAY_FOLDED)}
    const closed = [...document.querySelectorAll('.fold__btn[aria-expanded="false"]')]
      .filter((el) => names.includes(el.textContent.trim()))
    closed.forEach((el) => el.click())
    return closed.length`)
  if (opened > 0) await sleep(400)
}

/** Меню «⋯» в шапке «Сейчас» (Р-122): открыть и выбрать строку. */
async function menu(name) {
  await act(`document.querySelector('.topbar__more')?.click()`)
  await sleep(300)
  await act(`startsWith('.topbar__item', ${JSON.stringify(name)})?.click()`)
  await sleep(700)
}

/** Разворачивает блок по заголовку, если он свёрнут (Р-55, Р-61). */
async function unfold(title) {
  await act(`
    const button = [...document.querySelectorAll('.fold__btn')]
      .find((el) => el.textContent.trim() === ${JSON.stringify(title)})
    if (button?.getAttribute('aria-expanded') === 'false') button.click()
  `)
  await sleep(400)
}

/**
 * Удаление с вопросом (`window.confirm`): «Отмена» оставляет запись,
 * «ОК» убирает. В безголовом браузере отвечать некому, поэтому вопрос
 * подменяется ответом прогона, а его текст запоминается: не спросили —
 * значит, удаляют без спроса, и проверка падает. После каждого ответа
 * родной `confirm` возвращается на место. Точка с запятой перед шагом —
 * не лишняя: шаг может начинаться с «[» и склеился бы с подменой.
 *
 * `press` — шаг, нажимающий «удалить»; `count` — выражение: сколько таких
 * записей на экране. До удаления их ровно одна — заведённая ради проверки,
 * чтобы проверки дальше по прогону не лишились своих записей.
 */
async function askedRemoval(what, press, count) {
  const answer = async (ok) => {
    await act(`window.smokeConfirm ??= window.confirm
      window.smokeAsked = null
      window.confirm = (text) => { window.smokeAsked = text; return ${ok} };
      ${press}`)
    await sleep(700)
    const asked = await run('window.smokeAsked')
    const left = await run(count)
    await run('window.confirm = window.smokeConfirm')
    return { asked, left }
  }
  const said = (asked) => (typeof asked === 'string' ? `спросил «${asked}»` : 'вопроса не было')

  const before = await run(count)
  const kept = await answer(false)
  check(
    `${what}: перед удалением вопрос, «Отмена» оставляет запись`,
    before === 1 && typeof kept.asked === 'string' && kept.left === 1,
    `записей до ${before}; ${said(kept.asked)}; после «Отмены» ${kept.left}`,
  )
  const gone = await answer(true)
  check(
    `${what}: «ОК» удаляет запись`,
    typeof gone.asked === 'string' && gone.left === 0,
    `${said(gone.asked)}; после «ОК» ${gone.left}`,
  )
}

/** Все записи хранилища, какими они лежат в базе, без надгробий. У демо база своя. */
function storedAll(store, base = 'dnevniki') {
  return run(`new Promise((resolve, reject) => {
    const request = indexedDB.open(${JSON.stringify(base)})
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const all = request.result.transaction(${JSON.stringify(store)}).objectStore(${JSON.stringify(store)}).getAll()
      all.onerror = () => reject(all.error)
      all.onsuccess = () => {
        request.result.close()
        resolve(all.result.filter((each) => !each.deleted))
      }
    }
  })`)
}

/**
 * Запись, какой она лежит в базе, — по полю и значению, без надгробий.
 * На экране «поля нет» и «поле пустое» выглядят одинаково.
 */
async function stored(store, field, value) {
  return (await storedAll(store))?.find((each) => each[field] === value) ?? null
}

/** Записи прогона слепком — через «Восстановить из копии», как у человека. */
async function restore(name, data) {
  const file = join(profile, name)
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), data }))
  await go('/settings')
  await unfold('Экспорт и импорт')
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  await send('DOM.setFileInputFiles', { nodeId, files: [file] })
  await sleep(1000)
}

/** Удаляет заведённое ради проверки: вопрос подтверждается сам. */
async function confirmed(press) {
  await act(`window.smokeConfirm ??= window.confirm
    window.confirm = () => true;
    ${press}`)
  await sleep(800)
  await run('window.confirm = window.smokeConfirm')
}

/** Поле формы по подписи: `name` — начало подписи. */
const fieldOf = (name) => `[...document.querySelectorAll('form .field')]
  .find((el) => el.querySelector('span')?.textContent.startsWith(${JSON.stringify(name)}))
  ?.querySelector('input, textarea')`

// ─── Сценарий ──────────────────────────────────────────────────────────────

/** Начало любой части: страница сообщает об ошибках, база дат подставная, скачанное — в профиль. */
async function listen() {
  await send('Runtime.enable')
  await send('Page.enable')
  // База дат — подставная с первой загрузки: настоящую прогон не зовёт (Р-111).
  await send('Fetch.enable', { patterns: [{ urlPattern: '*api.tvmaze.com*' }] })
  // Скачанное — во временный профиль, который удаляется после прогона.
  // Без этого безголовый Chrome клал выгрузку markdown в «Загрузки» человека.
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: profile })

  // Разрешение на уведомления — до первой загрузки: уже открытая страница
  // выданное позже не видит. Проверяется в конце, у напоминаний (Р-50).
  granted = await grantNotifications()
}

/**
 * Обычный путь человека через все три модуля: здесь — пустая база, циклы
 * и здоровье, дальше `contentScenario`, `inputScenario` и `settingsScenario`.
 *
 * Ровно то, что делают каждый день: отметить, вписать цену, завести
 * эпизод, закрыть его, завести запись контента и досмотреть её. Экраны,
 * на которые никто не заходит, сюда добавлять незачем — они и сломаются
 * незаметно.
 */
async function scenario() {
  await send('Page.navigate', { url: APP })
  await sleep(2000)

  const start = await screen()
  check('главный экран открылся', has(start, 'Сейчас'), start.slice(0, 60))

  // Первый запуск (Р-70): на пустой базе — приветствие с установкой;
  // «Понятно» убирает его насовсем, и после перезапуска оно не возвращается.
  check(
    'на пустой базе — приветствие — Р-70',
    has(start, 'С чего начать') && has(start, 'Установка'),
    start.replace(/\s+/g, ' ').slice(0, 160),
  )
  check(
    'приветствие говорит, что уходит наружу: название по «Найти дату выхода» — Р-113',
    has(start, 'наружу уходит только название') && has(start, 'Найти дату выхода') && !has(start, 'ничего не уходит'),
    line(start, 'наружу'),
  )
  check(
    'на пустой базе без токена — предложение демо — Я-45 «FamilyCore»',
    has(start, 'Посмотреть на демо-данных?') && has(start, 'Открыть демо') && has(start, 'Нет, начну своё'),
    line(start, 'демо'),
  )
  await act(`byText('button', 'Понятно')?.click()`)
  await sleep(400)
  await send('Page.reload')
  await sleep(2000)
  check('«Понятно» убирает приветствие и после перезапуска — Р-70', !has(await screen(), 'С чего начать'))
  await act(`byText('button', 'Нет, начну своё')?.click()`)
  await sleep(400)
  await send('Page.reload')
  await sleep(2000)
  check(
    '«Нет, начну своё» — предложение демо больше не показывается — Я-45 «FamilyCore»',
    !has(await screen(), 'Посмотреть на демо-данных?'),
  )

  // ─ Циклы
  check('позиций нет — лупы на «Сейчас» нет — Р-134', (await run(`document.querySelector('.search-open')`)) === null)
  await act(`byText('button', 'Добавить позицию')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Стрижка')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(600)
  check('позиция завелась', has(await screen(), 'Стрижка'))

  await act(`byText('button', 'Отметить')?.click()`)
  await sleep(600)
  check('отметка встала', has(await screen(), 'Отмечено'))

  await act(`document.querySelector('.cycle__name')?.click()`)
  await sleep(800)
  check('экран позиции открылся', has(await screen(), 'История'))

  await act(`byText('button', 'цена')?.click()`)
  await sleep(300)
  await act(`
    const field = document.querySelector('.price-input')
    field.focus()
    set(field, '700')
    blur(field)
  `)
  await sleep(700)
  const priced = await screen()
  check(
    'цена сохранилась и сложилась в сумму',
    has(priced, 'за 1 отметку'),
    line(priced, 'Потрачено'),
  )

  await act(`
    const dates = [...document.querySelectorAll('input[type=date]')]
    set(dates.at(-1), '2026-07-01')
    const prices = [...document.querySelectorAll('.price-input')]
    set(prices.at(-1), '1 200,50')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(700)
  const backdated = await screen()
  check(
    'отметка задним числом с ценой',
    has(backdated, '1 200,50'),
    line(backdated, 'Потрачено'),
  )

  // Дата отметки правится на месте, цена при этом остаётся. На день,
  // где у позиции уже есть отметка (сегодня), — нет, и сказано почему.
  const dateForm = `document.querySelector('input[aria-label^="Новая дата отметки"]')?.form`
  await act(`document.querySelector('[aria-label="Дата отметки 01.07.2026"]')?.click()`)
  await sleep(300)
  await act(`
    const form = ${dateForm}
    set(form.querySelector('input[type=date]'), '2026-07-02')
    form.querySelector('[type=submit]').click()
  `)
  await sleep(700)
  const redated = await screen()
  check(
    'дата отметки поправилась, цена осталась',
    has(redated, '02.07.2026') && !has(redated, '01.07.2026') && has(redated, '1 200,50'),
    line(redated, '02.07.2026'),
  )
  await act(`document.querySelector('[aria-label="Дата отметки 02.07.2026"]')?.click()`)
  await sleep(300)
  await act(`
    const form = ${dateForm}
    form.querySelector('.chip--today').click()
  `)
  await sleep(200)
  await act(`${dateForm}.querySelector('[type=submit]').click()`)
  await sleep(700)
  const clash = await screen()
  check(
    'на занятый день дата не переносится, сказано почему',
    has(clash, 'уже есть отметка') && (await run(`Boolean(${dateForm})`)),
    line(clash, 'уже есть отметка'),
  )
  await act(`byText('button', 'Отмена')?.click()`)
  await sleep(300)
  const kept = await screen()
  check(
    'после «Отмены» отметка на прежней дате, с ценой',
    has(kept, '02.07.2026') && has(kept, '1 200,50'),
    line(kept, '02.07.2026'),
  )

  // Траты — отдельный блок, свёрнутый по умолчанию; раскрывается заголовком (Р-55).
  await go('/')
  await act(`byText('button', 'Траты')?.click()`)
  await sleep(400)
  const spending = await screen()
  const table = await run(`document.querySelector('.panel .spending')?.innerText ?? ''`)
  check(
    'траты раскрываются заголовком и считаются по категориям',
    has(table, 'Гигиена') && has(table, '₽ за'),
    line(spending, 'Траты'),
  )

  // ─ Быстрые кнопки (Р-49): заводится с позиции, цену берёт из последней
  // отметки, повторный тап снимает, следующий ставит заново с ценой.
  await act(`document.querySelector('.cycle__name')?.click()`)
  await sleep(800)
  await act(`byText('button', 'Сделать быстрой кнопкой')?.click()`)
  await sleep(600)
  await go('/')
  const quickText = await run(`document.querySelector('.quick .mark')?.textContent ?? ''`)
  check(
    'быстрая кнопка завелась с позиции и взяла цену',
    has(quickText, 'Стрижка') && has(quickText, '700 ₽'),
    quickText,
  )
  const pressed = () => run(`document.querySelector('.quick .mark')?.getAttribute('aria-pressed')`)
  check('позиция отмечена сегодня — кнопка нажата', (await pressed()) === 'true')

  await act(`document.querySelector('.quick .mark')?.click()`)
  await sleep(600)
  check(
    'повторный тап по кнопке снимает отметку',
    (await pressed()) === 'false' && has(await screen(), 'Отметить'),
  )

  await act(`document.querySelector('.quick .mark')?.click()`)
  await sleep(600)
  const remarked = await screen()
  check(
    'тап по кнопке ставит отметку вместе с ценой',
    has(remarked, 'Отмечено') && has(remarked, '1 900,50 ₽ за 2 отметки'),
    line(remarked, 'Траты'),
  )

  // Вторая позиция, заведомо просроченная: интервал 10 дней, отметка
  // в июле. Нужна напоминанию (о чём-то же надо напомнить) и кнопке
  // на две позиции в конце сценария.
  await act(`byText('button', 'Добавить позицию')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Фильтр')
    const interval = [...document.querySelectorAll('form input')].find((el) => el.placeholder === 'по истории')
    set(interval, '10')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(600)
  await act(`byText('a', 'Фильтр')?.click()`)
  await sleep(800)
  await act(`
    set([...document.querySelectorAll('input[type=date]')].at(-1), '2026-07-01')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(600)
  await go('/')
  const attention = await screen()
  check('просроченная позиция в «требует внимания»', has(attention, 'Требует внимания') && has(attention, 'перебор'), line(attention, 'перебор'))

  // ─ Отмеченная карточка стоит на месте, пока не ушли (Р-114).
  /** Карточка «Фильтра»: в каком блоке стоит, что на кнопке, какое число у блока. */
  const filterCard = () =>
    act(`const card = [...document.querySelectorAll('li.cycle')]
        .find((el) => el.querySelector('.cycle__name')?.textContent.trim() === 'Фильтр')
      let block = card?.closest('section')
      while (block?.classList.contains('fold--sub')) block = block.parentElement.closest('section')
      return card
        ? block.querySelector('.fold__head').textContent + ' | ' + card.querySelector('.mark').textContent.trim() + ' | ' + card.querySelector('.cycle__status').textContent
        : 'карточки нет'`)
  const tapFilter = async () => {
    await act(`const card = [...document.querySelectorAll('li.cycle')]
        .find((el) => el.querySelector('.cycle__name')?.textContent.trim() === 'Фильтр')
      card.querySelector('.mark').click()`)
    await sleep(700)
  }
  await tapFilter()
  const stands = await filterCard()
  const soonWhile = await run(`document.querySelector('.soon')?.textContent ?? ''`)
  await tapFilter()
  const takenBack = await filterCard()
  check(
    '«Отметить» — карточка на месте с «Отмечено», в числе её нет; ещё тап — снова просрочена — Р-114',
    stands === 'Требует внимания· 0 | Отмечено | в норме' &&
      soonWhile === '' &&
      /^Требует внимания· 1 \| Отметить \| перебор/.test(takenBack),
    `${stands}; «Скоро»: «${soonWhile}»; ${takenBack}`,
  )
  await tapFilter()
  await go('/feed')
  await go('/')
  const moved = await filterCard()
  const soonText = await run(`document.querySelector('.soon')?.textContent ?? ''`)
  check(
    '«Отметить», уход и возврат — карточка в «В норме», а в «Требует внимания» её нет — Р-114',
    moved === 'В норме· 1 | Отмечено | в норме' && !has(await screen(), 'Требует внимания') && /^Скоро: Фильтр — \d\d\.\d\d$/.test(soonText),
    `${moved}; ${soonText}`,
  )

  // Позиций мало — блок раскрыт сам; свернул — помнит и после перезапуска.
  await act(`byText('button', 'В норме')?.click()`)
  await sleep(400)
  await send('Page.reload')
  await sleep(2000)
  const okFolded = await filterCard()
  await unfold('В норме')
  const okOpen = await filterCard()
  check(
    '«В норме» свёрнут и после перезапуска, раскрывается заголовком — Р-114',
    okFolded === 'карточки нет' && okOpen.startsWith('В норме'),
    `свёрнут: ${okFolded}; раскрыт: ${okOpen}`,
  )
  // Дальше по прогону «Фильтр» нужен просроченным.
  await tapFilter()

  // ─ Здоровье
  await go('/health')
  check('экран здоровья открылся', has(await screen(), 'Здоровье'))

  await act(`byText('button', 'Завести эпизод')?.click()`)
  await sleep(300)
  await act(`
    const fields = [...document.querySelectorAll('form input')]
    set(fields[0], 'Пробный эпизод')
    const symptom = fields.find((el) => el.placeholder === 'новый симптом')
    set(symptom, 'горло')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(500)

  // Р-51: у даты есть «сегодня». Сначала уводим дату в сторону, потом
  // возвращаем чипом — иначе проверять нечего, поле и так сегодняшнее.
  await act(`set(document.querySelector('form input[type=date]'), '2026-01-15')`)
  await sleep(200)
  await act(`byText('button', 'сегодня')?.click()`)
  await sleep(300)
  const startValue = await run(`document.querySelector('form input[type=date]')?.value`)
  const todayValue = await run(`(() => {
    const d = new Date()
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  })()`)
  check('«сегодня» у даты возвращает сегодняшний день — Р-51', startValue === todayValue, `в поле ${startValue}`)

  await act(`byText('button', 'Завести')?.click()`)
  await sleep(800)
  const sick = await screen()
  check('эпизод завёлся и попал в «болею сейчас»', has(sick, 'Болею сейчас'))
  check('симптом привязался', has(sick, 'горло'))

  await go('/')
  check('открытый эпизод виден на главной', has(await screen(), 'Болею сейчас'))

  await go('/health')
  await act(`byText('button', 'Выздоровел')?.click()`)
  await sleep(800)
  const healthy = await screen()
  check('эпизод закрылся', !has(healthy, 'Болею сейчас'))
  check(
    'полоса здоровья считается',
    has(healthy, 'Выздоровел сегодня') || has(healthy, 'Не болел'),
    line(healthy, 'Выздоровел'),
  )

  await go('/health/summary')
  const summary = await screen()
  check('сводка для врача собирается', has(summary, 'Хронология'))

  // Правка болезни: кнопка рядом с формой меняет запись, «Сохранить» её
  // не возвращает, набранное держится, стёртая заметка пропадает.
  await go('/health')
  await act(`byText('button', 'Завести эпизод')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Проба правки')
    set(${fieldOf('Заметка')}, 'заметка на стирание')
    byText('button', 'Завести')?.click()
  `)
  await sleep(800)
  await act(`byText('a', 'Проба правки')?.click()`)
  await sleep(800)
  await act(`set(${fieldOf('Что за эпизод')}, 'Проба правки, новая')`)
  await sleep(200)
  await act(`byText('button', 'Выздоровел сегодня')?.click()`)
  await sleep(800)
  const closedForm = await run(`JSON.stringify({
    title: ${fieldOf('Что за эпизод')}?.value,
    end: ${fieldOf('Окончание')}?.value,
  })`)
  check(
    'после «Выздоровел сегодня» в «Правке» сегодня, набранное название цело',
    closedForm === JSON.stringify({ title: 'Проба правки, новая', end: todayValue }),
    closedForm,
  )
  const closedEpisode = await stored('episodes', 'title', 'Проба правки')
  check(
    '«Выздоровел сегодня» заметку не трогает',
    closedEpisode?.note === 'заметка на стирание' && closedEpisode?.end === todayValue,
    JSON.stringify(closedEpisode),
  )
  await act(`set(${fieldOf('Заметка')}, '')`)
  await sleep(200)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(800)
  const savedEpisode = await stored('episodes', 'title', 'Проба правки, новая')
  check(
    'после «Сохранить» болезнь закрыта, стёртой заметки нет',
    savedEpisode?.end === todayValue &&
      !('note' in savedEpisode) &&
      has(await screen(), 'Снова открыть') &&
      !has(await screen(), 'заметка на стирание'),
    JSON.stringify(savedEpisode),
  )
  await confirmed(`byText('button', 'Удалить')?.click()`)

  // Правка тренировки и измерения: тап по записи — та же форма, запись та же.
  await go('/health')
  await unfold('Тренировки')
  await act(`byText('button', 'Записать тренировку')?.click()`)
  await sleep(300)
  await act(`
    const form = document.querySelector('input[placeholder="бег, зал, растяжка"]').closest('form')
    set(form.querySelector('input[placeholder="бег, зал, растяжка"]'), 'бег')
    set(form.querySelector('input[placeholder="мин"]'), '30')
    set(form.querySelector('textarea'), 'тяжело')
    form.querySelector('button[type=submit]').click()
  `)
  await sleep(800)
  await unfold('Последние записи')
  await act(`const row = [...document.querySelectorAll('tr.tap')].find((el) => el.textContent.includes('30 мин'))
    row?.click()`)
  await sleep(400)
  const filled = await run(`JSON.stringify((() => {
    const form = document.querySelector('td form')
    return {
      kind: form?.querySelector('input[placeholder="бег, зал, растяжка"]')?.value,
      minutes: form?.querySelector('input[placeholder="мин"]')?.value,
      note: form?.querySelector('textarea')?.value,
    }
  })())`)
  check(
    'тап по тренировке открывает форму с её значениями',
    filled === JSON.stringify({ kind: 'бег', minutes: '30', note: 'тяжело' }),
    filled,
  )
  await act(`
    const form = document.querySelector('td form')
    set(form.querySelector('input[placeholder="мин"]'), '45')
    set(form.querySelector('textarea'), 'полегче')
    byText('button', 'Сохранить')?.click()
  `)
  await sleep(800)
  const trained = await screen()
  check(
    'поправленная тренировка — новые значения, свод пересчитан',
    has(trained, 'полегче') && !has(trained, 'тяжело') && has(trained, '1 раз') && has(trained, '45 мин') && !has(trained, '30 мин'),
    line(trained, 'раз'),
  )

  await unfold('Измерения')
  await act(`
    const input = document.querySelector('input[placeholder="кг"]')
    set(input, '80')
    input.closest('form').querySelector('button[type=submit]').click()
  `)
  await sleep(800)
  await act(`const row = [...document.querySelectorAll('tr.tap')].find((el) => el.textContent.includes('80 кг'))
    row?.click()`)
  await sleep(400)
  const weighed = await run(`document.querySelector('td form input[placeholder="кг"]')?.value ?? ''`)
  await act(`
    const form = document.querySelector('td form')
    set(form.querySelector('input[placeholder="кг"]'), '78,5')
    byText('button', 'Сохранить')?.click()
  `)
  await sleep(800)
  const measured = await screen()
  check(
    'поправленное измерение — «Сейчас» с новым значением',
    weighed === '80' && has(measured, 'Сейчас 78,5 кг') && !has(measured, '80 кг'),
    `в форме было ${weighed}; ${line(measured, 'Сейчас')}`,
  )

  // Удаление измерения и тренировки спрашивает. Удаляются заведённые
  // здесь же: поправленные выше нужны ленте ниже.
  await act(`
    const input = document.querySelector('input[placeholder="кг"]')
    set(input, '91')
    input.closest('form').querySelector('button[type=submit]').click()
  `)
  await sleep(800)
  const measureRows = `[...document.querySelectorAll('tr.tap')].filter((el) => el.textContent.includes('91 кг'))`
  await askedRemoval(
    'измерение',
    `${measureRows}[0]?.querySelector('button[aria-label^="Удалить измерение"]')?.click()`,
    `${measureRows}.length`,
  )

  await act(`byText('button', 'Записать тренировку')?.click()`)
  await sleep(300)
  await act(`
    const form = document.querySelector('input[placeholder="бег, зал, растяжка"]').closest('form')
    set(form.querySelector('input[placeholder="бег, зал, растяжка"]'), 'бег')
    set(form.querySelector('input[placeholder="мин"]'), '20')
    form.querySelector('button[type=submit]').click()
  `)
  await sleep(800)
  const sessionRows = `[...document.querySelectorAll('tr.tap')].filter((el) => el.textContent.includes('20 мин'))`
  await askedRemoval(
    'тренировка',
    `${sessionRows}[0]?.querySelector('button[aria-label^="Удалить тренировку"]')?.click()`,
    `${sessionRows}.length`,
  )

  await go('/feed')
  const feedRows = (text) =>
    act(`set(document.querySelector('.search'), ${JSON.stringify(text)})`)
      .then(() => sleep(400))
      .then(() => run(`document.querySelectorAll('.feed li').length`))
  const edited = await feedRows('полегче')
  const stale = await feedRows('тяжело')
  await act(`set(document.querySelector('.search'), '')`)
  check('в ленте поправленная тренировка одна, без дубля', edited === 1 && stale === 0, `«полегче» ${edited}, «тяжело» ${stale}`)

  // Тап в ленте по тренировке и измерению открывает саму запись на правку (Р-97).
  await sleep(300)
  await act(`const row = [...document.querySelectorAll('.feed__row')]
      .find((each) => each.textContent.includes('45 мин'))
    row?.click()`)
  await sleep(900)
  const trainedOpen = await run(`JSON.stringify({
    hash: location.hash,
    note: document.querySelector('td form textarea')?.value ?? '',
  })`)
  check(
    'тап в ленте по тренировке открывает её правку — Р-97',
    trainedOpen.includes('open=') && JSON.parse(trainedOpen).note === 'полегче',
    trainedOpen,
  )
  await go('/feed')
  await sleep(300)
  await act(`const row = [...document.querySelectorAll('.feed__row')]
      .find((each) => each.textContent.includes('78,5'))
    row?.click()`)
  await sleep(900)
  const weighedOpen = await run(`document.querySelector('td form input[placeholder="кг"]')?.value ?? ''`)
  check('тап в ленте по измерению открывает его правку — Р-97', weighedOpen === '78.5', `в форме ${weighedOpen}`)
  // Удалённая запись — просто «Здоровье», без ошибки.
  await go('/health?open=нет-такой')
  const missing = await screen()
  check(
    'адрес с удалённой записью открывает «Здоровье» как есть — Р-97',
    has(missing, 'Измерения') && !has(missing, 'Из ленты') && !has(missing, 'Сохранить'),
    line(missing, 'Здоровье'),
  )
}

/** Обычный путь, «Контент»: завести, досмотреть, итоги и периоды, поиск, правка. Записей контента до него нет. */
async function contentScenario() {
  const todayValue = localDay()

  // ─ Контент
  await go('/content')
  check('экран контента открылся', has(await screen(), 'Контент'))
  check('пустой базе лупы в шапке нет — Р-133', (await run(`document.querySelector('.search-open')`)) === null)

  await act(`byText('button', 'Добавить запись')?.click()`)
  await sleep(300)
  await act(`
    const fields = [...document.querySelectorAll('form input')]
    set(fields[0], 'Пробное аниме')
    set(document.querySelector('.score-input'), '7,5')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(800)
  const added = await screen()
  check('запись завелась и попала в «смотрю сейчас»', has(added, 'Смотрю сейчас'))
  check('оценка с десятыми сохранилась', has(added, '7,5'), line(added, '7,5'))

  await go('/')
  check('«смотрю сейчас» видно на главной', has(await screen(), 'Смотрю сейчас'))

  await go('/content')
  await act(`byText('button', 'Досмотрел')?.click()`)
  await sleep(800)
  // Последняя запись держит блок, пока не ушли с экрана (Р-104).
  const justWatched = await screen()
  check(
    'досмотренная последней стоит на месте с «Отменить» — Р-104',
    has(justWatched, 'Смотрю сейчас') && has(justWatched, 'Досмотрено сегодня') && has(justWatched, 'Отменить'),
    line(justWatched, 'Досмотрено'),
  )
  await go('/')
  await go('/content')
  const watched = await screen()
  check('запись досмотрена', !has(watched, 'Смотрю сейчас'))
  check(
    'итоги считают начатое и законченное',
    has(watched, 'Начато 1') && has(watched, 'закончено 1'),
    line(watched, 'Начато'),
  )
  check(
    'среднее идёт с числом записей — Р-38',
    has(watched, 'по 1 записи'),
    line(watched, 'Средняя оценка'),
  )

  // «Досмотрел» записал сегодняшний день — виден в «Правке» (Р-103).
  // Карточка потом сворачивается обратно: шаги ниже ждут прежний экран.
  const probe = `[...document.querySelectorAll('li.cycle')]
    .find((el) => el.querySelector('.cycle__name')?.textContent.trim() === 'Пробное аниме')`
  await act(`const card = ${probe}
    card?.querySelector('.cycle__name')?.click()`)
  await sleep(300)
  await act(`byText('button', 'Правка')?.click()`)
  await sleep(300)
  const endValue = await run(
    `[...document.querySelectorAll('form .field')]
      .find((el) => el.querySelector('span')?.textContent.startsWith('Окончание'))
      ?.querySelector('input')?.value ?? null`,
  )
  check('«Досмотрел» ставит окончанием сегодня — Р-103', endValue === todayValue, `в поле ${endValue}`)
  await act(`byText('button', 'Отмена')?.click()`)
  await sleep(300)
  await act(`const card = ${probe}
    card?.querySelector('.cycle__name')?.click()`)
  await sleep(300)

  // Месяц берётся от сегодняшней даты, а не зашит: прогон должен быть
  // зелёным в любой месяц года. Дата у скрипта и у браузера одна — машина одна.
  const nowDate = new Date()
  const thisYear = nowDate.getFullYear()
  const thisIndex = nowDate.getMonth()
  // Второй месяц — март, а в марте — январь: он обязан отличаться от текущего.
  const otherIndex = thisIndex === 2 ? 0 : 2
  const thisHeading = `${MONTH_HEADINGS[thisIndex]} ${thisYear}`
  const otherHeading = `${MONTH_HEADINGS[otherIndex]} ${thisYear}`
  const otherValue = `${thisYear}-${String(otherIndex + 1).padStart(2, '0')}`
  const thisChip = MONTH_CHIPS[thisIndex]
  const otherChip = MONTH_CHIPS[otherIndex]
  // Соседние месяцы приложение склеивает в отрезок («фев–мар»), остальные
  // перечисляет через запятую, по порядку в году.
  const [first, second] = [thisIndex, otherIndex].sort((a, b) => a - b)
  const bothText =
    second - first === 1
      ? `${MONTH_CHIPS[first]}–${MONTH_CHIPS[second]}`
      : `${MONTH_CHIPS[first]}, ${MONTH_CHIPS[second]}`

  check(
    'запись легла под заголовок своего месяца',
    has(watched, thisHeading),
    line(watched, MONTH_HEADINGS[thisIndex]),
  )

  // Вторая запись другим месяцем — иначе фильтр по месяцам не из чего
  // строить: ряд чипов появляется, только когда месяцев больше одного.
  await act(`byText('button', 'Добавить запись')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Второй фильм')
    set(document.querySelector('form input[type=month]'), '${otherValue}')
    byText('button', 'просмотрено')?.click()
  `)
  await sleep(400)
  await act(`byText('button', 'Добавить')?.click()`)
  await sleep(800)
  const twoMonths = await screen()
  check(
    'два месяца — два заголовка',
    has(twoMonths, thisHeading) && has(twoMonths, otherHeading),
    line(twoMonths, MONTH_HEADINGS[otherIndex]),
  )
  // Досмотренное с оценкой блока не заводит, без оценки — заводит.
  check(
    'просмотренное без оценки — свой блок',
    !has(watched, 'Без оценки') && has(twoMonths, 'Без оценки'),
    line(twoMonths, 'Без оценки'),
  )

  // Период слоями: готовый ответ, потом выбор месяцев руками (Р-47).
  await act(`byText('button', 'Этот месяц')?.click()`)
  await sleep(500)
  const thisMonth = await screen()
  const inThisMonth = await run(`document.querySelectorAll('.cycles li').length`)
  check('готовый период «этот месяц» отбирает свой месяц', inThisMonth === 1, `карточек ${inThisMonth}`)
  check('и это правда текущий месяц', has(thisMonth, 'Пробное аниме') && !has(thisMonth, otherHeading))

  await act(`byText('button', 'Выбрать период')?.click()`)
  await sleep(400)
  // Чип, а не любая кнопка: столбики месяцев в «Итогах» — тоже кнопки
  // с теми же сокращениями, и стоят они выше.
  await act(`byText('button.chip', '${otherChip}')?.click()`)
  await sleep(500)
  const twoPicked = await screen()
  const inTwo = await run(`document.querySelectorAll('.cycles li').length`)
  check('месяцы отмечаются несколькими', inTwo === 2, `карточек ${inTwo}`)
  check('и период назван словами', has(twoPicked, bothText), line(twoPicked, 'Показано'))

  await act(`byText('button.chip', '${thisChip}')?.click()`)
  await sleep(500)
  const onlyMarch = await screen()
  const inMarch = await run(`document.querySelectorAll('.cycles li').length`)
  check('повторный тап снимает месяц', inMarch === 1, `карточек ${inMarch}`)
  check('остался второй месяц', has(onlyMarch, 'Второй фильм') && !has(onlyMarch, thisHeading))

  await act(`byText('button', 'Все месяцы')?.click()`)
  await sleep(500)
  const wholeYear = await run(`document.querySelectorAll('.cycles li').length`)
  check('«все месяцы» возвращают обе записи', wholeYear === 2, `карточек ${wholeYear}`)

  // Столбик месяца в «Итогах» — тот же отбор, что выбор месяца руками.
  // Нажимаются только месяцы, где «Записям» есть что показать.
  const bars = await run(`document.querySelectorAll('.months button').length`)
  check('в «Итогах» нажимаются только месяцы с записями', bars === 2, `столбиков-кнопок ${bars}`)
  await act(`byText('button.months__cell', '${otherChip}')?.click()`)
  await sleep(500)
  const byBar = await screen()
  const inBar = await run(`document.querySelectorAll('.cycles li').length`)
  check('тап по столбику месяца отбирает его в «Записях»', inBar === 1, `карточек ${inBar}`)
  check(
    'и период назван, как при выборе руками',
    has(byBar, 'Второй фильм') && has(byBar, `${thisYear}, ${otherChip}`),
    line(byBar, 'Показано'),
  )
  await act(`byText('button', 'Все месяцы')?.click()`)
  await sleep(500)

  await act(`byText('button', 'брошено')?.click()`)
  await sleep(500)
  const dropped = await screen()
  check('переключатель статуса работает', has(dropped, 'Пока ничего с меткой'))
  // Проверяется список, а не весь экран: название той же записи законно
  // стоит выше, в блоке «Лучшее» у итогов.
  const cards = await run(`document.querySelectorAll('.cycles li').length`)
  check('просмотренное в брошенные не затесалось', cards === 0, `карточек ${cards}`)

  // Удаление записи спрашивает. Удаляется заведённая здесь же, в «Смотрю
  // сейчас»: две записи выше нужны ленте ниже.
  await act(`byText('button', 'Добавить запись')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Запись на удаление')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(800)
  const entryCards = `[...document.querySelectorAll('li.cycle')]
    .filter((el) => el.querySelector('.cycle__name')?.textContent.trim() === 'Запись на удаление')`
  await act(`const card = ${entryCards}[0]
    card?.querySelector('.cycle__name')?.click()`)
  await sleep(400)
  await askedRemoval(
    'запись контента',
    `${entryCards}[0]?.querySelector('.btn--danger')?.click()`,
    `${entryCards}.length`,
  )

  // ─ Поиск «Записей» закреплён, под названием — «Похожие уже есть» (Р-101).
  await go('/content')
  const pinned = await run(
    `(() => { const pin = document.querySelector('.search-pin'); return pin ? getComputedStyle(pin).position : null })()`,
  )
  check('поиск «Записей» прилипает к верху — Р-101', pinned === 'sticky', `position ${pinned}`)

  await act(`byText('button', 'Добавить запись')?.click()`)
  await sleep(300)
  // Регистр и пробелы — нарочно чужие: подсказка их не различает.
  await act(`set(document.querySelector('form input'), '  ВТОРОЙ ')`)
  await sleep(300)
  const similar = await run(
    `[...document.querySelectorAll('.similar__item')].map((el) => el.textContent.trim())`,
  )
  check(
    'под названием — «Похожие уже есть» — Р-101',
    has(await screen(), 'Похожие уже есть') &&
      Array.isArray(similar) &&
      similar.length === 1 &&
      has(similar[0], 'Второй фильм'),
    JSON.stringify(similar),
  )
  await act(`document.querySelector('.similar__item')?.click()`)
  await sleep(800)
  const opened = await act(`return {
    hash: location.hash,
    form: Boolean(byText('button', 'Добавить')),
    focus: document.querySelector('.cycle--focus .cycle__name')?.textContent.trim() ?? null,
    more: document.querySelector('.cycle--focus .entry__more') !== null,
  }`)
  check(
    'тап по похожей — форма закрыта, открыта та запись — Р-101',
    has(opened?.hash ?? '', 'open=') &&
      opened?.form === false &&
      opened?.focus === 'Второй фильм' &&
      opened?.more === true,
    JSON.stringify(opened),
  )

  // Правка записи: статус туда и обратно дат не меняет, стёртое пропадает,
  // а кнопка чужого текста не трогает. Обе записи заведены и удалены здесь.
  await go('/content')
  await act(`byText('button', 'Добавить запись')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Проба статуса')
    set(${fieldOf('Оригинальное')}, 'Status Probe')
    set(${fieldOf('Комментарий')}, 'на стирание')
    byText('form button', 'просмотрено')?.click()
  `)
  await sleep(300)
  await act(`byText('form button', 'Уточнить день')?.click()`)
  await sleep(300)
  await act(`set(${fieldOf('Начало')}, '2023-05-14')`)
  await sleep(300)
  await act(`byText('form button', 'Добавить')?.click()`)
  await sleep(800)
  const probed = await stored('content', 'title', 'Проба статуса')
  /** Открывает «Правку» пробной записи: она сама, из какого бы года ни была. */
  const editProbe = async () => {
    await go('/content')
    await go(`/content?open=${probed?.id}`)
    await sleep(300)
    await act(`byText('.cycle--focus button', 'Правка')?.click()`)
    await sleep(400)
  }
  await editProbe()
  await act(`byText('form button', 'к просмотру')?.click()`)
  await sleep(300)
  const plannedForm = await run(`${fieldOf('Начало')} === undefined`)
  await act(`byText('form button', 'просмотрено')?.click()`)
  await sleep(300)
  const startBack = await run(`${fieldOf('Начало')}?.value ?? null`)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(800)
  const roundTrip = await stored('content', 'title', 'Проба статуса')
  check(
    'статус «к просмотру» и обратно — дата начала прежняя, текст цел',
    plannedForm === true &&
      startBack === '2023-05-14' &&
      roundTrip?.start === '2023-05-14' &&
      roundTrip?.status === 'done' &&
      roundTrip?.comment === 'на стирание' &&
      roundTrip?.titleOrig === 'Status Probe',
    `в поле ${startBack}; ${JSON.stringify(roundTrip)}`,
  )

  // Сбой записи со сменой статуса: карточка не уезжает, набранное на месте.
  await editProbe()
  await act(`byText('form button', 'брошено')?.click()`)
  await sleep(200)
  await act(`
    set(${fieldOf('Комментарий')}, 'набрано до сбоя')
    window.smokePut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => { throw new Error('сбой прогона') }
  `)
  await sleep(200)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(800)
  await run('void (IDBObjectStore.prototype.put = window.smokePut)')
  const afterFailure = await run(`${fieldOf('Комментарий')}?.value ?? null`)
  check(
    'сбой записи — набранное остаётся в форме, причина под ней',
    afterFailure === 'набрано до сбоя' && has(await screen(), 'не записалось'),
    `в поле ${afterFailure}`,
  )
  // Уход с набранным спросил бы (Р-125) — форму сперва закрыть.
  await act(`byText('form button', 'Отмена')?.click()`)
  await sleep(300)

  // «8/10» — не оценка: форма открыта, под полем сказано, прежняя 7,5 цела.
  await editProbe()
  await act(`set(${fieldOf('Оценка')}, '7,5')`)
  await sleep(200)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(800)
  await editProbe()
  await act(`set(${fieldOf('Оценка')}, '8/10')`)
  await sleep(200)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(800)
  const scoreForm = await run(`${fieldOf('Оценка')}?.value ?? null`)
  const scoreText = await screen()
  const scored = await stored('content', 'title', 'Проба статуса')
  check(
    'оценка «8/10» — форма открыта с замечанием, прежняя оценка цела',
    scoreForm === '8/10' && has(scoreText, 'Оценка — число от') && scored?.score === 7.5,
    `в поле ${scoreForm}; ${line(scoreText, 'Оценка — число')}; ${JSON.stringify(scored)}`,
  )
  await act(`byText('form button', 'Отмена')?.click()`)
  await sleep(300)

  await editProbe()
  await act(`
    set(${fieldOf('Комментарий')}, '')
    set(${fieldOf('Оригинальное')}, '')
  `)
  await sleep(200)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(800)
  const erased = await stored('content', 'title', 'Проба статуса')
  check(
    'стёртые комментарий и оригинальное название пропали из записи',
    erased !== null && !('comment' in erased) && !('titleOrig' in erased) && erased.start === '2023-05-14',
    JSON.stringify(erased),
  )
  const probeCard = (title) => `[...document.querySelectorAll('li.cycle')]
    .find((el) => el.querySelector('.cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`
  await confirmed(`document.querySelector('.cycle--focus .btn--danger')?.click()`)

  await go('/content')
  await act(`byText('button', 'Добавить запись')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Проба кнопки')
    set(${fieldOf('Комментарий')}, 'остаётся')
    byText('form button', 'Добавить')?.click()
  `)
  await sleep(800)
  await act(`const card = ${probeCard('Проба кнопки')}
    card?.querySelector('.mark')?.click()`)
  await sleep(800)
  const pressedDone = await stored('content', 'title', 'Проба кнопки')
  check(
    '«Досмотрел» комментарий не трогает',
    pressedDone?.status === 'done' && pressedDone?.comment === 'остаётся',
    JSON.stringify(pressedDone),
  )
  await act(`const card = ${probeCard('Проба кнопки')}
    card?.querySelector('.cycle__name')?.click()`)
  await sleep(300)
  await confirmed(`const card = ${probeCard('Проба кнопки')}
    card?.querySelector('.btn--danger')?.click()`)
}

/**
 * Фильм — одно событие (Р-130): новый — сразу «просмотрено» с днём и рядом
 * оценок; выбранный руками статус и вписанная дата смену типа переживают;
 * в «Правке» дата одна, и нетронутая запись не меняется.
 */
async function filmScenario() {
  const day = localDay()
  const yesterday = localDay(new Date(Date.now() - 86_400_000))
  const month = day.slice(0, 7)
  /** Что стоит в форме: статус, подписи дат, их значения, есть ли ряд оценок. */
  const form = () =>
    act(`const fields = [...document.querySelectorAll('form .field')]
      const dates = fields.filter((el) => el.querySelector('input[type=date], input[type=month]'))
      return {
        status: ['к просмотру', 'смотрю', 'просмотрено', 'брошено']
          .find((label) => byText('form .chip', label)?.classList.contains('chip--on')),
        dates: dates.map((el) => el.querySelector('span').textContent + ' ' + el.querySelector('input').value).join('; '),
        row: document.querySelector('form .score-row') !== null,
      }`)
  const same = (seen, status, dates, row) => seen?.status === status && seen.dates === dates && seen.row === row

  // ─ Четыре касания и название
  await go('/content')
  await click('button', 'Добавить запись')
  await click('form .chip', 'Фильм')
  const film = await form()
  const chips = await act(`return [...document.querySelectorAll('form .row button')].map((el) => el.textContent.trim()).join(', ')`)
  check(
    'новый фильм — «просмотрено», одна дата с сегодняшним днём и ряд оценок — Р-130',
    same(film, 'просмотрено', `Когда посмотрел ${day}`, true) && chips === 'сегодня, вчера, Только месяц',
    `${JSON.stringify(film)}; кнопки у даты: ${chips}`,
  )
  await step(`set(${fieldOf('Название')}, 'Проба фильма')`)
  await click('form .score-row button', '8')
  await click('form button', 'Добавить')
  const added = await stored('content', 'title', 'Проба фильма')
  check(
    'новый фильм с оценкой — записан одним заходом: начало и окончание — сегодня — Р-130',
    added?.type === 'film' && added.status === 'done' && added.start === day && added.end === day && added.score === 8,
    JSON.stringify(added),
  )
  check('и он в «Записях»', has(await screen(), 'Проба фильма'))

  // ─ «Вчера» и без оценки
  await click('button', 'Добавить запись')
  await click('form .chip', 'Фильм')
  await click('form button', 'вчера')
  await step(`set(${fieldOf('Название')}, 'Проба вчера')`)
  await click('form button', 'Добавить')
  const late = await stored('content', 'title', 'Проба вчера')
  const unrated = await screen()
  check(
    '«вчера» и без оценки — день вчерашний, запись в «Без оценки» — Р-130',
    late?.start === yesterday && late.end === yesterday && late.score === null && has(unrated, 'Без оценки'),
    JSON.stringify(late),
  )

  // ─ Своё смена типа не перебивает, подставленное — меняет
  await click('button', 'Добавить запись')
  await click('form .chip', 'Фильм')
  await click('form .chip', 'Сериал')
  const back = await form()
  await click('form .chip', 'Фильм')
  await step(`set(${fieldOf('Когда посмотрел')}, '${yesterday}')`)
  await click('form .chip', 'Сериал')
  const typed = await form()
  await click('form .chip', 'к просмотру')
  await click('form .chip', 'Фильм')
  const planned = await form()
  await click('form .chip', 'просмотрено')
  const again = await form()
  await click('form .chip', 'смотрю')
  const begun = await form()
  await click('form button', 'Отмена')
  check(
    'тип и статус туда и обратно: своё остаётся, подставленное меняется — Р-130',
    same(back, 'смотрю', `Начало ${month}`, false) &&
      same(typed, 'смотрю', `Начало ${yesterday}`, false) &&
      same(planned, 'к просмотру', '', false) &&
      same(again, 'просмотрено', `Когда посмотрел ${yesterday}`, true) &&
      same(begun, 'смотрю', `Начало ${yesterday}`, false),
    JSON.stringify({ back, typed, planned, again, begun }),
  )

  // ─ «Правка»: старый фильм с одним месяцем
  const old = { type: 'film', status: 'done', score: 7, updatedAt: '2025-04-01T10:00:00.000Z' }
  await restore('films.json', {
    content: [
      { id: 'film-old', title: 'Старый фильм', start: '2025-03', end: null, ...old },
      { id: 'film-long', title: 'Долгий фильм', start: '2025-03', end: '2025-04', ...old },
    ],
  })
  const edit = async (id) => {
    await go('/feed')
    await go(`/content?open=${id}`)
    await click('.cycle--focus button', 'Правка')
  }
  await edit('film-long')
  const two = await form()
  await click('form button', 'Отмена')
  await edit('film-old')
  const one = await form()
  await click('form button', 'Сохранить')
  const kept = await stored('content', 'id', 'film-old')
  check(
    '«Правка» фильма: одна дата, у разных начала и окончания — две; сохранил нетронутое — запись прежняя — Р-130',
    same(one, 'просмотрено', 'Когда посмотрел 2025-03', false) &&
      same(two, 'просмотрено', 'Начало 2025-03; Окончание, если помнишь 2025-04', false) &&
      kept?.start === '2025-03' && kept.end === null && kept.updatedAt === old.updatedAt,
    `${JSON.stringify({ one, two })}; ${JSON.stringify(kept)}`,
  )
  await edit('film-old')
  await step(`set(${fieldOf('Когда посмотрел')}, '2025-02')`)
  await click('form button', 'Сохранить')
  const moved = await stored('content', 'id', 'film-old')
  check(
    'поправил дату старого фильма — она и начало, и окончание — Р-130',
    moved?.start === '2025-02' && moved.end === '2025-02' && moved.score === 7,
    JSON.stringify(moved),
  )

  // ─ 320 px
  await go('/feed')
  await go('/content')
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await sleep(500)
  await click('button', 'Добавить запись')
  await click('form .chip', 'Фильм')
  await click('form .score-row button', '8')
  const narrow = await act(`return {
    scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    right: Math.max(...[...document.querySelectorAll('form, form *')].map((el) => el.getBoundingClientRect().right)),
  }`)
  await click('form button', 'Отмена')
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)
  check(
    '320 px: форма фильма и ряд оценок не вылезают за край — Р-130',
    narrow?.scroll === 0 && narrow.right <= 320,
    JSON.stringify(narrow),
  )
}

/** Обычный путь, ввод: позиции и «Здоровье» не теряют введённое, удаление позиции, лента всех трёх модулей. */
async function inputScenario() {
  const todayValue = localDay()

  // ─ Позиция: «Считать по истории», потом правка названия — интервал не
  // возвращается. Четыре отметки — столько нужно, чтобы история дала срок.
  await go('/')
  await act(`byText('button', 'Добавить позицию')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Проба интервала')
    const interval = [...document.querySelectorAll('form input')].find((el) => el.placeholder === 'по истории')
    set(interval, '30')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(600)
  await act(`byText('a', 'Проба интервала')?.click()`)
  await sleep(800)
  for (const day of ['2026-01-01', '2026-03-01', '2026-05-01', '2026-07-01']) {
    await act(`set([...document.querySelectorAll('input[type=date]')].at(-1), '${day}')`)
    await sleep(200)
    await act(`byText('button', 'Добавить')?.click()`)
    await sleep(400)
  }
  await act(`set(${fieldOf('Название')}, 'Проба интервала, новая')`)
  await sleep(200)
  await act(`byText('button', 'Считать по истории')?.click()`)
  await sleep(600)
  const byHistory = await run(`JSON.stringify({
    name: ${fieldOf('Название')}?.value,
    interval: ${fieldOf('Интервал')}?.value,
  })`)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(600)
  const savedItem = await stored('items', 'name', 'Проба интервала, новая')
  check(
    'после «Считать по истории» и «Сохранить» интервал — по истории',
    byHistory === JSON.stringify({ name: 'Проба интервала, новая', interval: '' }) &&
      savedItem?.intervalDays === null,
    `в форме ${byHistory}; ${JSON.stringify(savedItem)}`,
  )
  await act(`byText('button', 'Удалить')?.click()`)
  await sleep(300)
  await act(`byText('button', 'Удалить и отметки')?.click()`)
  await sleep(800)

  // ─ Введённое не пропадает молча: цена на занятый день уходит в стоящую
  // отметку, непонятое не пишется, а на экране сказано почему.
  await go('/')
  await act(`byText('button', 'Добавить позицию')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Проба цены')
    set(${fieldOf('Интервал')}, '4,5')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(500)
  /** Замечания под полями — то, что прочтёт и программа чтения с экрана. */
  const notes = () =>
    run(`[...document.querySelectorAll('.field__error[role=alert]')].map((el) => el.innerText).join(' | ')`)
  const intervalNote = await notes()
  const notAdded = await stored('items', 'name', 'Проба цены')
  check(
    'новая позиция с интервалом «4,5» не заводится, сказано почему',
    has(intervalNote, 'Интервал — целое число дней') && notAdded === null,
    `${intervalNote}; ${JSON.stringify(notAdded)}`,
  )
  await act(`set(${fieldOf('Интервал')}, '45 дней')`)
  await sleep(200)
  const fixedNote = await notes()
  await act(`byText('button', 'Добавить')?.click()`)
  await sleep(600)
  const pricedItem = await stored('items', 'name', 'Проба цены')
  check(
    'замечание исчезает с поправленным вводом, «45 дней» — это 45',
    fixedNote === '' && pricedItem?.intervalDays === 45,
    `${fixedNote}; ${JSON.stringify(pricedItem)}`,
  )

  await go(`/cycle/${pricedItem?.id}`)
  await act(`byText('button', 'Отметить')?.click()`)
  await sleep(600)
  const marksShown = () => run(`document.querySelectorAll('button[aria-label^="Удалить отметку"]').length`)
  /** «Отметка задним числом»: цена и, если дана, дата — потом «Добавить». */
  const addMark = async (price, date = null) => {
    await act(`
      const form = byText('h2', 'Отметка задним числом').closest('section')
      ${date === null ? '' : `set(form.querySelector('input[type=date]'), '${date}')`}
      set(form.querySelector('.price-input'), '${price}')
    `)
    await sleep(200)
    await act(`byText('button', 'Добавить')?.click()`)
    await sleep(700)
    return run(`(() => {
      const form = [...document.querySelectorAll('h2')]
        .find((el) => el.textContent === 'Отметка задним числом').closest('section')
      return { text: form.innerText, price: form.querySelector('.price-input').value }
    })()`)
  }
  const todayText = todayValue.split('-').reverse().join('.')

  const intoMark = await addMark('700')
  const markPrice = await run(
    `document.querySelector('button[aria-label="Цена отметки ${todayText}"]')?.textContent ?? ''`,
  )
  check(
    'цена на сегодня, где отметка уже есть, вписалась в неё',
    (await marksShown()) === 1 &&
      has(markPrice, '700 ₽') &&
      has(intoMark.text, `Цена 700 ₽ — у отметки ${todayText}`) &&
      intoMark.price === '',
    `отметок ${await marksShown()}, цена «${markPrice}»; ${intoMark.text.replace(/\s+/g, ' ')}`,
  )

  const busyDay = await addMark('900')
  check(
    'у отметки цена уже есть — не меняется, введённое на месте, сказано почему',
    (await marksShown()) === 1 &&
      has(busyDay.text, `На ${todayText} отметка уже есть, цена 700 ₽`) &&
      busyDay.price === '900',
    `отметок ${await marksShown()}; ${busyDay.text.replace(/\s+/g, ' ')}`,
  )

  const badPrice = await addMark('семьсот', '2026-06-01')
  check(
    'цена словами — отметка не записана, замечание под полями',
    (await marksShown()) === 1 && has(badPrice.text, 'Цена — число') && badPrice.price === 'семьсот',
    `отметок ${await marksShown()}; ${badPrice.text.replace(/\s+/g, ' ')}`,
  )

  const noDate = await addMark('700', '')
  check(
    'без даты отметка не записана, замечание под полями',
    (await marksShown()) === 1 && has(noDate.text, 'Дата пустая') && noDate.price === '700',
    `отметок ${await marksShown()}; ${noDate.text.replace(/\s+/g, ' ')}`,
  )

  // Сбой записи: введённое на месте, причина под полями.
  await run(`void (window.smokePut = IDBObjectStore.prototype.put,
    IDBObjectStore.prototype.put = () => { throw new Error('сбой прогона') })`)
  const failedMark = await addMark('650', '2026-06-01')
  await run('void (IDBObjectStore.prototype.put = window.smokePut)')
  check(
    'сбой записи отметки — цена остаётся в поле, причина под ним',
    (await marksShown()) === 1 && has(failedMark.text, 'не записалось') && failedMark.price === '650',
    `отметок ${await marksShown()}; ${failedMark.text.replace(/\s+/g, ' ')}`,
  )

  await act(`set(${fieldOf('Интервал')}, 'месяц')`)
  await sleep(200)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(500)
  const wordNote = await notes()
  const sameItem = await stored('items', 'name', 'Проба цены')
  check(
    'интервал «месяц» у позиции — замечание, прежний цел',
    has(wordNote, 'Интервал — целое число дней') && sameItem?.intervalDays === 45,
    `${wordNote}; ${JSON.stringify(sameItem)}`,
  )
  await act(`byText('button', 'Удалить')?.click()`)
  await sleep(300)
  await act(`byText('button', 'Удалить и отметки')?.click()`)
  await sleep(800)

  // То же в «Здоровье»: болезнь с концом раньше начала, тренировка и
  // измерение с непонятыми числами и без даты.
  await go('/health')
  await act(`byText('button', 'Завести эпизод')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Проба дат')
    set(${fieldOf('Начало')}, '2026-06-10')
    set(${fieldOf('Окончание')}, '2026-06-09')
  `)
  await sleep(200)
  await act(`byText('button', 'Завести')?.click()`)
  await sleep(500)
  const endNote = await notes()
  await act(`set(${fieldOf('Начало')}, '')`)
  await sleep(200)
  const startNote = await notes()
  const badEpisode = await stored('episodes', 'title', 'Проба дат')
  check(
    'болезнь с концом раньше начала и без начала не сохраняется',
    has(endNote, 'Окончание раньше начала') && has(startNote, 'Дата пустая') && badEpisode === null,
    `${endNote}; ${startNote}; ${JSON.stringify(badEpisode)}`,
  )
  await act(`byText('button', 'Отмена')?.click()`)
  await sleep(300)

  await unfold('Тренировки')
  await act(`byText('button', 'Записать тренировку')?.click()`)
  await sleep(300)
  await act(`
    const form = document.querySelector('input[placeholder="бег, зал, растяжка"]').closest('form')
    set(form.querySelector('input[placeholder="бег, зал, растяжка"]'), 'проба ввода')
    set(form.querySelector('input[type=date]'), '')
    set(form.querySelector('input[placeholder="мин"]'), '40 мин')
    set(form.querySelector('input[placeholder="км"]'), 'пять')
  `)
  await sleep(200)
  await act(`document.querySelector('input[placeholder="бег, зал, растяжка"]').closest('form')
    .querySelector('button[type=submit]').click()`)
  await sleep(500)
  const sessionNote = await notes()
  const badKind = await stored('tags', 'name', 'проба ввода')
  check(
    'тренировка с «40 мин», «пять» и без даты не записана, сказано про всё',
    has(sessionNote, 'Дата пустая') &&
      has(sessionNote, 'Минуты — число') &&
      has(sessionNote, 'Километры — число') &&
      badKind === null,
    `${sessionNote}; ${JSON.stringify(badKind)}`,
  )
  await act(`byText('button', 'Отмена')?.click()`)
  await sleep(300)

  await unfold('Измерения')
  await act(`document.querySelector('input[placeholder="кг"]').closest('form')
    .querySelector('button[type=submit]').click()`)
  await sleep(500)
  const emptyNote = await notes()
  await act(`byText('button.chip', 'Давление')?.click()`)
  await sleep(300)
  await act(`
    const form = document.querySelector('input[placeholder="низ"]').closest('form')
    set(form.querySelector('input[placeholder="верх"]'), '120')
    set(form.querySelector('input[placeholder="низ"]'), 'восемьдесят')
    set(form.querySelector('input[type=date]'), '')
  `)
  await sleep(200)
  await act(`document.querySelector('input[placeholder="низ"]').closest('form')
    .querySelector('button[type=submit]').click()`)
  await sleep(500)
  const lowerNote = await notes()
  const badMeasure = await stored('measures', 'metric', 'bp')
  check(
    'измерение без значения, с непонятым нижним и без даты не записано, сказано почему',
    has(emptyNote, 'Значение — число') &&
      has(lowerNote, 'Нижнее давление — число') &&
      has(lowerNote, 'Дата пустая') &&
      badMeasure === null,
    `${emptyNote}; ${lowerNote}; ${JSON.stringify(badMeasure)}`,
  )
  // Строка ввода «Отмены» не имеет: стереть набранное, иначе уход спросит (Р-125).
  await act(`
    const form = document.querySelector('input[placeholder="низ"]').closest('form')
    set(form.querySelector('input[placeholder="верх"]'), '')
    set(form.querySelector('input[placeholder="низ"]'), '')
    form.querySelector('.chip--today').click()
  `)
  await sleep(300)

  // ─ Удаление позиции вместе с отметками (Р-74): пробная уходит и из ленты.
  await go('/')
  // Блок и категория свёрнуты руками: заведённая позиция раскрывает оба (Р-114).
  const undated = `[...document.querySelectorAll('section')]
    .find((el) => el.querySelector('.fold__btn')?.textContent === 'Без срока')`
  await unfold('Без срока')
  await run(`${undated}.querySelector('.fold--sub .fold__btn[aria-expanded="true"]').click()`)
  await sleep(300)
  await run(`${undated}.querySelector('.fold__btn').click()`)
  await sleep(300)
  const hidden = await run(`${undated}.querySelectorAll('.cycle').length`)
  await act(`byText('button', 'Добавить позицию')?.click()`)
  await sleep(300)
  await act(`
    set(document.querySelector('form input'), 'Пробная позиция')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(600)
  const newCard = `[...(${undated})?.querySelectorAll('.cycle') ?? []]
    .find((el) => el.querySelector('.cycle__name').textContent.trim() === 'Пробная позиция')`
  const seen = await run(`(() => {
    const box = ${newCard}?.getBoundingClientRect()
    return Boolean(box) && box.top >= 0 && box.bottom <= innerHeight
  })()`)
  // Раскрытое ради новой позиции снова сворачивается тапом.
  await run(`${undated}.querySelector('.fold__btn').click()`)
  await sleep(300)
  const closedAgain = await run(`${undated}.querySelectorAll('.cycle').length`)
  await unfold('Без срока')
  check(
    'добавил позицию — «Без срока» и категория раскрылись, её видно; блок снова сворачивается — Р-114',
    hidden === 0 && seen === true && closedAgain === 0,
    `в свёрнутом карточек ${hidden}; новую видно: ${seen}; после тапа по заголовку ${closedAgain}`,
  )
  // Строки начинаются с объявления, а не с «[»: иначе они склеиваются
  // с концом помощников в одно выражение (Журнал, Этап 5).
  await act(`const card = [...document.querySelectorAll('.cycle')]
      .find((el) => el.querySelector('.cycle__name')?.textContent.trim() === 'Пробная позиция')
    card?.querySelector('.mark')?.click()`)
  await sleep(600)
  await act(`const link = [...document.querySelectorAll('a.cycle__name')]
      .find((el) => el.textContent.trim() === 'Пробная позиция')
    link?.click()`)
  await sleep(800)
  // Удаление отметки спрашивает. Удаляется июньская, заведённая здесь же:
  // сегодняшняя нужна проверке удаления позиции ниже.
  await act(`
    set([...document.querySelectorAll('input[type=date]')].at(-1), '2026-06-01')
    byText('button', 'Добавить')?.click()
  `)
  await sleep(600)
  const juneMark = `document.querySelectorAll('button[aria-label="Удалить отметку 01.06.2026"]')`
  await askedRemoval('отметка обслуживания', `${juneMark}[0]?.click()`, `${juneMark}.length`)
  await act(`byText('button', 'Удалить')?.click()`)
  await sleep(300)
  const asked = await screen()
  await act(`byText('button', 'Удалить и отметки')?.click()`)
  await sleep(800)

  // ─ Лента (Р-48, Р-52): записи всех трёх модулей одним списком.
  await go('/feed')
  const feedText = await screen()
  check(
    'лента собирает записи всех трёх модулей',
    has(feedText, 'Стрижка') && has(feedText, 'Пробный эпизод') && has(feedText, 'Второй фильм'),
    line(feedText, 'запис'),
  )
  check(
    'позиция удалена вместе с отметкой — в ленте её нет — Р-74',
    has(asked, 'Удалить и отметки') && !has(feedText, 'Пробная позиция'),
    line(asked, 'отметк'),
  )
  const rows = () => run(`document.querySelectorAll('.feed li').length`)
  const allRows = await rows()
  await act(`set(document.querySelector('.search'), 'пробный эпизод')`)
  await sleep(400)
  const found = await rows()
  check('поиск сужает ленту', found === 1, `строк ${found} из ${allRows}`)
  await act(`set(document.querySelector('.search'), '')`)
  await sleep(300)
  await act(`byText('button', 'Контент')?.click()`)
  await sleep(400)
  const contentRows = await rows()
  check('чип вида отбирает свой модуль', contentRows === 2, `строк ${contentRows}`)
  check('«к просмотру» в ленте названо словами — Р-93', has(await screen(), 'в день, когда запись добавили'))

  // Тап по записи контента ведёт к самой записи, а не просто на вкладку (Р-56).
  // Через переменную: строка, начатая с «[», склеилась бы с концом
  // помощников в одно выражение — и вышла бы синтаксическая ошибка.
  await act(`const row = [...document.querySelectorAll('.feed__row')]
      .find((each) => each.textContent.includes('Второй фильм'))
    row?.click()`)
  await sleep(900)
  const focused = await run(`document.querySelector('.cycle--focus')?.innerText ?? ''`)
  check(
    'тап в ленте разворачивает саму запись — Р-56',
    has(focused, 'Второй фильм') && has(focused, 'Правка'),
    focused.replace(/\s+/g, ' ').slice(0, 70),
  )
}

/**
 * Обычный путь, обслуживание: «Что нового», справка, «Настройки», импорт,
 * напоминания, сворачивание, категории. Нужны позиции «Стрижка» с быстрой
 * кнопкой и просроченный «Фильтр».
 */
async function settingsScenario() {
  const pressed = () => run(`document.querySelector('.quick .mark')?.getAttribute('aria-pressed')`)

  // Незакрытая болезнь — повод для второго напоминания (Р-54).
  await go('/health')
  await act(`byText('button', 'Завести эпизод')?.click()`)
  await sleep(300)
  await act(`set(document.querySelector('form input'), 'Затянувшийся кашель')`)
  await sleep(200)
  await act(`byText('button', 'Завести')?.click()`)
  await sleep(800)

  // Настройки открываются из меню «⋯» (Р-122), а не вкладкой (Р-43).
  await go('/')

  // «Что нового» (Р-71). Свежая установка отметила всё прочитанным ещё на
  // пустой базе и блока не видит. Копия, обновившаяся со старой версии,
  // помнит своё последнее прочитанное — подставляем его и перезапускаем,
  // как это делает автообновление. Записи — из самого списка: каждая
  // следующая задача добавляет свою.
  const updatedFrom = async (seen) => {
    await run(`new Promise((resolve, reject) => {
      const request = indexedDB.open('dnevniki')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const tx = request.result.transaction('settings', 'readwrite')
        tx.objectStore('settings').put({ key: 'seenChanges', value: ${seen} })
        tx.oncomplete = () => {
          request.result.close()
          resolve(true)
        }
        tx.onerror = () => reject(tx.error)
      }
    })`)
    await send('Page.reload')
    await sleep(2000)
    return screen()
  }
  const lastChange = CHANGES.at(-1).lines[0]
  const beforeLast = CHANGES.at(-2)
  const counted = `Обновлений: ${CHANGES.length}`

  check('свежая установка «Что нового» не показывает — Р-71', !has(await screen(), 'Что нового'))
  const news = await updatedFrom(beforeLast.id)
  check(
    'после обновления на «Сейчас» — «Что нового» с последней записью — Р-71',
    has(news, 'Что нового') && has(news, lastChange) && !has(news, beforeLast.lines[0]),
    news.replace(/\s+/g, ' ').slice(0, 160),
  )

  // Накопилось много — одной строкой (Я-59 «FamilyCore»), и «Сейчас» под ней на месте.
  const many = await updatedFrom(0)
  check(
    'много обновлений — строкой со счётом, а под ней свои блоки — Я-59 «FamilyCore»',
    has(many, counted) &&
      !has(many, lastChange) &&
      many.toLowerCase().indexOf('затянувшийся кашель') > many.toLowerCase().indexOf('обновлений:') &&
      has(many, 'Стрижка'),
    many.replace(/\s+/g, ' ').slice(0, 200),
  )
  await act(`byText('button', 'Показать')?.click()`)
  await sleep(400)
  const allNews = await screen()
  check(
    '«Показать» раскрывает весь список — Я-59 «FamilyCore»',
    has(allNews, 'Что нового') && has(allNews, lastChange) && has(allNews, CHANGES[0].lines[0]) && !has(allNews, counted),
    allNews.replace(/\s+/g, ' ').slice(0, 160),
  )
  await act(`byText('button', 'Понятно')?.click()`)
  await sleep(400)
  const closedNews = await screen()
  await send('Page.reload')
  await sleep(2000)
  const afterNews = await screen()
  check(
    '«Понятно» закрывает «Что нового» до следующего обновления — Р-71',
    [closedNews, afterNews].every((text) => !has(text, 'Что нового') && !has(text, counted)),
    afterNews.replace(/\s+/g, ' ').slice(0, 160),
  )

  // Справка (Р-63) — в меню «⋯» (Р-122), вопросы свёрнуты.
  await menu('Справка')
  await unfold('Синхронизация между устройствами')
  const help = await screen()
  check(
    'справка открывается с «Сейчас», вопрос раскрывается — Р-63',
    has(help, 'Справка') && has(help, 'fine-grained токен'),
  )
  check('справка: токен один для всех приложений семьи на устройстве — Я-35', has(help, 'для всех приложений семьи'))
  // Числа справки собираются из констант (Р-65): раскрыты все вопросы,
  // подставленное читается, а не «undefined».
  await act(`document.querySelectorAll('.fold__btn[aria-expanded="false"]').forEach((el) => el.click())`)
  await sleep(500)
  const helpAll = await screen()
  check(
    'числа справки подставлены из констант — Р-65',
    has(helpAll, '30 дней — аниме, сериал и фильм, 90 дней — игра, книга и курс') &&
      has(helpAll, 'где 90 дней и дольше нет новостей') &&
      has(helpAll, 'через 5 секунд') &&
      has(helpAll, 'с 12 до 20') &&
      has(helpAll, '4 отметки') &&
      !has(helpAll, 'undefined') &&
      !has(helpAll, 'NaN'),
    helpAll.replace(/\s+/g, ' ').slice(0, 200),
  )
  await go('/')

  await menu('Настройки')
  // Разделы свёрнуты оглавлением (Р-61): заголовки видны, содержимого нет.
  const settings = await screen()
  check(
    'настройки открываются из меню «⋯», разделы свёрнуты — Р-61, Р-122',
    has(settings, 'О приложении') && has(settings, 'Экспорт и импорт') && !has(settings, 'Версия схемы'),
    settings.replace(/\s+/g, ' ').slice(0, 160),
  )
  await unfold('О приложении')
  const about = await screen()
  check('в «О приложении» — версия схемы', has(about, 'Версия схемы'))
  // Установка (Р-69): безголовый Chrome не iPhone и не установлен — кнопка
  // или совет через меню, смотря прислал ли он событие.
  check(
    'в «О приложении» — как установить — Р-69',
    has(about, 'Установка') && (has(about, 'Установить') || has(about, 'меню браузера')),
    about.replace(/\s+/g, ' ').slice(0, 200),
  )
  check('в «О приложении» — весь список «Что нового» — Р-71', has(about, 'Что нового'))

  // Общая база семьи (Я-35, Я-41 «FamilyCore»): давние токен, срок и имя
  // из `settings` при первом запуске на новом ядре переезжают в базу
  // `family` и из `settings` удаляются. Синхронизация выключена явно —
  // иначе проход пошёл бы в сеть с выдуманным токеном.
  // Хранилища нет (ядро до Я-40) — `transaction` бросает внутри обработчика,
  // и промис без `catch` повис бы: прогон не упал бы, а встал.
  const idb = (name, stores, mode, body) => `new Promise((resolve, reject) => {
    const request = indexedDB.open(${JSON.stringify(name)})
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      try {
        const tx = request.result.transaction(${JSON.stringify(stores)}, ${JSON.stringify(mode)})
        const out = {}
        ${body}
        tx.oncomplete = () => {
          request.result.close()
          resolve(out)
        }
        tx.onerror = () => reject(tx.error)
      } catch (error) {
        request.result.close()
        reject(error)
      }
    }
  })`
  await run(
    idb(
      'dnevniki',
      ['settings'],
      'readwrite',
      `const settings = tx.objectStore('settings')
      settings.put({ key: 'syncEnabled', value: false })
      settings.put({ key: 'syncToken', value: 'github_pat_smoke' })
      settings.put({ key: 'syncTokenExpires', value: '2027-09-01' })
      settings.put({ key: 'syncRepo', value: 'me/dnevniki-data' })`,
    ),
  )
  await send('Page.reload')
  await sleep(2000)
  await go('/settings')
  await unfold('Синхронизация')
  const family = await run(
    idb(
      'family',
      ['token', 'repos'],
      'readonly',
      `tx.objectStore('token').getAll().onsuccess = (event) => { out.token = event.target.result }
      tx.objectStore('repos').getAll().onsuccess = (event) => { out.repos = event.target.result }`,
    ),
  )
  const left = await run(
    idb(
      'dnevniki',
      ['settings'],
      'readonly',
      `tx.objectStore('settings').getAllKeys().onsuccess = (event) => { out.keys = event.target.result }`,
    ),
  )
  const valueOf = (rows, key) => rows?.find((row) => row.key === key)?.value
  check(
    'давний токен, срок и имя переехали в общую базу семьи — Я-35, Я-41',
    valueOf(family?.token, 'token') === 'github_pat_smoke' &&
      valueOf(family?.token, 'expires') === '2027-09-01' &&
      valueOf(family?.repos, 'dnevniki') === 'me/dnevniki-data',
    JSON.stringify(family),
  )
  check(
    'из своих настроек давние поля удалены — Я-41',
    Array.isArray(left?.keys) && !left.keys.some((key) => ['syncToken', 'syncTokenExpires', 'syncRepo'].includes(key)),
    JSON.stringify(left?.keys),
  )
  await run(`new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('family')
    request.onsuccess = () => resolve(true)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('общая база занята'))
  })`)

  // «Сообщить об ошибке» (Р-78): ошибка страницы ложится в журнал, журнал —
  // в отчёт. Событие ошибки — не исключение: консоль прогона оно не трогает.
  await act(`window.dispatchEvent(new ErrorEvent('error', { message: 'проверка журнала ошибок' }))`)
  await sleep(500)
  await go('/')
  await go('/settings')
  await unfold('О приложении')
  await unfold('Сообщить об ошибке')
  const report = await screen()
  check(
    'отчёт об ошибке собран, ошибка страницы в нём — Р-78',
    has(report, 'Схема данных') && has(report, 'проверка журнала ошибок'),
    line(report, 'проверка журнала'),
  )
  // Кнопки — элементами, а не текстом экрана: «открыть на GitHub» стоит
  // и в строке «Что нового» рядом.
  const buttons = await act(`return {
    github: Boolean(byText('a', 'Открыть на GitHub')),
    copy: Boolean(byText('button', 'Скопировать')),
  }`)
  check(
    'на локальном адресе кнопки GitHub нет, «Скопировать» есть — Р-78',
    buttons?.github === false && buttons?.copy === true,
    JSON.stringify(buttons),
  )

  await unfold('Экспорт и импорт')
  await act(`byText('button', 'Сохранить в markdown')?.click()`)
  await sleep(700)
  check('выгрузка в markdown собирается без ошибок', has(await screen(), 'Markdown сохранён'))

  // Запись, зависшая в «смотрю» (Р-58), заводится загрузкой слепка: у неё
  // должна быть давняя правка, а форма ставит время правки «сейчас».
  // Заодно проверяется сама загрузка из файла — тем путём, каким её
  // делает человек.
  const staleFile = join(profile, 'stale.json')
  writeFileSync(
    staleFile,
    JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-01-15T10:00:00.000Z',
      data: {
        content: [
          {
            id: 'stale-series',
            updatedAt: '2026-01-15T10:00:00.000Z',
            type: 'series',
            title: 'Забытый сериал',
            start: '2026-01',
            end: null,
            status: 'active',
            score: null,
          },
        ],
      },
    }),
  )
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  await send('DOM.setFileInputFiles', { nodeId, files: [staleFile] })
  await sleep(1000)
  check('слепок загружается из файла', has(await screen(), 'Загружено записей: 1'))

  // ─ Импорт записей (Р-60): текстом, как на телефоне, и в блоке ```json —
  // ровно так его отдаёт ИИ. Сводка до записи; повтор ничего не удваивает.
  const importText =
    '```json\n' +
    JSON.stringify({
      format: 'dnevniki-import',
      version: 1,
      content: [{ type: 'course', title: 'Курс из Obsidian', start: '2026-02', status: 'done', score: 8 }],
      episodes: [{ title: 'Ангина', start: '2026-02-01', end: '2026-02-06', symptoms: ['горло'] }],
      cycles: [{ name: 'Стрижка', cat: 'Гигиена', marks: ['2026-02-02'] }],
      food: [],
    }) +
    '\n```'
  const pasteImport = async () => {
    await act(`
      set(document.querySelector('textarea.import__text'), ${JSON.stringify(importText)})
      byText('button', 'Разобрать')?.click()
    `)
    await sleep(800)
    return run(`document.querySelector('.import__plan')?.innerText ?? ''`)
  }
  const firstPlan = await pasteImport()
  check(
    'импорт показывает сводку до записи: что добавится и что не разобрано — Р-60',
    has(firstPlan, '1 запись контента') &&
      has(firstPlan, '1 эпизод') &&
      has(firstPlan, '1 отметка') &&
      has(firstPlan, 'такого раздела нет'),
    firstPlan.replace(/\s+/g, ' ').slice(0, 200),
  )
  await act(`startsWith('button', 'Загрузить ')?.click()`)
  await sleep(1000)
  check('импорт записывает по кнопке', has(await screen(), 'Загружено записей: 3'))
  const secondPlan = await pasteImport()
  check(
    'повтор того же файла ничего не удваивает — Р-60',
    has(secondPlan, 'Добавлять нечего') && has(secondPlan, 'Уже есть'),
    secondPlan.replace(/\s+/g, ' ').slice(0, 160),
  )
  await act(`byText('button', 'Отмена')?.click()`)
  // Промпт в свёрнутых подгруппах (Р-73): свёрнутое не рисуется.
  await unfold('Как подготовить файл')
  await unfold('Показать промпт')
  const prompt = await run(`document.querySelector('pre.prompt')?.textContent ?? ''`)
  check(
    'промпт для ИИ собран из разделов и знает формат — Р-60',
    prompt.includes('"format": "dnevniki-import"') && prompt.includes('"cycles"') && prompt.includes('Мои данные'),
  )

  await unfold('Быстрые кнопки')
  const listed = await run(`[...document.querySelectorAll('.quick__item')].map((el) => el.textContent).join(', ')`)
  check('все быстрые кнопки видны в настройках — Р-56', listed.includes('Стрижка'), listed)

  // Кнопки прокрутки (Р-55): настройки длинные, есть куда ехать.
  const canDown = await run(`!!document.querySelector('[aria-label="В конец"]')`)
  // Прокрутка плавная, и её длительность растёт с длиной страницы: ждём,
  // пока она встанет, а не фиксированную секунду.
  async function settledScroll() {
    let last = -1
    for (let waited = 0; waited < 4000; waited += 250) {
      await sleep(250)
      const now = await run('Math.round(window.scrollY)')
      if (now === last) return now
      last = now
    }
    return last
  }
  await act(`document.querySelector('[aria-label="В конец"]')?.click()`)
  const down = await settledScroll()
  await act(`document.querySelector('[aria-label="В начало"]')?.click()`)
  const up = await settledScroll()
  check(
    'кнопки прокрутки везут в конец и в начало — Р-55',
    canDown && down > 0 && up < 5,
    `вниз до ${down}, обратно до ${up}`,
  )

  // ─ Service worker свой (Р-50). Главный риск перехода — что работник
  // вовсе не встанет, и приложение потеряет офлайн и автообновление.
  const worker = await run(`Promise.race([
    navigator.serviceWorker.ready.then((r) => r.active?.state ?? 'нет'),
    new Promise((done) => setTimeout(() => done('не дождался'), 5000)),
  ])`)
  check('service worker встал и активен', worker === 'activated', `состояние ${worker}`)

  // Напоминание «Проверить сейчас»: разрешение на уведомления выдаётся
  // через протокол отладки — в безголовом браузере спросить некого.
  const seenPermission = await run('Notification.permission')
  check(
    'разрешение на уведомления выдано',
    granted && seenPermission === 'granted',
    `страница видит ${seenPermission}`,
  )
  await unfold('Напоминания')
  // Окно со звуком и журнал пробуждений (Р-57). Пробуждений в прогоне
  // не бывает: фоновую проверку будит только браузер, и не по команде.
  const reminderSection = `[...document.querySelectorAll('section')]
    .find((each) => each.querySelector('.fold__btn')?.textContent === 'Напоминания')`
  const hours = await run(`[...(${reminderSection})?.querySelectorAll('select') ?? []].map((el) => el.value).join('–')`)
  const reminderText = await run(`(${reminderSection})?.innerText ?? ''`)
  check(
    'окно напоминаний по умолчанию 12–20, журнал пуст — Р-57',
    hours === '12–20' && has(reminderText, 'ещё ни разу не просыпалась'),
    `окно «${hours}»`,
  )
  await act(`byText('button', 'Проверить сейчас')?.click()`)
  await sleep(1500)
  const shown = await run(`navigator.serviceWorker.ready
    .then((r) => r.getNotifications())
    .then((list) => list.map((each) => each.title + ': ' + each.body).join(' | '))`)
  // Раздел целиком — в отчёт: по нему видно, чем кончилась проверка,
  // если уведомления не нашлось.
  const reminders = await run(`[...document.querySelectorAll('section')]
    .find((each) => each.querySelector('.fold__btn')?.textContent === 'Напоминания')
    ?.innerText.replace(/\\s+/g, ' ') ?? 'раздела нет'`)
  check(
    'напоминание называет просроченную позицию',
    typeof shown === 'string' && shown.includes('Просрочено: Фильтр'),
    `уведомления: «${shown}»; раздел: ${reminders}`,
  )
  check(
    'напоминание о незакрытой болезни — Р-54',
    typeof shown === 'string' && shown.includes('Всё ещё болеешь?: Затянувшийся кашель — первый день'),
    `уведомления: «${shown}»`,
  )

  check(
    'напоминание о зависшем в «смотрю» — Р-58',
    typeof shown === 'string' && shown.includes('Ещё смотришь?: Забытый сериал'),
    `уведомления: «${shown}»`,
  )

  // «Недавно удалённое» (Я-54 «FamilyCore»): раньше прогон удалил позицию
  // вместе с отметкой. Сам возврат проверяет ядро: вернувшаяся позиция
  // изменила бы «Сейчас» для шагов ниже.
  await unfold('Недавно удалённое')
  await sleep(500)
  const deletedSection = await run(`[...document.querySelectorAll('section')]
    .find((each) => each.querySelector('.fold__btn')?.textContent === 'Недавно удалённое')
    ?.innerText.replace(/\\s+/g, ' ') ?? 'раздела нет'`)
  check(
    'удалённая позиция — понятной строкой с «Вернуть»',
    has(deletedSection, 'Позиция циклов: Проба цены') && has(deletedSection, 'Вернуть'),
    deletedSection.slice(0, 200),
  )

  // Карточка зависшей записи спрашивает сама; «Ещё смотрю» снимает вопрос.
  await go('/content')
  const staleCard = await screen()
  await act(`byText('button', 'Ещё смотрю')?.click()`)
  await sleep(700)
  const touched = await screen()
  check(
    'зависшая запись спрашивает, «Ещё смотрю» снимает вопрос — Р-58',
    has(staleCard, 'ещё смотришь?') && !has(touched, 'ещё смотришь?'),
    line(staleCard, 'без новостей'),
  )

  // ─ Кнопка на две позиции (Р-49): «включающее обслуживание» одним тапом.
  await go('/')
  await act(`byText('a', 'Фильтр')?.click()`)
  await sleep(800)
  await act(`startsWith('button', 'Добавить в «')?.click()`)
  await sleep(600)
  await go('/')
  const both = await run(`document.querySelector('.quick .mark')?.textContent ?? ''`)
  check('позиция добавилась в чужую кнопку', has(both, 'Стрижка + Фильтр'), both)
  check('отмечена одна из двух — кнопка не нажата', (await pressed()) === 'false')
  await act(`document.querySelector('.quick .mark')?.click()`)
  await sleep(700)
  const done = await screen()
  check(
    'один тап отметил обе позиции',
    (await pressed()) === 'true' && !has(done, 'Требует внимания'),
    line(done, 'Фильтр'),
  )

  // ─ Сворачивание (Р-55): тап по заголовку прячет блок, устройство помнит.
  // Категория — внутри «В норме» (Р-114): там «Фильтр», у «Стрижки» срока нет.
  await unfold('В норме')
  const cutCards = () =>
    run(`[...document.querySelectorAll('.cycle__name')].filter((el) => el.textContent.trim() === 'Фильтр').length`)
  await act(`byText('button', 'Гигиена')?.click()`)
  await sleep(400)
  const folded = await cutCards()
  // Заголовок — флекс-строка, и innerText разносит название и число по
  // разным строкам. Текст берётся из самого заголовка.
  const foldedHead = await run(`[...document.querySelectorAll('.fold__head')]
    .find((head) => head.querySelector('button')?.textContent === 'Гигиена')?.textContent ?? ''`)
  await go('/feed')
  await go('/')
  const remembered = await cutCards()
  // Перезапуск — не переход: память страницы пропадает, остаётся только
  // база. С телефона пришло, что свёрнутое после выхода раскрывается.
  await send('Page.reload')
  await sleep(2000)
  const restarted = await cutCards()
  await act(`byText('button', 'Гигиена')?.click()`)
  await sleep(400)
  const unfolded = await cutCards()
  check(
    'блок сворачивается заголовком, помнит это после перезапуска и показывает число — Р-55',
    folded === 0 && remembered === 0 && restarted === 0 && unfolded === 1 && /·\s*\d/.test(foldedHead),
    `«${foldedHead}»: свёрнут ${folded}, после перехода ${remembered}, после перезапуска ${restarted}, развёрнут ${unfolded}`,
  )

  // Здоровье и контент сворачиваются так же (Р-61).
  const foldTitles = () =>
    run(`[...document.querySelectorAll('.fold__btn')].map((el) => el.textContent.trim()).join(', ')`)
  await go('/health')
  const healthFolds = await foldTitles()
  await go('/content')
  const contentFolds = await foldTitles()
  check(
    'здоровье и контент сворачиваются — Р-61',
    ['Итоги', 'Измерения', 'Тренировки', 'История'].every((title) => healthFolds.includes(title)) &&
      ['Итоги', 'Записи'].every((title) => contentFolds.includes(title)),
    `здоровье: ${healthFolds}; контент: ${contentFolds}`,
  )
  await go('/')

  // ─ Категории своими записями (Р-59). Свежая база прогона прошла тот же
  // путь, что и старая: раскладка версии 1 и миграция на 2. Стартовый
  // набор завёлся сам; переименование в «Настройках» уводит за собой
  // позиции, и «Сейчас» показывает новое название.
  await go('/settings')
  await unfold('Категории и названия')
  const names = await screen()
  check(
    'в «Категориях и названиях» есть здоровье: симптомы и виды тренировок — Р-59',
    has(names, 'Симптомы') && has(names, 'Виды тренировок') && has(names, 'Здоровье'),
  )
  const seeded = await run(`[...document.querySelectorAll('.category input')].map((el) => el.value).join(', ')`)
  await act(`
    const field = [...document.querySelectorAll('.category input')].find((el) => el.value === 'Гигиена')
    field.focus()
    set(field, 'Уход')
    blur(field)
  `)
  await sleep(700)
  await go('/')
  const renamed = await run(`[...document.querySelectorAll('.fold__btn')].map((el) => el.textContent.trim()).join(', ')`)
  check(
    'категории заведены из прежних пяти и переименовываются целиком — Р-59',
    seeded.startsWith('Гигиена, Дом, Техника, Авто, Дача') &&
      renamed.includes('Уход') &&
      !renamed.includes('Гигиена'),
    `было: ${seeded}; на «Сейчас»: ${renamed}`,
  )

}

/** Работа без сети. Страница к этому времени уже перезагружалась — ею управляет работник. */
async function offlineScenario() {
  // ─ Без сети (Р-50). Ради этого работник и существует, а после перехода
  // на свой файл подмена навигации и кеш написаны руками. Проверяется и то,
  // что страницу отдал работник: иначе при непойманном офлайне проверка
  // прошла бы на обычной загрузке из сети.
  await send('Network.enable')
  await send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  // Через пустую страницу: смена одного `#…` ничего не загружает, и проверять было бы нечего.
  await run('window.smokeBefore = true')
  await send('Page.navigate', { url: 'about:blank' })
  await send('Page.navigate', { url: `${APP}#/feed` })
  await sleep(2000)
  const offline = await screen()
  const fresh = await run('window.smokeBefore === undefined')
  const controlled = await run('navigator.serviceWorker.controller !== null')
  check(
    'без сети приложение открывается из кеша',
    has(offline, 'Лента') && has(offline, 'Стрижка') && fresh === true && controlled === true,
    `страница ${fresh ? 'загружена заново' : 'прежняя'}, работник ${controlled ? 'управляет' : 'не управляет'} ею; ${offline.replace(/\s+/g, ' ').slice(0, 80)}`,
  )
  await send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
}

/** Действие с хранилищем общей базы `nearby` — открывает её так же, как `openShared` ядра. */
const withNearby = (action) =>
  run(`new Promise((done, fail) => {
    const request = indexedDB.open('nearby')
    request.onupgradeneeded = () => request.result.createObjectStore('apps', { keyPath: 'key' })
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('apps', 'readwrite')
      const apps = tx.objectStore('apps')
      const reply = ${action}
      tx.oncomplete = () => { request.result.close(); done(reply.result) }
      tx.onabort = () => { request.result.close(); fail(tx.error) }
    }
  })`)

/** Блок «Рядом» на «Сейчас»: заголовок у него — ядра, без сворачивания. */
const NEARBY = `document.querySelector('section[aria-label="Рядом"]')`

/**
 * «Рядом» (Я-58 «FamilyCore», Р-117) — на настоящей базе: сосед кладёт строку
 * в общую базу, «Сейчас» показывает её под циклами, тап ведёт на экран соседа,
 * выключатель в «Настройках» прячет блок и переживает перезагрузку. Строка
 * соседа остаётся: демо проверяет, что её там не видно, — без неё «блока нет»
 * было бы правдой просто потому, что показывать нечего.
 */
async function nearbyScenario() {
  await go('/')
  const before = await run(`Boolean(${NEARBY})`)
  await withNearby(`apps.put({ key: 'zloty', value: (() => {
    const now = new Date()
    const two = (n) => String(n).padStart(2, '0')
    const day = now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate())
    return {
      name: 'Злотые',
      path: '/Zloty/',
      computedOn: day,
      attention: [{ label: 'Регулярные не внесены', count: 1, day, link: '/entries' }],
    }
  })() })`)
  await send('Page.reload')
  await sleep(2000)

  const seen = await act(`const block = ${NEARBY}
    const title = (el) => el?.querySelector('h2')?.textContent.trim() ?? null
    return block && {
      rows: [...block.querySelectorAll('a')].map((el) => [el.innerText.replace(/\\s+/g, ' ').trim(), new URL(el.href).pathname + new URL(el.href).hash]),
      before: title(block.previousElementSibling),
      after: title(block.nextElementSibling),
    }`)
  check(
    '«Рядом»: соседа нет — нет и блока; есть — строка с поводом ведёт на его экран',
    before === false &&
      seen?.rows.length === 1 &&
      has(seen.rows[0][0], 'Злотые: регулярные не внесены · 1') &&
      seen.rows[0][1] === '/Zloty/#/entries',
    `до строки: ${before}; ${JSON.stringify(seen?.rows)}`,
  )
  check(
    '«Рядом» — под циклами, ниже только «В этот день» — Р-117',
    Boolean(seen) && (seen.after === null || seen.after === 'В этот день'),
    `выше: ${seen?.before}; ниже: ${seen?.after}`,
  )

  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await sleep(500)
  const narrow = await act(`const row = ${NEARBY}?.querySelector('a')?.getBoundingClientRect()
    return row && {
      scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      right: row.right,
      height: row.height,
    }`)
  check(
    '320 px: «Рядом» без прокрутки вбок, строка под палец',
    narrow?.scroll === 0 && narrow.right <= 320 && narrow.height >= 44,
    JSON.stringify(narrow),
  )
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)

  const box = `[...document.querySelectorAll('.fold__btn')]
    .find((el) => el.textContent.trim() === 'Рядом')?.closest('section')?.querySelector('input[type=checkbox]')`
  const flip = async () => {
    await go('/settings')
    await unfold('Рядом')
    await run(`${box}?.click()`)
    await sleep(400)
    return run(`${box}?.checked ?? null`)
  }
  const off = await flip()
  const settings = await act(`const titles = [...document.querySelectorAll('.fold__btn')].map((el) => el.textContent.trim())
    return {
      after: titles[titles.indexOf('Рядом') - 1],
      text: ${box}?.closest('section').innerText ?? '',
    }`)
  check(
    '«Настройки»: «Рядом» — сразу за «Напоминаниями», сказано, что видят соседи — Р-117',
    settings?.after === 'Напоминания' && has(settings.text, 'болезнь не закрыта') && has(settings.text, 'Без названий и симптомов'),
    `перед ним: ${settings?.after}; ${settings?.text.replace(/\s+/g, ' ').slice(0, 120)}`,
  )
  await go('/')
  const hidden = await run(`Boolean(${NEARBY})`)
  await send('Page.reload')
  await sleep(2000)
  const hiddenAfter = await run(`Boolean(${NEARBY})`)
  const on = await flip()
  await go('/')
  const back = await run(`Boolean(${NEARBY})`)
  check(
    'выключатель «Рядом» прячет блок и переживает перезагрузку, обратно — возвращает',
    off === false && hidden === false && hiddenAfter === false && on === true && back === true,
    `галочка ${off} → ${on}; блок: выключен ${hidden}, после перезагрузки ${hiddenAfter}, включён ${back}`,
  )
}

/**
 * «Досмотрел» и «Бросил» (Р-104): второй тап вдогонку ничего не делает,
 * запись стоит на месте с «Отменить», строки выше не сдвигаются; ушёл с экрана
 * или свернул приложение — строки нет. На «Сейчас» и на «Контенте».
 *
 * Записи приходят слепком: зависшим нужна давняя правка, а форма ставит
 * время правки «сейчас».
 */
async function closedScenario() {
  const now = new Date().toISOString()
  const fresh = { updatedAt: now, start: now.slice(0, 7) }
  const old = { updatedAt: '2026-03-15T10:00:00.000Z' }
  const watching = { type: 'film', end: null, status: 'active', score: null }
  await restore('closed.json', {
    content: [
      { id: 'tap-1', title: 'Пара А', ...watching, ...fresh },
      { id: 'tap-2', title: 'Пара Б', ...watching, ...fresh },
      { id: 'tap-old-1', title: 'Зависший фильм', ...watching, ...old, start: '2026-03' },
      { id: 'tap-old-2', title: 'Зависшая книга', ...watching, ...old, start: '2026-02' },
    ],
  })

  // Блок «Смотрю сейчас»: число у заголовка и строки — название, кнопки,
  // текст, место на экране. Разметка у «Сейчас» и «Контента» своя, вид один.
  const BLOCK = `
    const rows = [...document.querySelectorAll('section')]
      .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === 'Смотрю сейчас')
    const list = [...(rows?.querySelectorAll('li') ?? [])]
    const named = (li) => li.querySelector('.watch__title, .cycle__name')?.textContent.trim()
    const pressable = (title, label) => {
      const li = list.find((each) => named(each) === title)
      return [...(li?.querySelectorAll('button') ?? [])].find((el) => el.textContent.trim() === label)
    }`
  const block = () =>
    act(`${BLOCK}
      return {
        count: Number((rows?.querySelector('.fold__summary')?.textContent ?? '0').replace(/\\D/g, '')),
        rows: list.map((li) => ({
          title: named(li),
          top: Math.round(li.getBoundingClientRect().top),
          undo: [...li.querySelectorAll('button')].some((el) => el.textContent.trim() === 'Отменить'),
          text: li.innerText.replace(/\\s+/g, ' '),
        })),
      }`)
  const center = (title, label) =>
    act(`${BLOCK}
      pressable(${JSON.stringify(title)}, ${JSON.stringify(label)})?.scrollIntoView({ block: 'center' })`)
  /** Тапы в одну точку экрана: второй попадает в то, что встало под палец. */
  const tap = async (title, label, times = 1) => {
    const hit = await act(`${BLOCK}
      const box = pressable(${JSON.stringify(title)}, ${JSON.stringify(label)})?.getBoundingClientRect()
      if (!box) return false
      const press = () => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.click()
      press()
      if (${times} === 1) return true
      return new Promise((done) => setTimeout(() => { press(); done(true) }, 120))`)
    await sleep(700)
    return hit
  }
  const places = (state) => state.rows.map((each) => `${each.title} ${each.top}`).join(', ')
  /**
   * Сама закрытая и всё, что выше, — где стояли; ниже — не поднялось: ряд
   * оценок раскрывается вниз (Р-107), а сожмись строка — сосед встал бы под палец.
   */
  const steady = (from, to, title) => {
    const at = from.rows.findIndex((each) => each.title === title)
    return (
      at >= 0 &&
      from.rows.length === to.rows.length &&
      from.rows.every(
        (each, index) =>
          each.title === to.rows[index].title &&
          (index <= at ? each.top === to.rows[index].top : each.top <= to.rows[index].top),
      )
    )
  }
  const undoable = (state) => state.rows.filter((each) => each.undo).map((each) => each.title).join(', ')
  const seen = (state) => `смотрю ${state.count}, с «Отменить»: ${undoable(state) || 'нет'}; ${places(state)}`

  for (const [route, title, stale, label, said] of [
    ['/', 'Пара А', 'Зависший фильм', 'Досмотрел', 'Досмотрено, день не записан'],
    // Пришли к самой записи: закрытая здесь не должна увести экран в «Записи».
    ['/content?open=tap-2', 'Пара Б', 'Зависшая книга', 'Бросил', 'Брошено сегодня'],
  ]) {
    const name = route === '/' ? '«Сейчас»' : '«Контент»'
    await go(route)
    await center(title, 'Досмотрел')
    const before = await block()
    await tap(title, 'Досмотрел', 2)
    const twice = await block()
    check(
      `${name}: двойной тап «Досмотрел» закрывает одну запись, строки выше на месте — Р-104`,
      twice.count === before.count - 1 && undoable(twice) === title && steady(before, twice, title),
      `было ${seen(before)}; стало ${seen(twice)}`,
    )
    await tap(title, 'Отменить')
    const undone = await block()
    check(
      `${name}: «Отменить» возвращает «смотрю» — Р-104`,
      undone.count === before.count && undoable(undone) === '' && places(undone) === places(before),
      seen(undone),
    )

    // Карточка зависшей выше обычной на вопрос «Ещё смотришь?» — и не сжимается.
    await center(stale, label)
    const asked = await block()
    await tap(stale, label)
    const closed = await block()
    check(
      `${name}: «${label}» у зависшей — «${said}», строки выше на месте — Р-104`,
      closed.rows.some((each) => each.title === stale && each.text.includes(said)) &&
        undoable(closed) === stale &&
        steady(asked, closed, stale),
      `было ${seen(asked)}; стало ${seen(closed)}`,
    )

    await center(title, 'Досмотрел')
    await tap(title, 'Досмотрел')
    const both = undoable(await block())
    if (route === '/') {
      await go('/feed')
      await go('/')
    } else {
      // Свернули приложение и вернулись.
      const visibility = (state) =>
        run(`Object.defineProperty(document, 'visibilityState', { configurable: true, value: '${state}' })
          document.dispatchEvent(new Event('visibilitychange'))`)
      await visibility('hidden')
      await visibility('visible')
      await run('delete document.visibilityState')
      await sleep(300)
    }
    const left = await block()
    check(
      `${name}: ${route === '/' ? 'ушёл с экрана' : 'свернул приложение'} — закрытых строк нет — Р-104`,
      both.split(', ').length === 2 &&
        left.count === before.count - 2 &&
        !left.rows.some((each) => each.title === title || each.title === stale),
      `стояли: ${both}; ${seen(left)}`,
    )
  }
}

/**
 * Ряд оценок и «Начал» (Р-107): «Начал» пишет сегодняшний день; двойной тап
 * «Досмотрел» и «Бросил» оценку не ставит; «8» → «8,5» — в записи 8,5,
 * «Отменить» её убирает; в «Без оценки» оценённая стоит на месте до ухода
 * с экрана, а закрытой наверху там нет, пока она наверху (Р-113).
 *
 * Записи после себя оставляет закрытыми: следующий сценарий считает «смотрю».
 */
async function scoreScenario() {
  const now = new Date().toISOString()
  const base = { type: 'film', end: null, score: null, updatedAt: now }
  const old = '2026-03-15T10:00:00.000Z'
  await restore('scores.json', {
    content: [
      // Не фильм: у того вместо «Начал» — «Посмотрел» (Р-131).
      { id: 'rate-new', title: 'Проба оценки', ...base, type: 'series', status: 'planned', start: null, comment: 'цел' },
      { id: 'rate-twice', title: 'Проба двойного', ...base, status: 'active', start: now.slice(0, 7) },
      { id: 'rate-stale', title: 'Проба зависшей', ...base, status: 'active', start: '2026-01', updatedAt: old },
      { id: 'rate-held', title: 'Проба места', ...base, status: 'active', start: now.slice(0, 7) },
      { id: 'rate-old-1', title: 'Старая А', ...base, status: 'done', start: '2026-02', updatedAt: '2026-03-03T10:00:00.000Z' },
      { id: 'rate-old-2', title: 'Старая Б', ...base, status: 'done', start: '2026-02', updatedAt: '2026-03-02T10:00:00.000Z' },
      { id: 'rate-old-3', title: 'Старая В', ...base, status: 'done', start: '2026-02', updatedAt: '2026-03-01T10:00:00.000Z' },
    ],
  })
  const day = await run(`(() => {
    const d = new Date()
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  })()`)

  /** Строка или карточка записи внутри блока. */
  const row = (block, title) => `[...([...document.querySelectorAll('section')]
    .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === ${JSON.stringify(block)})
    ?.querySelectorAll('li') ?? [])]
    .find((li) => li.querySelector('.watch__title, .cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`
  /** Тапы в одну точку; второй — через 120 мс. Возвращает, во что попал второй. */
  const tap = async (block, title, label, times = 1) => {
    const second = await act(`
      const button = [...(${row(block, title)}?.querySelectorAll('button') ?? [])]
        .find((el) => el.textContent.trim() === ${JSON.stringify(label)})
      if (!button) throw new Error(${JSON.stringify(`нет кнопки «${label}» у «${title}»`)})
      button.scrollIntoView({ block: 'center' })
      const box = button.getBoundingClientRect()
      const press = () => {
        const under = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        under?.click()
        return under?.textContent.trim().slice(0, 20) ?? ''
      }
      const first = press()
      if (${times} === 1) return first
      return new Promise((done) => setTimeout(() => done(press()), 120))`)
    await sleep(700)
    return second
  }
  const saved = (id) => stored('content', 'id', id)
  const pressed = (block, title) =>
    act(`return [...(${row(block, title)}?.querySelectorAll('.score-row [aria-pressed="true"]') ?? [])]
      .map((el) => el.textContent.trim()).join(' ')`)

  // ─ «Начал»
  await go('/content')
  await act(`byText('button.chip', 'к просмотру')?.click()`)
  await sleep(500)
  await tap('Записи', 'Проба оценки', 'Начал')
  const started = await saved('rate-new')
  check('«Начал» ставит начало сегодняшним днём — Р-107', started?.status === 'active' && started?.start === day, `начало ${started?.start}`)

  // ─ Второй тап вдогонку: под палец встал «Отменить» или сам ряд.
  await go('/')
  const underDone = await tap('Смотрю сейчас', 'Проба двойного', 'Досмотрел', 2)
  const twice = await saved('rate-twice')
  await go('/content')
  const underDrop = await tap('Смотрю сейчас', 'Проба зависшей', 'Бросил', 2)
  const dropped = await saved('rate-stale')
  check(
    'двойной тап «Досмотрел» и «Бросил» оценку не ставит — Р-107',
    twice?.status === 'done' && twice?.score === null && dropped?.status === 'dropped' && dropped?.score === null,
    `оценки ${twice?.score}, ${dropped?.score}; второй тап попал в «${underDone}», «${underDrop}»`,
  )

  // ─ Оценка в строке после «Досмотрел»
  await go('/')
  const here = ['Смотрю сейчас', 'Проба оценки']
  await tap(...here, 'Досмотрел')
  await tap(...here, '8')
  const eight = `${(await saved('rate-new'))?.score}, нажаты ${await pressed(...here)}`
  await tap(...here, '8,5')
  const half = `${(await saved('rate-new'))?.score}, нажаты ${await pressed(...here)}`
  await tap(...here, 'Отменить')
  const undone = await saved('rate-new')
  check(
    '«Отменить» убирает и оценку, поставленную в этой строке — Р-107',
    undone?.status === 'active' && undone?.score === null && undone?.end === null && undone?.comment === 'цел',
    JSON.stringify(undone),
  )
  await tap(...here, 'Досмотрел')
  await tap(...here, '8')
  await tap(...here, '8,5')
  const rated = await saved('rate-new')
  check(
    '«Досмотрел» → «8» → «8,5» — в записи 8,5 — Р-107',
    eight === '8, нажаты 8' && half === '8.5, нажаты 8 8,5' && rated?.status === 'done' && rated?.score === 8.5,
    `после «8» — ${eight}; после «8,5» — ${half}; в конце ${rated?.score}`,
  )

  // ─ «Без оценки»: карточка стоит, пока не ушли с экрана.
  await go('/content')
  await unfold('Без оценки')
  const block = () =>
    act(`const section = [...document.querySelectorAll('section')]
        .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === 'Без оценки')
      return {
        count: Number((section?.querySelector('.fold__summary')?.textContent ?? '0').replace(/\\D/g, '')),
        rows: [...(section?.querySelectorAll('li') ?? [])].map((li) =>
          li.querySelector('.cycle__name').textContent.trim() + ' ' + Math.round(li.getBoundingClientRect().top + scrollY)).join(', '),
      }`)
  const before = await block()
  await tap('Без оценки', 'Старая Б', '7')
  const after = await block()
  check(
    '«Без оценки»: оценённая стоит на месте, в числе её нет — Р-107',
    (await saved('rate-old-2'))?.score === 7 && after.rows === before.rows && after.count === before.count - 1,
    `было ${before.count}: ${before.rows}; стало ${after.count}: ${after.rows}`,
  )
  await go('/')
  await go('/content')
  const back = await block()
  check(
    '«Без оценки»: ушёл и вернулся — оценённой в блоке нет — Р-107',
    back.count === after.count && !back.rows.includes('Старая Б') && back.rows.includes('Старая А'),
    `${back.count}: ${back.rows}`,
  )

  // ─ Закрытая наверху в «Без оценки» не повторяется, ушли с экрана — стоит (Р-113).
  await tap('Смотрю сейчас', 'Проба места', 'Досмотрел')
  const held = await block()
  const above = await act(`return ${row('Смотрю сейчас', 'Проба места')}?.innerText ?? ''`)
  await go('/')
  await go('/content')
  const moved = await block()
  check(
    'досмотренная стоит наверху с «Отменить», в «Без оценки» её нет; ушёл и вернулся — есть — Р-113',
    has(above, 'Отменить') &&
      held.count === back.count &&
      !held.rows.includes('Проба места') &&
      moved.count === back.count + 1 &&
      moved.rows.includes('Проба места'),
    `с «Отменить» — ${held.count}: ${held.rows}; вернулся — ${moved.count}: ${moved.rows}`,
  )
}

/**
 * «Что посмотреть» (Р-108): при пустом «смотрю» — строка на «Сейчас»; на
 * «Контенте» — карточка с причиной, «Начал» её убирает, и на её место никто
 * не встаёт; «3 случайных» и чип типа; пока досмотренная стоит с «Отменить»,
 * строки на «Сейчас» нет. Не вышедшее не предлагается, а стоящее в «Выходит»
 * на «Сейчас» не повторяется (Р-115).
 *
 * «Смотрю» после себя оставляет пустым.
 */
async function suggestScenario() {
  const base = { type: 'film', end: null, score: null, updatedAt: new Date().toISOString() }
  const planned = { ...base, status: 'planned', start: null }
  // Не фильмы: у тех вместо «Начал» — «Посмотрел» (Р-131).
  const series = { type: 'series' }
  await restore('suggest.json', {
    content: [
      { id: 'why-1', title: 'Проба серии', ...base, ...series, status: 'done', start: '2026-02', score: 9 },
      { id: 'why-2', title: 'Проба серии: Часть вторая', ...planned, ...series },
      { id: 'why-3', title: 'Другая проба', ...base, ...series, status: 'done', start: '2026-01', score: 8 },
      { id: 'why-4', title: 'Другая проба 2', ...planned, ...series },
      { id: 'why-5', title: 'Книга наугад', ...planned, type: 'book' },
      { id: 'why-6', title: 'Фильм наугад', ...planned },
      { id: 'why-7', title: 'Ещё фильм наугад', ...planned },
    ],
  })
  const reasons = {
    'Проба серии: Часть вторая': 'та же серия, что «Проба серии», — ты поставил 9',
    'Другая проба 2': 'та же серия, что «Другая проба», — ты поставил 8',
  }
  const active = async () => (await storedAll('content')).filter((each) => each.status === 'active').map((each) => each.title)
  const block = () =>
    act(`const section = [...document.querySelectorAll('section')]
        .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === 'Что посмотреть')
      return section === undefined ? null : [...section.querySelectorAll('li')].map((li) => ({
        title: li.querySelector('.watch__title, .cycle__name').textContent.trim(),
        reason: li.querySelector('.reason')?.textContent.trim() ?? null,
        link: li.querySelector('.watch__title')?.getAttribute('href') ?? null,
        text: li.innerText.replace(/\\s+/g, ' '),
      }))`)
  /** Кнопка внутри строки или блока; тап раньше полусекунды не считается (Р-104). */
  const press = async (label, title = null) => {
    await act(`const scope = ${title === null ? 'document' : `[...document.querySelectorAll('li')]
        .find((li) => li.querySelector('.watch__title, .cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`}
      const button = [...(scope?.querySelectorAll('button') ?? [])].find((el) => el.textContent.trim() === ${JSON.stringify(label)})
      if (!button) throw new Error(${JSON.stringify(`нет кнопки «${label}»`)})
      button.click()`)
    await sleep(700)
  }

  // ─ «Сейчас»: что осталось в «смотрю» от прежних сценариев, досматривается.
  await go('/')
  for (const title of await active()) await press('Досмотрел', title)
  await go('/feed')
  await go('/')
  const idle = await active()
  const line = await block()
  const first = line?.[0]
  check(
    '«Сейчас»: в «смотрю» пусто — строка «Что посмотреть» с причиной, название ведёт к записи — Р-108',
    idle.length === 0 &&
      line?.length === 1 &&
      reasons[first.title] === first.reason &&
      /^#\/content\?open=why-[24]$/.test(first.link ?? '') &&
      has(first.text, 'Начал'),
    `смотрю: ${idle.join(', ') || 'пусто'}; ${JSON.stringify(line)}`,
  )

  // ─ «Контент»
  await go('/content')
  const offered = (await block())?.filter((each) => each.reason !== null) ?? []
  check(
    '«Контент»: у предложенной — причина с названием и оценкой, та же запись, что на «Сейчас» — Р-108',
    offered.length === 1 && offered[0].title === first?.title && reasons[offered[0].title] === offered[0].reason,
    JSON.stringify(offered),
  )
  const begun = offered[0]?.title ?? ''
  await press('Начал', begun)
  const rest = await block()
  check(
    '«Начал» — запись ушла из предложенного, на её место никто не встал — Р-108',
    (await active()).join() === begun && Array.isArray(rest) && rest.length === 0,
    `смотрю: ${(await active()).join(', ')}; ${JSON.stringify(rest)}`,
  )

  await press('3 случайных')
  const random = (await block()) ?? []
  check(
    '«3 случайных» — три разные записи без причин — Р-108',
    new Set(random.map((each) => each.title)).size === 3 && random.every((each) => each.reason === null),
    random.map((each) => each.title).join(', '),
  )
  await act(`byText('.suggest .chip', 'Книга')?.click()`)
  await sleep(500)
  const books = (await block()) ?? []
  check(
    'чип «Книга» — в случайных только книги — Р-108',
    books.length > 0 && books.every((each) => has(each.text, 'книга')),
    books.map((each) => each.text).join(' | '),
  )

  // ─ Досмотрел последнюю: рядом с «Отменить» предложения нет, ушёл и вернулся — есть.
  await go('/')
  const busy = await block()
  await press('Досмотрел', begun)
  const held = await block()
  const undo = has(await screen(), 'Отменить')
  await go('/feed')
  await go('/')
  const again = await block()
  check(
    '«Сейчас»: «смотрю» не пусто или стоит «Отменить» — строки нет, вернулся — есть — Р-108',
    busy === null && held === null && undo && again?.length === 1 && again[0].title !== begun,
    `смотрел — ${JSON.stringify(busy)}; с «Отменить» — ${JSON.stringify(held)}; вернулся — ${JSON.stringify(again)}`,
  )

  // ─ Ещё не вышло и «Выходит» (Р-115). Оставшаяся из серии вышла вчера, у
  // курса впереди продолжение понравившегося, у игр — всё.
  const dates = await run(`(() => {
    const on = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    const now = new Date()
    const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()]
    return { yesterday: on(new Date(y, m, d - 1)), later: on(new Date(y, m, d + 31)), month: on(new Date(y, m + 1, 1)).slice(0, 7) }
  })()`)
  const stamp = new Date().toISOString()
  const out = (await storedAll('content')).find((each) => reasons[each.title] && each.status === 'planned')
  const ahead = [
    { ...out, updatedAt: stamp, release: { date: dates.yesterday } },
    { id: 'ahead-1', title: 'Проба курса', ...base, type: 'course', status: 'done', start: '2026-02', score: 9 },
    { id: 'ahead-2', title: 'Проба курса 2', ...planned, type: 'course', release: { date: dates.month } },
    { id: 'ahead-3', title: 'Курс наугад', ...planned, type: 'course' },
    { id: 'ahead-4', title: 'Игра впереди', ...planned, type: 'game', release: { date: dates.later } },
  ]
  await restore('ahead.json', { content: ahead })
  const chip = async (label) => {
    await act(`byText('.suggest .chip', ${JSON.stringify(label)}).click()`)
    await sleep(500)
  }
  const titles = async () => ((await block()) ?? []).map((each) => each.title)
  const suggest = () =>
    act(`const root = document.querySelector('.suggest')
      return {
        text: root.innerText.replace(/\\s+/g, ' '),
        chips: [...root.querySelectorAll('.chip')].map((el) => el.textContent.trim()).join(', '),
        random: [...root.querySelectorAll('button')].some((el) => el.textContent.trim() === '3 случайных'),
        count: Number(root.closest('section').querySelector('.fold__summary').textContent.replace(/\\D/g, '')),
      }`)

  await go('/content')
  const everything = new Set(await titles())
  for (let i = 0; i < 6; i++) {
    await press('3 случайных')
    for (const title of await titles()) everything.add(title)
  }
  await go('/feed')
  await go('/content')
  await chip('Курс')
  const why = await titles()
  await press('3 случайных')
  const courses = await titles()
  check(
    'дата впереди — нет ни с причиной, ни в «3 случайных»; без даты — есть — Р-115',
    !everything.has('Проба курса 2') &&
      !everything.has('Игра впереди') &&
      everything.has(out.title) &&
      why.length === 0 &&
      courses.join() === 'Курс наугад',
    `за шесть нажатий: ${[...everything].join(', ')}; курсы: с причиной ${why.join(', ') || 'нет'}, случайно ${courses.join(', ')}`,
  )

  await chip('Игра')
  const games = await suggest()
  const waiting = (await storedAll('content')).filter((each) => each.status === 'planned').length
  check(
    'весь тип ещё не вышел — строка вместо «3 случайных», чип на месте, в числе — весь список — Р-115',
    has(games.text, 'Всё из этого списка ещё не вышло') &&
      !games.random &&
      games.chips.includes('Игра') &&
      games.count === waiting,
    `${JSON.stringify(games)}, «к просмотру» ${waiting}`,
  )

  // Дата, вписанная прямо здесь: пока форма открыта, карточка стоит.
  await chip('Курс')
  await press('3 случайных')
  await press('Курс наугад', 'Курс наугад')
  await press('Когда выходит', 'Курс наугад')
  await press('Только месяц', 'Курс наугад')
  await act(`set(document.querySelector('.suggest .release input[type=month]'), '${dates.month}')`)
  await press('Записать дату', 'Курс наугад')
  const typing = await titles()
  const dated = (await stored('content', 'id', 'ahead-3'))?.release
  await press('Когда выходит', 'Курс наугад')
  const shut = { titles: await titles(), ...(await suggest()) }
  check(
    'вписал в предложенной дату впереди — стоит, пока открыта форма, закрыл — ушла — Р-115',
    typing.join() === 'Курс наугад' && dated?.date === dates.month && shut.titles.length === 0 && !shut.random,
    `с формой: ${typing.join(', ')}; ${JSON.stringify(dated)}; закрыл: ${JSON.stringify(shut)}`,
  )

  await go('/')
  const once = await act(`return [...document.querySelectorAll('section')]
    .filter((el) => [...el.querySelectorAll('.watch__title')].some((each) => each.textContent.trim() === ${JSON.stringify(out.title)}))
    .map((el) => el.querySelector('.fold__btn').textContent.trim())`)
  const line2 = await block()
  check(
    '«Сейчас»: вышедшая вчера стоит один раз — в «Выходит», других нет — нет и строки — Р-115',
    once.join() === 'Выходит' && line2 === null,
    `«${out.title}» в блоках: ${once.join(', ')}; «Что посмотреть»: ${JSON.stringify(line2)}`,
  )
  // Следующим сценариям эти записи не нужны: «Выходит» и порядок списка у них свои.
  const later = new Date().toISOString()
  await restore('ahead-gone.json', { content: ahead.map((each) => ({ ...each, updatedAt: later, deleted: true })) })
}

/**
 * «Посмотрел» у фильма из «к просмотру» (Р-131): в «Записях» и «Что посмотреть»
 * карточка стоит на месте с рядом оценок и «Отменить», которая возвращает
 * прежнее; второй тап вдогонку не считается; на «Сейчас» — то же в «Что
 * посмотреть», а из «Выходит» строка уходит. В «Правке» дата не зависит от
 * порядка нажатий.
 *
 * Ждёт пустого «смотрю» — и оставляет его таким же.
 */
async function seenScenario() {
  const day = localDay()
  const base = { type: 'film', end: null, score: null, updatedAt: new Date().toISOString() }
  const planned = { ...base, status: 'planned', start: null }
  await restore('seen.json', {
    content: [
      { id: 'seen-1', title: 'Проба кино', ...base, status: 'done', start: '2026-02', score: 9 },
      { id: 'seen-2', title: 'Проба кино 2', ...planned },
      // Дата, оставшаяся от прежнего импорта, и своя оценка: вернуть надо их.
      { id: 'seen-3', title: 'Проба архива', ...planned, start: '2026-05', score: 6, comment: 'цел' },
      { id: 'seen-4', title: 'Проба проката', ...planned, release: { date: localDay(new Date(Date.now() - 86_400_000)) } },
      { id: 'seen-5', title: 'Проба порядка', ...planned },
      { id: 'seen-6', title: 'Проба многосерийного', ...planned, type: 'series' },
    ],
  })
  const saved = (id) => stored('content', 'id', id)
  const is = (entry, status, start, end, score) =>
    entry?.status === status && entry.start === start && entry.end === end && entry.score === score

  /** Строка или карточка записи внутри блока. */
  const row = (block, title) => `[...([...document.querySelectorAll('section')]
    .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === ${JSON.stringify(block)})
    ?.querySelectorAll('li') ?? [])]
    .find((li) => li.querySelector('.watch__title, .cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`
  /** Кнопки строки, её место на экране и есть ли ряд оценок. Null — строки нет. */
  const look = (block, title) =>
    act(`const li = ${row(block, title)}
      return li === undefined ? null : {
        top: Math.round(li.getBoundingClientRect().top),
        mark: [...li.querySelectorAll('.mark')].map((el) => el.textContent.trim()).join(', '),
        row: li.querySelector('.score-row') !== null,
        text: li.innerText.replace(/\\s+/g, ' '),
      }`)
  /** Тапы в одну точку; второй — через 120 мс. */
  const tap = async (block, title, label, times = 1) => {
    await act(`const button = [...(${row(block, title)}?.querySelectorAll('button') ?? [])]
        .find((el) => el.textContent.trim() === ${JSON.stringify(label)})
      if (!button) throw new Error(${JSON.stringify(`нет кнопки «${label}» у «${title}»`)})
      button.scrollIntoView({ block: 'center' })
      const box = button.getBoundingClientRect()
      const press = () => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.click()
      press()
      if (${times} === 1) return
      return new Promise((done) => setTimeout(() => { press(); done() }, 120))`)
    await sleep(700)
  }
  const tab = async (label) => {
    await act(`byText('button.chip', ${JSON.stringify(label)}).click()`)
    await sleep(500)
  }

  // ─ «Записи», на 320 px: два тапа подряд, оценка, «Отменить»
  await go('/content')
  await tab('к просмотру')
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await sleep(500)
  const archive = ['Записи', 'Проба архива']
  // К той же кнопке прокрутит и тап: место до и после сравнимо.
  await act(`const li = ${row(...archive)}
    li.querySelector('.mark').scrollIntoView({ block: 'center' })`)
  const before = await look(...archive)
  const other = await look('Записи', 'Проба многосерийного')
  await tap(...archive, 'Посмотрел', 2)
  const twice = await saved('seen-3')
  const held = await look(...archive)
  check(
    '«Посмотрел» у фильма, «Начал» у сериала; двойной тап — «просмотрено» сегодня, оценка прежняя — Р-131',
    before?.mark === 'Посмотрел' && other?.mark === 'Начал' && is(twice, 'done', day, day, 6),
    `${before?.mark}; ${other?.mark}; ${JSON.stringify(twice)}`,
  )
  const narrow = await act(`const li = ${row(...archive)}
    return {
      scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      right: Math.max(...[li, ...li.querySelectorAll('*')].map((el) => el.getBoundingClientRect().right)),
    }`)
  check(
    'карточка стоит на месте с «Отменить» и рядом оценок, на 320 px за край не вылезает — Р-131',
    held?.mark === 'Отменить' &&
      held.row &&
      held.top === before?.top &&
      has(held.text, 'Досмотрено сегодня') &&
      narrow?.scroll === 0 &&
      narrow.right <= 320,
    `было ${before?.top}; ${JSON.stringify(held)}; ${JSON.stringify(narrow)}`,
  )
  await tap(...archive, '8')
  const rated = await saved('seen-3')
  await tap(...archive, 'Отменить')
  const undone = await saved('seen-3')
  const back = await look(...archive)
  check(
    '«8» → «Отменить» — снова «к просмотру», прежние дата, оценка и комментарий — Р-131',
    is(rated, 'done', day, day, 8) &&
      is(undone, 'planned', '2026-05', null, 6) &&
      undone.comment === 'цел' &&
      back?.mark === 'Посмотрел' &&
      !back.row,
    `${rated?.score}; ${JSON.stringify(undone)}; ${JSON.stringify(back)}`,
  )
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)

  // ─ «Правка» закрытой: «Отмена» формы карточку с места не уводит
  await tap(...archive, 'Посмотрел')
  await tap(...archive, 'Проба архива')
  await tap(...archive, 'Правка')
  await act(`byText('form button', 'Отмена').click()`)
  await sleep(700)
  const edited = await look(...archive)
  await tab('просмотрено')
  const inDone = await look(...archive)
  await go('/feed')
  await go('/content')
  await tab('к просмотру')
  const gone = await look(...archive)
  check(
    'после «Правки» стоит с «Отменить»; видна и в «просмотрено»; ушёл и вернулся — в «к просмотру» нет — Р-131',
    edited?.mark === 'Отменить' && edited.row && inDone !== null && gone === null,
    JSON.stringify({ edited, inDone, gone }),
  )

  // ─ «Что посмотреть» на «Контенте»: ряд — только там, где нажали
  const offer = 'Проба кино 2'
  const count = () =>
    act(`return Number([...document.querySelectorAll('section')]
      .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === 'Что посмотреть')
      ?.querySelector('.fold__summary')?.textContent.replace(/\\D/g, ''))`)
  const waited = await count()
  await tap('Что посмотреть', offer, 'Посмотрел')
  await tap('Что посмотреть', offer, '9')
  const offered = await look('Что посмотреть', offer)
  const twin = await look('Записи', offer)
  const seen = await saved('seen-2')
  const left = await count()
  await tap('Что посмотреть', offer, 'Отменить')
  const returned = await look('Что посмотреть', offer)
  check(
    '«Что посмотреть»: «Посмотрел» → «9» → «Отменить» на месте, в числе его нет, в «Записях» — без второго ряда — Р-131',
    is(seen, 'done', day, day, 9) &&
      offered?.mark === 'Отменить' &&
      offered.row &&
      twin?.mark === '' &&
      !twin.row &&
      left === waited - 1 &&
      returned?.mark === 'Посмотрел' &&
      is(await saved('seen-2'), 'planned', null, null, null),
    `${JSON.stringify(seen)}; ${JSON.stringify({ offered, twin, returned })}; число ${waited} → ${left}`,
  )

  // ─ «Сейчас»
  await go('/')
  const first = await look('Что посмотреть', offer)
  await tap('Что посмотреть', offer, 'Посмотрел')
  const stands = await look('Что посмотреть', offer)
  await tap('Что посмотреть', offer, 'Отменить')
  const again = await look('Что посмотреть', offer)
  const out = await look('Выходит', 'Проба проката')
  await tap('Выходит', 'Проба проката', 'Посмотрел')
  const left2 = await look('Выходит', 'Проба проката')
  const watched = await saved('seen-4')
  check(
    '«Сейчас»: предложенный фильм стоит с «Отменить» и рядом оценок, из «Выходит» строка уходит — Р-131',
    first?.mark === 'Посмотрел' &&
      stands?.mark === 'Отменить' &&
      stands.row &&
      again?.mark === 'Посмотрел' &&
      out?.mark === 'Посмотрел' &&
      left2 === null &&
      is(watched, 'done', day, day, null),
    `${JSON.stringify({ first, stands, again, out, left2 })}; ${JSON.stringify(watched)}`,
  )
  await go('/content')
  await unfold('Без оценки')
  check('и он — в «Без оценки» — Р-131', (await look('Без оценки', 'Проба проката'))?.row === true)

  // ─ «Правка»: порядок нажатий даты не меняет
  const edit = async () => {
    await go('/feed')
    await go('/content?open=seen-5')
    await click('.cycle--focus button', 'Правка')
  }
  const dates = () =>
    act(`return [...document.querySelectorAll('form .field')]
      .filter((el) => el.querySelector('input[type=date], input[type=month]'))
      .map((el) => el.querySelector('span').textContent + ' ' + el.querySelector('input').value).join('; ')`)
  await edit()
  await click('form .chip', 'смотрю')
  await click('form .chip', 'просмотрено')
  const late = await dates()
  const typedDay = localDay(new Date(Date.now() - 5 * 86_400_000))
  await step(`set(${fieldOf('Когда посмотрел')}, '${typedDay}')`)
  await click('form .chip', 'к просмотру')
  await click('form .chip', 'просмотрено')
  const kept = await dates()
  await click('form button', 'Сохранить')
  const written = await saved('seen-5')
  check(
    '«Правка»: «смотрю» → «просмотрено» — сегодня; вписанная дата переживает «к просмотру» и пишется в оба поля — Р-131',
    late === `Когда посмотрел ${day}` &&
      kept === `Когда посмотрел ${typedDay}` &&
      is(written, 'done', typedDay, typedDay, null),
    `${late}; ${kept}; ${JSON.stringify(written)}`,
  )
}

/**
 * «Когда выходит» (Р-109): «Пт» в карточке — строка на «Сейчас»; после
 * «Досмотрел» её нет, после «Отменить» — есть; непонятое число серий не
 * пишется; правка названия расписание не трогает, расписание — остальное;
 * «Убрать» стирает поле; набранная дата от тапа по дню не пропадает (Р-113).
 * У «к просмотру» первой стоит дата, а завтрашняя премьера — в блоке
 * «Выходит» (Р-110); у сезона там — только начало и конец (Р-120).
 *
 * «Смотрю» после себя оставляет пустым.
 */
async function releaseScenario() {
  const base = { type: 'series', end: null, score: null, updatedAt: new Date().toISOString() }
  await restore('release.json', {
    content: [
      { id: 'out-1', title: 'Проба выхода', ...base, status: 'active', start: '2026-02', comment: 'цел' },
      { id: 'out-2', title: 'Проба премьеры', ...base, status: 'planned', start: null },
    ],
  })
  const saved = (id) => stored('content', 'id', id)
  const row = (title) => `[...document.querySelectorAll('li')]
    .find((li) => li.querySelector('.watch__title, .cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`
  const line = (title) => act(`return ${row(title)}?.querySelector('.release-line')?.textContent.trim() ?? null`)
  /** Кнопка в строке или карточке; тап раньше полусекунды не считается (Р-104). */
  const press = async (title, label) => {
    await act(`const button = [...(${row(title)}?.querySelectorAll('button') ?? [])]
        .find((el) => el.textContent.trim() === ${JSON.stringify(label)})
      if (!button) throw new Error(${JSON.stringify(`нет кнопки «${label}» у «${title}»`)})
      button.click()`)
    await sleep(700)
  }

  // ─ День недели: тап — и записано
  await go('/content?open=out-1')
  await press('Проба выхода', 'Когда выходит')
  await press('Проба выхода', 'Пт')
  const friday = await run(`(() => {
    const d = new Date()
    const left = (5 - d.getDay() + 7) % 7
    d.setDate(d.getDate() + left)
    const day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    return { day, text: 'новая серия ' + (left === 0 ? 'сегодня' : left === 1 ? 'завтра' : 'в пятницу') }
  })()`)
  const tapped = await saved('out-1')
  const inCard = await line('Проба выхода')
  await go('/')
  const onToday = await line('Проба выхода')
  check(
    '«Пт» в карточке — каждую неделю с ближайшей пятницы, строка в карточке и на «Сейчас» — Р-109',
    JSON.stringify(tapped?.release) === JSON.stringify({ date: friday.day, weekly: true }) &&
      tapped?.comment === 'цел' &&
      inCard === friday.text &&
      onToday === friday.text,
    `${JSON.stringify(tapped?.release)}; карточка «${inCard}», «Сейчас» «${onToday}», ждали «${friday.text}»`,
  )

  await press('Проба выхода', 'Досмотрел')
  const closed = await line('Проба выхода')
  const kept = (await saved('out-1'))?.release
  await press('Проба выхода', 'Отменить')
  const undone = await line('Проба выхода')
  check(
    'после «Досмотрел» строки о выходе нет, после «Отменить» — есть — Р-109',
    closed === null && kept?.date === friday.day && undone === friday.text,
    `после «Досмотрел» «${closed}», в записи ${JSON.stringify(kept)}; после «Отменить» «${undone}»`,
  )

  // ─ Число серий
  const count = `document.querySelector('.release input[inputmode="numeric"]')`
  await go('/content?open=out-1')
  await press('Проба выхода', 'Когда выходит')
  await act(`set(${count}, 'полсезона')`)
  await press('Проба выхода', 'Записать')
  const note = await act(`return { note: document.querySelector('.release .field__error')?.textContent ?? null, typed: ${count}.value }`)
  const refused = (await saved('out-1'))?.release
  await act(`set(${count}, '12')`)
  await press('Проба выхода', 'Записать')
  const counted = (await saved('out-1'))?.release
  check(
    '«Сколько серий»: не понято — замечание, введённое на месте, записи нет; «12» — записано — Р-109',
    note?.note?.includes('целое число') &&
      note.typed === 'полсезона' &&
      refused?.count === undefined &&
      counted?.count === 12 &&
      counted?.date === friday.day,
    `${JSON.stringify(note)}; ${JSON.stringify(refused)}; ${JSON.stringify(counted)}`,
  )

  // ─ Правка названия, «Убрать»
  await press('Проба выхода', 'Правка')
  await act(`set(${fieldOf('Название')}, 'Проба выхода 2')`)
  await act(`byText('button', 'Сохранить').click()`)
  await sleep(700)
  const renamed = await saved('out-1')
  await press('Проба выхода 2', 'Убрать')
  const removed = await saved('out-1')
  check(
    'правка названия расписание не трогает; «Убрать» — поля нет, остальное цело — Р-109',
    renamed?.title === 'Проба выхода 2' &&
      renamed?.release?.count === 12 &&
      removed !== null &&
      !('release' in removed) &&
      removed.comment === 'цел' &&
      removed.status === 'active',
    `${JSON.stringify(renamed)}; ${JSON.stringify(removed)}`,
  )

  // ─ Дата в поле, а тап — по дню недели (Р-113)
  const year = new Date().getFullYear() + 1
  const release = async () => JSON.stringify((await saved('out-1'))?.release)
  const dateNote = () =>
    act(`const form = document.querySelector('.release__date')
      return { error: form.querySelector('.field__error')?.textContent ?? null, under: form.querySelector('.btn[type=submit] + small')?.textContent ?? null }`)
  /** Первый такой день недели не раньше 12 апреля; 0 — воскресенье, как у `Date`. */
  const fromApril = (weekday) => {
    const at = new Date(Date.UTC(year, 3, 12))
    at.setUTCDate(12 + ((weekday - at.getUTCDay() + 7) % 7))
    return at.toISOString().slice(0, 10)
  }
  const plain = await dateNote()
  await act(`set(document.querySelector('.release input[type=date]'), '${year}-04-12')`)
  await press('Проба выхода 2', 'Пт')
  const counting = await release()
  check(
    'выбрана дата, не записана, тап «Пт» — каждую неделю с первой пятницы не раньше неё — Р-113',
    counting === JSON.stringify({ date: fromApril(5), weekly: true }),
    `${counting}, ждали с ${fromApril(5)}`,
  )
  const replaces = await dateNote()
  check(
    'у записи дни недели — под «Записать дату» сказано, что дата их заменит; без них — нет — Р-113',
    plain?.under === null && replaces?.under === 'Дата заменит расписание по дням недели',
    `без расписания ${JSON.stringify(plain)}; с ним ${JSON.stringify(replaces)}`,
  )

  await press('Проба выхода 2', 'Только месяц')
  await act(`set(document.querySelector('.release input[type=month]'), '${year}-06')`)
  await press('Проба выхода 2', 'Ср')
  const monthly = { release: await release(), ...(await dateNote()) }
  await act(`set(document.querySelector('.release input[type=month]'), '')`)
  await press('Проба выхода 2', 'Ср')
  const cleared = { release: await release(), ...(await dateNote()) }
  check(
    'выбран только месяц — тап «Ср» не пишет, под полем замечание; убрал — пишет — Р-113',
    monthly.release === counting &&
      monthly.error?.includes('сначала запиши дату или убери её') &&
      cleared.release !== counting &&
      cleared.error === null,
    `с месяцем ${JSON.stringify(monthly)}; без него ${JSON.stringify(cleared)}`,
  )

  // Набрали только день с клавиатуры: само поле отдаёт пустоту.
  await act(`document.querySelector('.release input[type=date]').focus()`)
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {
      type,
      key: '1',
      code: 'Digit1',
      windowsVirtualKeyCode: 49,
      ...(type === 'keyDown' ? { text: '1' } : {}),
    })
  }
  const half = await act(`const el = document.querySelector('.release input[type=date]')
    return { value: el.value, partial: el.validity.badInput }`)
  await press('Проба выхода 2', 'Чт')
  const partial = { release: await release(), ...(await dateNote()) }
  check(
    'дата набрана не до конца — тап «Чт» не пишет, под полем замечание — Р-113',
    half?.value === '' && half.partial && partial.release === cleared.release && partial.error !== null,
    `${JSON.stringify(half)}; ${JSON.stringify(partial)}`,
  )
  await press('Проба выхода 2', 'Досмотрел')

  // ─ «К просмотру»: первой — дата; только месяц — без дня
  await go('/content?open=out-2')
  await press('Проба премьеры', 'Когда выходит')
  const first = await act(`return document.querySelector('.release > *')?.className ?? null`)
  await press('Проба премьеры', 'Только месяц')
  const nextYear = new Date().getFullYear() + 1
  await act(`set(document.querySelector('.release input[type=month]'), '${nextYear}-04')`)
  await press('Проба премьеры', 'Записать дату')
  const premiere = (await saved('out-2'))?.release
  const planned = await line('Проба премьеры')
  check(
    '«К просмотру»: первой — дата, месяц без дня — «выходит в апреле» — Р-109',
    first === 'release__date' &&
      JSON.stringify(premiere) === JSON.stringify({ date: `${nextYear}-04` }) &&
      planned === `выходит в апреле ${nextYear}`,
    `первым «${first}»; ${JSON.stringify(premiere)}; «${planned}»`,
  )

  // ─ Блок «Выходит» (Р-110): завтрашняя — на «Сейчас», «Начал» уводит её
  // в «Смотрю сейчас»; в «Записях» она выше премьеры следующего года.
  const tomorrow = await run(`(() => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  })()`)
  await restore('upcoming.json', {
    content: [{ id: 'out-3', title: 'Ясная премьера', ...base, status: 'planned', start: null, release: { date: tomorrow } }],
  })
  /** Строки блока на «Сейчас»: название и всё, что под ним. */
  const block = (title) =>
    act(`const section = [...document.querySelectorAll('section')]
        .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === ${JSON.stringify(title)})
      return [...(section?.querySelectorAll('li') ?? [])].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())`)
  await go('/content')
  await act(`byText('button.chip', 'к просмотру')?.click()`)
  await sleep(500)
  const order = await act(`return [...document.querySelectorAll('.month-group .cycle__name')].map((el) => el.textContent.trim())`)
  check(
    '«Записи» → «к просмотру»: с датой впереди — сверху, ближайшая первой — Р-110',
    order[0] === 'Ясная премьера' && order[1] === 'Проба премьеры' && order.length > 2,
    order.join(', '),
  )

  await go('/')
  const soon = await block('Выходит')
  await press('Ясная премьера', 'Начал')
  const begun = { upcoming: await block('Выходит'), watching: await block('Смотрю сейчас') }
  const started = await saved('out-3')
  check(
    '«Выходит» на «Сейчас»: завтрашняя есть, «Начал» переносит её в «Смотрю сейчас» — Р-110',
    soon.length === 1 &&
      soon[0].startsWith('Ясная премьера выходит завтра') &&
      begun.upcoming.length === 0 &&
      begun.watching.some((each) => each.startsWith('Ясная премьера выходит завтра')) &&
      started?.status === 'active',
    `было ${JSON.stringify(soon)}; стало ${JSON.stringify(begun)}`,
  )
  await press('Ясная премьера', 'Досмотрел')

  // ─ Сезон в «к просмотру» (Р-120): середина — только в «Записях», вышел
  // целиком — снова в «Выходит». Первая серия — десять и восемь дней назад.
  const [tenAgo, eightAgo] = await run(`[10, 8].map((ago) => {
    const d = new Date()
    d.setDate(d.getDate() - ago)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  })`)
  const seasons = [
    { id: 'out-4', title: 'Проба середины', ...base, status: 'planned', start: null, release: { date: tenAgo, weekly: true, count: 12 } },
    { id: 'out-5', title: 'Проба сезона', ...base, status: 'planned', start: null, release: { date: eightAgo, weekly: true, count: 2 } },
  ]
  await restore('season.json', { content: seasons })
  await go('/')
  const inBlock = await block('Выходит')
  await go('/content')
  await act(`byText('button.chip', 'к просмотру')?.click()`)
  await sleep(500)
  const listed = await act(`return [...document.querySelectorAll('.month-group li')].map((li) =>
    li.querySelector('.cycle__name').textContent.trim() + ': ' + (li.querySelector('.release-line')?.textContent.trim() ?? ''))`)
  check(
    'сезон в «к просмотру»: в середине в «Выходит» нет, а в «Записях» — сверху и со строкой; вышел — «сезон вышел целиком» — Р-120',
    inBlock.length === 1 &&
      inBlock[0].startsWith('Проба сезона сезон вышел целиком') &&
      listed[0]?.startsWith('Проба середины: новая серия ') &&
      listed.includes('Проба сезона: сезон вышел целиком'),
    `«Выходит»: ${JSON.stringify(inBlock)}; «Записи»: ${listed.join(', ')}`,
  )
  // Следующим сценариям они не нужны: «Выходит» и список у них свои.
  const later = new Date().toISOString()
  await restore('season-gone.json', { content: seasons.map((each) => ({ ...each, updatedAt: later, deleted: true })) })
}

/** Номер записи, внесённой в это время: разбор берёт день добавления из него. */
function ulidAt(ms, tail) {
  const digits = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let time = ''
  for (let rest = ms; time.length < 10; rest = Math.floor(rest / 32)) time = digits[rest % 32] + time
  return time + String(tail).padStart(16, '0')
}

/**
 * Разбор «к просмотру» (Р-112): две одинаковые и одна старая. Повтор — первым,
 * хотя старая в списке дольше; двойной тап убирает одну; «Вернуть» — с
 * прежними полями; «Жду» — правка без изменений; «Хватит» — назад к списку,
 * продолжается с оставшейся. Кнопки у короткой и длинной карточки — на месте.
 *
 * «Смотрю» после себя оставляет пустым.
 */
async function triageScenario() {
  const planned = (days, tail, over) => {
    const at = Date.now() - days * 86_400_000
    return {
      id: ulidAt(at, tail),
      updatedAt: new Date(at).toISOString(),
      type: 'film',
      start: null,
      end: null,
      status: 'planned',
      score: null,
      ...over,
    }
  }
  const twin = planned(30, 1, { title: 'Проба повтора', titleOrig: 'Repeat', comment: 'советовали' })
  const second = planned(20, 2, { title: 'проба повтора' })
  const old = planned(40, 3, {
    title: 'Проба давней записи с таким длинным названием, что на телефоне оно занимает несколько строк подряд',
    comment: 'Комментарий тоже длинный. '.repeat(12).trim(),
  })
  await restore('triage.json', { content: [twin, second, old] })

  const saved = (id) => stored('content', 'id', id)
  const same = (now, was) =>
    now !== null && JSON.stringify({ ...now, updatedAt: '' }, Object.keys(was).sort()) ===
      JSON.stringify({ ...was, updatedAt: '' }, Object.keys(was).sort()) &&
    Object.keys(now).length === Object.keys(was).length
  /** Что на экране разбора: счёт, название, строка о повторе, где кнопки. */
  const card = () =>
    act(`const root = document.querySelector('.triage')
      if (!root) return null
      const box = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(' ') }
      return {
        count: root.querySelector('.triage__count').textContent,
        title: root.querySelector('.cycle__name')?.textContent ?? null,
        repeat: root.querySelector('.triage__repeat')?.textContent ?? null,
        text: root.innerText.replace(/\\s+/g, ' '),
        places: [...root.querySelectorAll('.triage__answers button')].map(box).join(' | '),
        low: [...root.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().height < 44).length,
      }`)
  /** Тап по кнопке разбора; второй — через 120 мс в ту же точку. */
  const press = async (label, times = 1) => {
    await act(`const button = [...document.querySelectorAll('.triage button')]
        .find((el) => el.textContent.trim() === ${JSON.stringify(label)})
      if (!button) throw new Error(${JSON.stringify(`нет кнопки «${label}» в разборе`)})
      const box = button.getBoundingClientRect()
      const tap = () => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.click()
      tap()
      if (${times} === 1) return
      return new Promise((done) => setTimeout(() => done(tap()), 120))`)
    await sleep(700)
  }
  const opener = () => act(`return document.querySelector('.triage-open')?.textContent ?? null`)
  const openTriage = async () => {
    await act(`document.querySelector('.triage-open').click()`)
    await sleep(700)
  }

  await go('/content')
  await act(`byText('button.chip', 'к просмотру')?.click()`)
  await sleep(500)
  const offered = await opener()
  await openTriage()
  const first = await card()
  check(
    '«Разобрать список»: повтор — первым, со строкой «Уже есть», без вопроса — Р-112',
    offered === 'Разобрать список · 3' &&
      first?.count === '1 из 3' &&
      first.title === twin.title &&
      first.repeat === 'Уже есть: «проба повтора» — фильм, к просмотру' &&
      has(first.text, 'в списке с') &&
      has(first.text, 'советовали'),
    `«${offered}»; ${JSON.stringify(first)}`,
  )

  await press('Убрать', 2)
  const next = await card()
  const gone = await saved(twin.id)
  const others = [await saved(second.id), await saved(old.id)]
  check(
    'двойной тап «Убрать» убирает одну; дальше — кто дольше в списке, кнопки на том же месте — Р-112',
    gone === null &&
      others.every(Boolean) &&
      next?.title === old.title &&
      next.repeat === null &&
      next.places === first?.places &&
      next.low === 0,
    `кнопки были ${first?.places}, стали ${next?.places}; ${next?.count}, ниже 44 px: ${next?.low}`,
  )

  await press('Вернуть')
  const back = await card()
  const returned = await saved(twin.id)
  check(
    '«Вернуть» — карточка снова на экране, у записи прежние поля — Р-112',
    back?.title === twin.title && back.count === '1 из 3' && same(returned, twin) && returned.updatedAt > twin.updatedAt,
    `${back?.count} «${back?.title}»; ${JSON.stringify(returned)}`,
  )

  await press('Убрать')
  await press('Жду')
  const waited = await saved(old.id)
  const third = await card()
  await press('Хватит')
  const listed = await act(`return [...document.querySelectorAll('.month-group .cycle__name')].map((el) => el.textContent.trim())
    .filter((title) => /^проба (повтора|давней)/i.test(title))`)
  const rest = await opener()
  check(
    '«Жду» — правка без изменений; «Хватит» — в списке две, продолжится с оставшейся — Р-112',
    same(waited, old) &&
      waited.updatedAt > old.updatedAt &&
      third?.title === second.title &&
      listed.length === 2 &&
      (await card()) === null &&
      rest === 'Разобрать список · 1',
    `${listed.length} в списке; «${rest}»; третьей была «${third?.title}»`,
  )

  // ─ «Правка» — обычная форма; «Начал» и «Вернуть» после последней
  await openTriage()
  // И кнопка «Правка», и низ формы бывают под вкладками или за краем окна:
  // высота окна у нового Chrome меньше. Не тапом в точку, а самой кнопкой.
  await act(`byText('.triage button', 'Правка').click()`)
  await sleep(700)
  const form = await act(`return ${fieldOf('Название')}?.value ?? null`)
  await act(`byText('.triage form button', 'Отмена').click()`)
  await sleep(700)
  await press('Начал')
  const done = await card()
  const begun = await saved(second.id)
  await press('Вернуть')
  const undone = await saved(second.id)
  await press('Убрать')
  const end = await card()
  await press('К списку')
  check(
    '«Правка» открывает форму; «Начал» и «Вернуть» — прежние поля; кончились — «Список разобран» и сколько убрано — Р-112',
    form === second.title &&
      has(done?.text ?? '', 'Список разобран. Ничего не убрано') &&
      begun?.status === 'active' &&
      begun.start !== null &&
      same(undone, second) &&
      has(end?.text ?? '', 'Убрано: 1 запись') &&
      (await opener()) === null,
    `форма «${form}»; ${done?.text}; ${JSON.stringify(undone)}; ${end?.text}`,
  )
}

/**
 * Лупа в шапке «Контента» (Р-133) на 120 записях: находит прошлый год и «к
 * просмотру»; поле у верхнего края и после прокрутки, и когда список стал
 * коротким; «Закрыть» возвращает место, начатая форма цела; поправленная и
 * закрытая здесь карточка стоит на месте; начатая правка не пропадает.
 *
 * Записи после себя оставляет: стоит в своей части последним.
 */
async function searchScenario() {
  const year = new Date().getFullYear()
  const base = { updatedAt: new Date().toISOString(), type: 'film', end: null, status: 'done', score: 7 }
  const wanted = [
    { id: 'find-wish', ...base, title: 'Большой ёлочный бал', start: null, status: 'planned', score: null },
    { id: 'find-old', ...base, title: 'Ёлочный базар', start: `${year - 2}-11`, status: 'dropped' },
    { id: 'find-last', ...base, title: 'Ёлочный детектив', titleOrig: 'The Fir Case', start: `${year - 1}-05` },
    { id: 'find-now', ...base, type: 'series', title: 'Сосновый сериал', start: `${year}-01`, status: 'active', score: null },
  ]
  const rest = Array.from({ length: 117 }, (_, i) => ({
    ...base,
    id: `find-${i}`,
    title: `Проба поиска ${i}`,
    start: `${year}-01`,
  }))
  await restore('search.json', { content: [...wanted, ...rest] })

  const type = async (text) => {
    await act(`set(document.querySelector('.search-over .search'), ${JSON.stringify(text)})`)
    await sleep(400)
  }
  /** Что на экране поиска: строка, названия, где стоит поле. Null — поиска нет. */
  const seen = () =>
    act(`const root = document.querySelector('.search-over')
      if (!root) return null
      return {
        said: root.querySelector('[role="status"]').textContent,
        names: [...root.querySelectorAll('.cycle__name')].map((el) => el.textContent.trim()),
        labels: [...root.querySelectorAll('.cycle__cat')].map((el) => el.textContent.trim()),
        top: Math.round(root.querySelector('.search').getBoundingClientRect().top),
        y: Math.round(window.scrollY),
      }`)
  const short = (state) => JSON.stringify({ ...state, names: state?.names.slice(0, 4), labels: state?.labels.slice(0, 4) })
  const card = (title) => `[...document.querySelectorAll('.search-over li.cycle')]
    .find((el) => el.querySelector('.cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`
  const tap = (title, label) =>
    step(`;[...${card(title)}.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(label)}).click()`)
  const escape = async () => {
    for (const kind of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type: kind, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }
    await sleep(600)
  }

  await go('/feed')
  await go('/content')
  await run('window.scrollTo(0, 0)')
  const loupe = await act(`const button = document.querySelector('.search-open')
    const box = button.getBoundingClientRect()
    const head = document.querySelector('.screen-head h1').getBoundingClientRect()
    return {
      name: button.getAttribute('aria-label'), width: box.width, height: box.height,
      right: box.left >= head.right, row: box.top < head.bottom && box.bottom > head.top, seen: box.bottom <= innerHeight,
    }`)
  check(
    'лупа в шапке справа, 44 × 44, имя «Поиск» — Р-133',
    loupe?.name === 'Поиск' && loupe.width >= 44 && loupe.height >= 44 && loupe.right && loupe.row && loupe.seen,
    JSON.stringify(loupe),
  )

  // Фокус — в самом тапе, а не после: иначе iPhone не поднимет клавиатуру.
  const focused = await act(`document.querySelector('.search-open').click()
    return document.activeElement === document.querySelector('.search-over .search')`)
  await sleep(600)
  const empty = await seen()
  await type('  ЕЛОЧНЫЙ ')
  const all = await seen()
  check(
    'лупа с начала экрана: прошлые годы и «к просмотру» разом, начинающиеся — первыми — Р-133',
    focused === true &&
      empty?.names.length === 0 &&
      empty.said.startsWith('Ищет по всем записям') &&
      all?.names.join() === 'Ёлочный детектив,Ёлочный базар,Большой ёлочный бал' &&
      all.labels.join() === 'просмотрено,брошено,к просмотру' &&
      all.said === 'Нашлось: 3 записи',
    `фокус в тапе ${focused}; ${short(empty)}; ${short(all)}`,
  )
  await type('fir case')
  const orig = await seen()
  check('лупа находит и по оригинальному названию — Р-133', orig?.names.join() === 'Ёлочный детектив', short(orig))
  await escape()
  const closed = await seen()
  check(
    'Esc закрывает поиск, фокус — на лупе — Р-133',
    closed === null && (await run(`document.activeElement?.classList.contains('search-open')`)),
  )

  // ─ Экран под поиском: начатая форма, фильтр, раскрытая карточка, прокрутка
  await unfold('Записи')
  await click('button.chip', 'брошено')
  // «Всё» есть и среди типов, выше; нужен период.
  await step(`;[...document.querySelectorAll('button.chip')].filter((el) => el.textContent.trim() === 'Всё').at(-1).click()`)
  await step(`;[...document.querySelectorAll('.month-group .cycle__name')].find((el) => el.textContent.trim() === 'Ёлочный базар').click()`)
  await click('button', 'Добавить запись')
  await step(`set(document.querySelector('form input'), 'Набрано до поиска')`)
  await step('window.scrollTo(0, 500)')
  const before = await run('Math.round(window.scrollY)')
  await step(`document.querySelector('.search-open').click()`)
  await type('проба поиска')
  const top = await seen()
  await step('window.scrollTo(0, 5000)', 300)
  const deep = await seen()
  await type('проба поиска 11')
  const fewer = await seen()
  await step('window.scrollTo(0, 5000)', 300)
  const low = await seen()
  await type('такого нет')
  const none = await seen()
  check(
    'поле лупы у верхнего края после прокрутки; список стал короче или пуст — не прыгает — Р-133',
    top?.names.length === 117 &&
      top.y === 0 &&
      deep.y > 3000 &&
      deep.top >= 0 &&
      deep.top <= 12 &&
      // 11 и 110…116.
      fewer.names.length === 8 &&
      [fewer, low, none].every((each) => each.top === deep.top) &&
      none.said === 'Не нашлось: „такого нет“' &&
      none.names.length === 0,
    [top, deep, fewer, low, none].map(short).join('; '),
  )
  await step(`byText('.search-over__bar button', 'Закрыть').click()`)
  const after = await act(`return {
    y: Math.round(window.scrollY),
    title: document.querySelector('form input')?.value ?? null,
    // Такой же чип есть и в форме, она выше.
    chip: byText('.fold__head ~ .chips button.chip', 'брошено')?.getAttribute('aria-pressed') ?? null,
    open: document.querySelector('.month-group .entry__more') !== null,
  }`)
  check(
    '«Закрыть» возвращает место; начатая форма, фильтр и раскрытая карточка целы — Р-133',
    before === 500 &&
      after?.y === before &&
      after.title === 'Набрано до поиска' &&
      after.chip === 'true' &&
      after.open &&
      (await seen()) === null,
    `было ${before}; ${JSON.stringify(after)}`,
  )

  // ─ Правка и кнопки в найденной карточке
  await step(`document.querySelector('.search-open').click()`)
  await type('ёлочный')
  await tap('Ёлочный базар', 'Ёлочный базар')
  await tap('Ёлочный базар', 'Правка')
  await step(`set(document.querySelector('.search-over form input'), 'Зимний базар')`)
  await step(`byText('.search-over form button', 'Сохранить').click()`)
  const renamed = await seen()
  await tap('Большой ёлочный бал', 'Посмотрел')
  const watched = await seen()
  const watchedCard = await act(`return ${card('Большой ёлочный бал')}?.innerText ?? ''`)
  await tap('Большой ёлочный бал', 'Отменить')
  const undone = await stored('content', 'id', 'find-wish')
  const order = 'Ёлочный детектив,Зимний базар,Большой ёлочный бал'
  check(
    'поправил название, нажал «Посмотрел» — карточки поиска на месте, «Отменить» возвращает — Р-133',
    renamed?.names.join() === order &&
      (await stored('content', 'id', 'find-old'))?.title === 'Зимний базар' &&
      watched?.names.join() === order &&
      has(watchedCard, 'Отменить') &&
      undone?.status === 'planned' &&
      undone.start === null,
    `${short(renamed)}; ${short(watched)}; ${JSON.stringify(undone)}`,
  )

  // «Правку» открыли и закрыли — строка «Отменить» и ряд оценок остаются (Р-134).
  await type('сосновый')
  await tap('Сосновый сериал', 'Досмотрел')
  await tap('Сосновый сериал', 'Сосновый сериал')
  await tap('Сосновый сериал', 'Правка')
  const form = await run(`document.querySelector('.search-over form') !== null`)
  await step(`byText('.search-over form button', 'Отмена').click()`)
  const closedCard = await act(`const card = ${card('Сосновый сериал')}
    return { undo: card?.querySelector('.after-tap .mark')?.textContent ?? '', scores: card?.querySelector('.score-row') !== null }`)
  await tap('Сосновый сериал', 'Отменить')
  const again = await stored('content', 'id', 'find-now')
  check(
    'найденная: «Досмотрел», открыл и закрыл «Правку» — «Отменить» и ряд оценок на месте — Р-134',
    form === true && closedCard?.undo === 'Отменить' && closedCard.scores && again?.status === 'active' && again.end === null,
    `форма ${form}; ${JSON.stringify(closedCard)}; ${JSON.stringify(again)}`,
  )
  await type('ёлочный')

  await tap('Ёлочный детектив', 'Ёлочный детектив')
  await tap('Ёлочный детектив', 'Правка')
  await step(`set(document.querySelector('.search-over form input'), 'Не записано')`)
  await type('зимний')
  const other = await seen()
  const draft = await run(`document.querySelector('.search-over form input')?.value ?? null`)
  await escape()
  const question = await asked()
  await escape()
  const stayed = { asked: await asked(), open: (await seen()) !== null }
  await step(`byText('.search-over__bar button', 'Закрыть').click()`)
  await answer('Уйти без сохранения')
  check(
    'набранное в найденной карточке не пропадает от другого запроса, а «Закрыть» и Esc спрашивают — Р-133',
    other?.names.join() === 'Зимний базар' &&
      other.said === 'Нашлось: 1 запись' &&
      draft === 'Не записано' &&
      question === true &&
      stayed.asked === false &&
      stayed.open === true &&
      (await seen()) === null &&
      (await run(`document.querySelector('form input')?.value`)) === 'Набрано до поиска',
    `${short(other)}; в форме «${draft}»; вопрос ${question}; ${JSON.stringify(stayed)}`,
  )
}

// ─ Набранное и «Назад» (Р-125): общее для `unsavedScenario` и `unsavedCyclesScenario`

const back = async () => {
  await run('history.back()')
  await sleep(600)
}
const asked = () => run(`document.querySelector('dialog.leave[open]') !== null`)
const answer = async (label) => {
  await act(`byText('dialog.leave button', ${JSON.stringify(label)})?.click()`)
  await sleep(600)
}
const hash = () => run('location.hash')
/** Шаг и пауза: перерисовка и защита от второго тапа (Р-104). */
const step = async (body, ms = 600) => {
  await act(body)
  await sleep(ms)
}
const click = (tag, label) => step(`byText(${JSON.stringify(tag)}, ${JSON.stringify(label)}).click()`)

/**
 * Одна форма: набрать, «Назад» — вопрос, «Остаться» — всё на месте;
 * записать, «Назад» — без вопроса и на прежний экран, ровно один.
 * `field` — выражение поля, `text` — что в него набрать.
 */
const guards = async (name, at, { open, field, text, more = '', save }) => {
  await go('/feed')
  await go(at)
  await open?.()
  await step(`${more}
    set(${field}, ${JSON.stringify(text)})`)
  await back()
  const question = await asked()
  await answer('Остаться')
  const stayed = { hash: await hash(), text: await run(`${field}?.value ?? null`), asked: await asked() }
  await save()
  await sleep(300)
  await back()
  const after = { asked: await asked(), hash: await hash() }
  check(
    `${name}: «Назад» спрашивает, «Остаться» — набранное на месте, записано — уходит молча — Р-125`,
    question === true &&
      stayed.hash === `#${at}` &&
      stayed.text === text &&
      stayed.asked === false &&
      after.asked === false &&
      after.hash === '#/feed',
    `вопрос ${question}; ${JSON.stringify(stayed)}; после записи ${JSON.stringify(after)}`,
  )
}

/**
 * Набранное не пропадает от «Назад» (Р-125): каждая форма «Контента» и
 * «Здоровья» спрашивает, пока не записано, и молчит после записи; вкладка,
 * заголовок блока и соседняя строка — так же; «Похожие» с одним названием
 * и удаление болезни не спрашивают.
 */
async function unsavedScenario() {
  const yesterday = localDay(new Date(Date.now() - 86_400_000))
  const nextYear = new Date().getFullYear() + 1

  // ─ «Контент»
  await guards('новая запись', '/content', {
    open: () => click('button', 'Добавить запись'),
    field: fieldOf('Комментарий'),
    text: 'пара слов',
    more: `set(${fieldOf('Название')}, 'Проба набранного')`,
    save: () => click('form button', 'Добавить'),
  })
  const edit = () => click('.cycle--focus button', 'Правка')
  await guards('правка записи', '/content?open=typed-wish', {
    open: edit,
    field: fieldOf('Комментарий'),
    text: 'ждём',
    save: () => click('form button', 'Сохранить'),
  })
  await guards('правка в разборе', '/content', {
    open: async () => {
      await click('button.chip', 'к просмотру')
      await step(`document.querySelector('.triage-open').click()`)
      await click('.triage button', 'Правка')
    },
    field: fieldOf('Комментарий'),
    text: 'ещё жду',
    save: () => click('.triage form button', 'Сохранить'),
  })
  const releasing = () => click('.cycle--focus button', 'Когда выходит')
  await guards('дата выхода', '/content?open=typed-wish', {
    open: releasing,
    field: `document.querySelector('.release input[type=date]')`,
    text: `${nextYear}-04-12`,
    save: () => click('.release button', 'Записать дату'),
  })
  await guards('число серий', '/content?open=typed-weekly', {
    open: releasing,
    field: `document.querySelector('.release input[inputmode="numeric"]')`,
    text: '12',
    save: () => click('.release button', 'Записать'),
  })

  // ─ «Здоровье»
  await guards('новая болезнь', '/health', {
    open: () => click('button', 'Завести эпизод'),
    field: fieldOf('Что за эпизод'),
    text: 'Проба болезни',
    save: () => click('form button', 'Завести'),
  })
  await guards('правка болезни', '/episode/seed-ill', {
    field: fieldOf('Заметка'),
    text: 'прошло само',
    save: () => click('form button', 'Сохранить'),
  })
  await guards('новый симптом', '/episode/seed-ill', {
    field: `document.querySelector('input[placeholder="новый симптом"]')`,
    text: 'озноб',
    // Добавленный симптом — уже правка болезни: её тоже надо записать.
    save: async () => {
      await click('form button', 'Добавить')
      await click('form button', 'Сохранить')
    },
  })
  /** Строка ввода измерения; правка — форма внутри таблицы. */
  const measureRow = `[...document.querySelectorAll('form.row')].find((el) => el.querySelector('.price-input'))`
  await guards('измерение за вчера', '/health', {
    field: `${measureRow}?.querySelector('.price-input')`,
    text: '77,3',
    more: `set(${measureRow}.querySelector('input[type=date]'), '${yesterday}')`,
    // Не с «(» или «[»: шаг склеился бы с концом помощников.
    save: () => step(`const form = ${measureRow}
      form.querySelector('button[type=submit]').click()`),
  })
  const tapRow = (note) =>
    step(`const row = [...document.querySelectorAll('tr.tap')].find((el) => el.textContent.trim() === ${JSON.stringify(note)})
      if (!row) throw new Error(${JSON.stringify(`нет строки «${note}»`)})
      row.click()`)
  const rowNote = `document.querySelector('.stats form textarea')`
  await guards('правка измерения', '/health', {
    open: () => tapRow('утром'),
    field: `document.querySelector('.stats form .price-input')`,
    text: '80,1',
    save: () => click('.stats form button', 'Сохранить'),
  })
  await guards('своя метрика', '/health', {
    open: () => click('button.chip', '+ своя'),
    field: `document.querySelector('input[aria-label="Название своей метрики"]')`,
    text: 'пульс',
    save: () => click('form button', 'Выбрать'),
  })
  const kind = `document.querySelector('input[placeholder="бег, зал, растяжка"]')`
  await guards('новая тренировка', '/health', {
    open: () => click('button', 'Записать тренировку'),
    field: kind,
    text: 'зал',
    save: () => step(`${kind}.closest('form').querySelector('button[type=submit]').click()`),
  })
  await guards('правка тренировки', '/health', {
    open: async () => {
      await unfold('Последние записи')
      await tapRow('полегче')
    },
    field: `document.querySelector('.stats form input[placeholder="мин"]')`,
    text: '50',
    save: () => click('.stats form button', 'Сохранить'),
  })

  // ─ «Похожие уже есть»: одно название — без вопроса, с комментарием — вопрос
  const similar = async (comment) => {
    await go('/feed')
    await go('/content')
    await click('button', 'Добавить запись')
    await step(`set(${fieldOf('Название')}, 'проба премьеры')
      ${comment === null ? '' : `set(${fieldOf('Комментарий')}, ${JSON.stringify(comment)})`}`)
    await step(`document.querySelector('.similar__item').click()`)
  }
  const opened = async () => ({
    asked: await asked(),
    hash: await hash(),
    form: await run(`document.querySelector('.similar') !== null`),
    focus: await run(`document.querySelector('.cycle--focus .cycle__name')?.textContent.trim() ?? null`),
  })
  const isWish = (seen) =>
    seen.asked === false && seen.hash === '#/content?open=typed-wish' && !seen.form && seen.focus === 'Проба премьеры'
  await similar(null)
  const byTitle = await opened()
  check('«Похожие» с одним названием — открывают ту запись без вопроса — Р-125', isWish(byTitle), JSON.stringify(byTitle))

  await similar('не терять')
  const similarAsked = await asked()
  await answer('Остаться')
  const comment = { hash: await hash(), text: await run(`${fieldOf('Комментарий')}?.value ?? null`) }
  await step(`document.querySelector('.similar__item').click()`)
  await answer('Уйти без сохранения')
  const byComment = await opened()
  check(
    '«Похожие» с комментарием — вопрос; «Остаться» — комментарий цел, «Уйти» — открыта та запись — Р-125',
    similarAsked === true && comment.hash === '#/content' && comment.text === 'не терять' && isWish(byComment),
    `вопрос ${similarAsked}; ${JSON.stringify(comment)}; ${JSON.stringify(byComment)}`,
  )

  // ─ Вкладка внизу
  await go('/content')
  await click('button', 'Добавить запись')
  await step(`set(${fieldOf('Комментарий')}, 'пара слов')`)
  await click('.tab', 'Сейчас')
  const tabAsked = await asked()
  await answer('Остаться')
  const tabStayed = { hash: await hash(), text: await run(`${fieldOf('Комментарий')}?.value ?? null`) }
  await click('.tab', 'Сейчас')
  await answer('Уйти без сохранения')
  const tabLeft = await hash()
  check(
    'вкладка внизу спрашивает так же; «Уйти» — открыта она — Р-125',
    tabAsked === true && tabStayed.hash === '#/content' && tabStayed.text === 'пара слов' && tabLeft === '#/',
    `вопрос ${tabAsked}; ${JSON.stringify(tabStayed)}; потом ${tabLeft}`,
  )

  // ─ Соседняя строка закрывает правку, не меняя адреса
  const neighbour = async (name, from, to) => {
    await go('/feed')
    await go('/health')
    await unfold('Последние записи')
    await tapRow(from)
    await step(`set(${rowNote}, 'начатая заметка')`)
    await tapRow(to)
    const question = await asked()
    await answer('Остаться')
    const kept = await run(`${rowNote}?.value ?? null`)
    await tapRow(to)
    await answer('Уйти без сохранения')
    const other = await run(`${rowNote}?.value ?? null`)
    check(
      `${name}: тап по другой при начатой правке — вопрос, «Остаться» — цела, «Уйти» — открыта другая — Р-125`,
      question === true && kept === 'начатая заметка' && other === to,
      `вопрос ${question}; осталось «${kept}»; открыта «${other}»`,
    )
    await click('.stats form button', 'Отмена')
  }
  await neighbour('измерение', 'утром', 'вечером')
  await neighbour('тренировка', 'полегче', 'под дождём')

  await tapRow('утром')
  await step(`set(${rowNote}, 'начатая заметка')`)
  await click('button.chip', 'Давление')
  const metricAsked = await asked()
  await answer('Остаться')
  const metricKept = await run(`${rowNote}?.value ?? null`)
  await click('.fold__btn', 'Измерения')
  const foldAsked = await asked()
  await answer('Остаться')
  await click('button.chip', 'Давление')
  await answer('Уйти без сохранения')
  const pressure = await run(`document.querySelector('input[placeholder="низ"]') !== null && ${rowNote} === null`)
  check(
    'чип другой метрики и заголовок блока при начатой правке — вопрос; «Уйти» — другая метрика — Р-125',
    metricAsked === true && metricKept === 'начатая заметка' && foldAsked === true && pressure === true,
    `чип ${metricAsked}, «${metricKept}»; заголовок ${foldAsked}; давление открыто ${pressure}`,
  )

  // Набрано в строке ввода, а не в закрываемой правке: спрашивать не о чем.
  await go('/health?open=typed-weight')
  await step(`set(${measureRow}.querySelector('.price-input'), '70')`)
  await tapRow('вечером')
  const quiet = { asked: await asked(), open: await run(`${rowNote}?.value ?? null`) }
  check(
    'правка не тронута, начато соседнее поле — другая строка открывается без вопроса — Р-125',
    quiet.asked === false && quiet.open === 'вечером',
    JSON.stringify(quiet),
  )
  await step(`set(${measureRow}.querySelector('.price-input'), '')`)

  // ─ Удаление болезни вместе с набранным
  await go('/episode/seed-ill')
  await step(`set(${fieldOf('Заметка')}, 'уже не нужна')`)
  await confirmed(`byText('button', 'Удалить')?.click()`)
  const deleted = { asked: await asked(), hash: await hash(), episode: await stored('episodes', 'id', 'seed-ill') }
  check(
    'болезнь удалена вместе с набранным — без вопроса, открыто «Здоровье» — Р-125',
    deleted.asked === false && deleted.hash === '#/health' && deleted.episode === null,
    JSON.stringify(deleted),
  )
}

/**
 * Второе окно — вкладка того же браузера: база одна, и правка из неё доходит
 * до первой так же, как у человека. `there` выполняет шаги во второй вкладке
 * теми же помощниками: они говорят с той, чей сейчас `socket`.
 */
async function openSecond() {
  const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
  const tab = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json())
  const first = socket
  await connect(tab.webSocketDebuggerUrl)
  const second = socket
  socket = first

  const there = async (work) => {
    socket = second
    try {
      return await work()
    } finally {
      socket = first
    }
  }
  await there(async () => {
    await send('Runtime.enable')
    await send('Page.enable')
    await send('Page.navigate', { url: APP })
    await sleep(1000)
  })
  return {
    there,
    close: async () => {
      second.close()
      await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`)
      await send('Page.bringToFront')
    },
  }
}

/**
 * Одну запись правят в двух окнах (Р-128): целы обе правки, о том же поле
 * сказано, удалённая не возвращается сама, а набранное не пропадает.
 */
async function twoWindowsScenario() {
  const { there, close } = await openSecond()

  /** Строка «Здоровья» по её заметке: у записи две строки, заметка — вторая. */
  const row = (note) => `[...document.querySelectorAll('tr.tap')].find((el) => el.textContent.trim() === ${JSON.stringify(note)})`
  const openRow = (note) => step(`const row = ${row(note)}
    if (!row) throw new Error(${JSON.stringify(`нет строки «${note}»`)})
    row.click()`)
  const removeRow = (note) => confirmed(`const row = ${row(note)}
    row.previousElementSibling.querySelector('button').click()`)
  const health = async (chip) => {
    await go('/feed')
    await go('/health')
    await unfold('Последние записи')
    if (chip) await click('button.chip', chip)
  }
  const note = `document.querySelector('.stats form textarea')`
  const number = (hint) => `document.querySelector('.stats form input[placeholder="${hint}"]')`
  const type = (field, text) => step(`set(${field}, ${JSON.stringify(text)})`, 200)
  const save = () => click('.stats form button', 'Сохранить')
  const formOpen = () => run(`document.querySelector('.stats form') !== null`)
  /** Ответ формы на «Сохранить» (`EditedNote` ядра). */
  const said = () => run(`document.querySelector('form [role="alert"] p')?.textContent ?? ''`)
  const byId = (store, id) => stored(store, 'id', id)

  // ─ Измерение и тренировка: там — число, здесь — заметка
  await health('Вес')
  await openRow('вес в двух окнах')
  await type(note, 'заметка отсюда')
  await there(async () => {
    await health('Вес')
    await openRow('вес в двух окнах')
    await type(number('кг'), '92,5')
    await save()
  })
  await save()
  const weight = await byId('measures', 'two-weight')
  check(
    'измерение в двух окнах: там число, здесь заметка — в базе оба, форма закрыта — Р-128',
    weight?.value === 92.5 && weight.note === 'заметка отсюда' && !(await formOpen()),
    JSON.stringify(weight),
  )

  await openRow('заметка отсюда')
  await save()
  const again = await byId('measures', 'two-weight')
  check('сохранили без правки — время записи прежнее — Р-128', again?.updatedAt === weight?.updatedAt, `${weight?.updatedAt} → ${again?.updatedAt}`)

  await openRow('бег в двух окнах')
  await type(note, 'пробежка отсюда')
  await there(async () => {
    await openRow('бег в двух окнах')
    await type(number('мин'), '55')
    await save()
  })
  await save()
  const session = await byId('sessions', 'two-session')
  check(
    'тренировка в двух окнах: там минуты, здесь заметка — в базе оба — Р-128',
    session?.durationMin === 55 && session.note === 'пробежка отсюда' && session.activity === 'seed-run',
    JSON.stringify(session),
  )

  // ─ Одно и то же и там и тут; давление — оба числа вместе
  await click('button.chip', 'Давление')
  await openRow('давление в двух окнах')
  await type(number('низ'), '85')
  await there(async () => {
    await click('button.chip', 'Давление')
    await openRow('давление в двух окнах')
    await type(number('верх'), '140')
    await save()
  })
  await save()
  const pressure = await byId('measures', 'two-pressure')
  const told = await said()
  await click('.tab', 'Лента')
  const leaving = { asked: await asked(), hash: await hash() }
  check(
    'давление: там верхнее, здесь нижнее — оба числа отсюда, форма говорит и «несохранённого» не держит — Р-128',
    pressure?.value === 120 &&
      pressure.value2 === 85 &&
      has(told, 'Записано.') &&
      has(told, 'давление') &&
      leaving.asked === false &&
      leaving.hash === '#/feed',
    `${JSON.stringify(pressure)}; «${told}»; ${JSON.stringify(leaving)}`,
  )

  // ─ Удалили там: не воскресает, набранное на месте; «вернуть» — с правкой
  await health('Вес')
  await openRow('вес удалят')
  await type(note, 'не терять вес')
  await there(async () => {
    await health('Вес')
    await removeRow('вес удалят')
  })
  await sleep(400)
  await save()
  const lost = { text: await run(`${note}?.value ?? null`), said: await said(), record: await byId('measures', 'two-weight-gone') }
  await click('form button', 'Вернуть с моей правкой')
  const revived = await byId('measures', 'two-weight-gone')
  check(
    'измерение удалили в другом окне: «Сохранить» не воскрешает и говорит, набранное на месте; «Вернуть» — с правкой — Р-128',
    lost.text === 'не терять вес' &&
      has(lost.said, 'удалили') &&
      lost.record === null &&
      revived?.note === 'не терять вес' &&
      revived.value === 91 &&
      !(await formOpen()),
    `${JSON.stringify(lost)}; потом ${JSON.stringify(revived)}`,
  )

  const kinds = async () => (await storedAll('tags')).length
  const kindsBefore = await kinds()
  await openRow('бег удалят')
  await type(note, 'не терять бег')
  await type(`document.querySelector('.stats form input[placeholder="бег, зал, растяжка"]')`, 'вид удалённой')
  await there(() => removeRow('бег удалят'))
  await sleep(400)
  await save()
  const lostRun = { text: await run(`${note}?.value ?? null`), said: await said() }
  await click('form button', 'Оставить удалённой')
  const leftRun = { record: await byId('sessions', 'two-session-gone'), form: await formOpen(), kinds: await kinds() }
  check(
    'тренировку удалили в другом окне: сказано, набранное на месте, нового вида нет; «Оставить удалённой» — её нет — Р-128',
    lostRun.text === 'не терять бег' &&
      has(lostRun.said, 'удалили') &&
      leftRun.record === null &&
      leftRun.form === false &&
      leftRun.kinds === kindsBefore,
    `${JSON.stringify(lostRun)}; ${JSON.stringify(leftRun)}, видов было ${kindsBefore}`,
  )

  // ─ Эпизод и позиция: экран на одной записи
  await go('/episode/two-ill')
  await type(fieldOf('Заметка'), 'не терять болезнь')
  await there(async () => {
    await go('/episode/two-ill')
    await confirmed(`byText('button', 'Удалить').click()`)
  })
  await sleep(400)
  await click('form button', 'Сохранить')
  const lostIll = {
    text: await run(`${fieldOf('Заметка')}?.value ?? null`),
    said: await said(),
    record: await byId('episodes', 'two-ill'),
  }
  await click('form button', 'Оставить удалённой')
  const leftIll = await screen()
  check(
    'эпизод удалили в другом окне: набранное на месте, сказано, не воскрес; «Оставить» — «не найден» — Р-128',
    lostIll.text === 'не терять болезнь' &&
      has(lostIll.said, 'удалили') &&
      lostIll.record === null &&
      has(leftIll, 'Эпизод не найден'),
    JSON.stringify(lostIll),
  )

  await go('/cycle/two-item')
  await type(fieldOf('Название'), 'Не терять позицию')
  await type(fieldOf('Категория'), 'Категория удалённой')
  await there(async () => {
    await go('/cycle/two-item')
    await confirmed(`byText('button', 'Удалить').click()`)
  })
  await sleep(400)
  await click('form button', 'Сохранить')
  const isCreated = async () => (await stored('categories', 'name', 'Категория удалённой')) !== null
  const lostItem = {
    text: await run(`${fieldOf('Название')}?.value ?? null`),
    said: await said(),
    record: await byId('items', 'two-item'),
    category: await isCreated(),
  }
  await click('form button', 'Вернуть с моей правкой')
  const backItem = { record: await byId('items', 'two-item'), category: await isCreated(), text: await screen() }
  check(
    'позицию удалили в другом окне: набранное на месте, сказано, категория не заведена; «Вернуть» — с правкой и категорией — Р-128',
    lostItem.text === 'Не терять позицию' &&
      has(lostItem.said, 'удалили') &&
      lostItem.record === null &&
      lostItem.category === false &&
      backItem.record?.name === 'Не терять позицию' &&
      backItem.record.cat === 'Категория удалённой' &&
      backItem.category === true &&
      has(backItem.text, 'Отметить'),
    `${JSON.stringify(lostItem)}; потом ${JSON.stringify({ ...backItem, text: undefined })}`,
  )

  // ─ Цена и оценка: чужое поле цело
  const price = `document.querySelector('.stats .price-input')`
  await go('/cycle/two-priced')
  await step(`document.querySelector('button[aria-label^="Цена отметки"]').click()`)
  await type(price, '650')
  await there(async () => {
    await go('/cycle/two-priced')
    await step(`document.querySelector('button[aria-label^="Дата отметки"]').click()`)
    await step(`set(document.querySelector('.stats form input[type=date]'), '2026-03-20')
      byText('.stats form button', 'Сохранить').click()`)
  })
  await step(`blur(${price})`)
  const mark = await byId('cycleEvents', 'two-mark')
  // Поле открыли и не тронули, а цену там поменяли: уход с поля прежнюю не возвращает.
  await step(`document.querySelector('button[aria-label^="Цена отметки"]').click()`)
  await there(async () => {
    await step(`document.querySelector('button[aria-label^="Цена отметки"]').click()`)
    await step(`set(${price}, '700')
      blur(${price})`)
  })
  await step(`blur(${price})`)
  const untouched = await byId('cycleEvents', 'two-mark')
  check(
    'отметка в двух окнах: там дата, здесь цена — в базе обе; нетронутое поле чужую цену не возвращает — Р-128',
    mark?.price === 650 && mark.date === '2026-03-20' && untouched?.price === 700,
    `${JSON.stringify(mark)}; потом цена ${untouched?.price}`,
  )

  await go('/content')
  await unfold('Без оценки')
  await there(async () => {
    await go('/content?open=two-film')
    await click('.cycle--focus button', 'Правка')
    await type(fieldOf('Комментарий'), 'комментарий оттуда')
    await click('form button', 'Сохранить')
  })
  await step(`const card = [...document.querySelectorAll('.cycle')]
      .find((el) => el.querySelector('.score-row') && el.textContent.includes('Фильм в двух окнах'))
    const eight = [...card.querySelectorAll('.score-row__btn')].find((el) => el.textContent === '8')
    eight.click()`)
  const rated = await byId('content', 'two-film')
  check(
    'запись в двух окнах: там комментарий, здесь оценка — в базе оба — Р-128',
    rated?.score === 8 && rated.comment === 'комментарий оттуда',
    JSON.stringify(rated),
  )

  await go('/content?open=two-film')
  await click('.cycle--focus button', 'Правка')
  await type(fieldOf('Комментарий'), 'не терять отзыв')
  await there(async () => {
    await go('/feed')
    await go('/content?open=two-film')
    await confirmed(`byText('.cycle--focus button', 'Удалить').click()`)
  })
  await sleep(400)
  await click('form button', 'Сохранить')
  const lostFilm = {
    text: await run(`${fieldOf('Комментарий')}?.value ?? null`),
    said: await said(),
    record: await byId('content', 'two-film'),
  }
  await click('form button', 'Оставить удалённой')
  const leftFilm = await run(`document.querySelector('form textarea') === null`)
  check(
    'запись контента удалили в другом окне: «Правка» стоит, набранное на месте, сказано, не воскресла — Р-128',
    lostFilm.text === 'не терять отзыв' && has(lostFilm.said, 'удалили') && lostFilm.record === null && leftFilm === true,
    `${JSON.stringify(lostFilm)}; форма закрыта ${leftFilm}`,
  )

  await close()
}

/**
 * То же в циклах и названиях, и поля, которые пишутся по уходу с них (Р-126):
 * верное «Назад» записывает и уходит без вопроса, непонятое остаётся в поле
 * с замечанием и спрашивает.
 */
async function unsavedCyclesScenario() {
  // Без окна уход с поля сам не случается, и верная цена от «Назад» не записалась бы.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const nextYear = new Date().getFullYear() + 1

  /** Набрать, стоя в поле. */
  const type = (field, text) => step(`const typed = ${field}
    typed.focus()
    set(typed, ${JSON.stringify(text)})`)
  const leaveField = () => step(`document.activeElement.blur()`)
  /** Поле: что в нём и что сказано под ним. Не с «(» или «[»: шаг склеился бы с концом помощников. */
  const seen = (field) => act(`const el = ${field}
    if (!el) return null
    return { text: el.value, note: el.parentElement.querySelector('.field__error')?.textContent ?? '' }`)

  // ─ Формы с кнопкой
  await guards('новая позиция', '/', {
    open: () => click('button', 'Добавить позицию'),
    field: fieldOf('Название'),
    text: 'Проба заведённая',
    more: `set(${fieldOf('Категория')}, 'Дом')
      set(${fieldOf('Группа')}, 'Своя')`,
    // Открытая снова помнит категорию и группу: не тронута — спрашивать не о чем.
    save: async () => {
      await click('form button', 'Добавить')
      await click('button', 'Добавить позицию')
    },
  })
  await guards('правка позиции', '/cycle/draft-1', {
    field: fieldOf('Название'),
    text: 'Проба записанная',
    save: () => click('form button', 'Сохранить'),
  })
  const markPrice = `[...document.querySelectorAll('section')]
    .find((el) => el.querySelector('h2')?.textContent === 'Отметка задним числом')?.querySelector('.price-input')`
  await guards('отметка задним числом', '/cycle/draft-1', {
    field: markPrice,
    text: '300',
    more: `set([...document.querySelectorAll('section')]
      .find((el) => el.querySelector('h2')?.textContent === 'Отметка задним числом').querySelector('input[type=date]'), '2026-03-10')`,
    save: () => click('button', 'Добавить'),
  })
  const openDate = (day) => step(`document.querySelector('[aria-label="Дата отметки ${day}"]').click()`)
  const markDate = `document.querySelector('input[aria-label^="Новая дата отметки"]')`
  await guards('дата отметки', '/cycle/draft-1', {
    open: () => openDate('10.01.2026'),
    field: markDate,
    text: '2026-01-12',
    save: () => click('form button', 'Сохранить'),
  })
  await guards('«Отложить» до даты', '/cycle/draft-1', {
    open: () => click('button', 'Отложить'),
    field: `document.querySelector('.pause input[type=date]')`,
    text: `${nextYear}-06-01`,
    save: () => step(`document.querySelector('.pause form button').click()`),
  })
  const newCategory = `document.querySelector('input[placeholder="Новая категория"]')`
  await guards('новая категория', '/settings', {
    open: () => unfold('Категории и названия'),
    field: newCategory,
    text: 'Проба категории',
    save: () => step(`${newCategory}.closest('form').querySelector('button').click()`),
  })

  // ─ Цена отметки
  const priceOf = async (id) => (await stored('cycleEvents', 'id', id))?.price
  const cell = `document.querySelector('.stats .price-input')`
  const openPrice = () => step(`document.querySelector('[aria-label="Цена отметки 10.02.2026"]').click()`)
  await go('/feed')
  await go('/cycle/draft-1')
  await openPrice()
  await type(cell, '1500 с чаевыми')
  await leaveField()
  const refused = await seen(cell)
  const untouched = await priceOf('draft-mark-2')
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 2, mobile: true })
  await sleep(400)
  const wide = await run(`document.documentElement.scrollWidth - 320`)
  const outside = await act(`return [...document.querySelectorAll('#root *')]
    .filter((el) => el.getBoundingClientRect().right > 320)
    .map((el) => el.tagName.toLowerCase() + '.' + el.className + ' ' + Math.round(el.getBoundingClientRect().left) + '…' + Math.round(el.getBoundingClientRect().right))
    .join(', ')`)
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(400)
  check(
    'непонятая цена отметки: поле открыто, сказано почему, в базе прежняя — Р-126',
    refused?.text === '1500 с чаевыми' && has(refused.note, 'Цена — число') && untouched === 1200,
    `${JSON.stringify(refused)}; в базе ${untouched}`,
  )
  check('замечание под ценой не даёт прокрутки вбок на 320 px — Р-126', wide <= 0, `лишних ${wide} px; за краем: ${outside || 'ничего'}`)

  // Дата той же отметки встала бы на место строки вместе с набранной ценой.
  await openDate('10.02.2026')
  const rowAsked = await asked()
  await answer('Остаться')
  const rowKept = await seen(cell)
  await back()
  const priceAsked = await asked()
  await answer('Остаться')
  const priceKept = await seen(cell)
  await back()
  await answer('Уйти без сохранения')
  const priceLeft = { hash: await hash(), price: await priceOf('draft-mark-2') }
  check(
    'непонятая цена: «Назад» и тап по дате этой отметки спрашивают, «Остаться» — текст цел, «Уйти» — цена прежняя — Р-126',
    rowAsked === true &&
      rowKept?.text === '1500 с чаевыми' &&
      priceAsked === true &&
      priceKept?.text === '1500 с чаевыми' &&
      priceLeft.hash === '#/feed' &&
      priceLeft.price === 1200,
    `дата: ${rowAsked}, ${JSON.stringify(rowKept)}; «Назад»: ${priceAsked}, ${JSON.stringify(priceKept)}; ${JSON.stringify(priceLeft)}`,
  )

  /** Верное значение и сразу «Назад»: записалось само, экран сменился без ответа. */
  const passes = async (name, at, open, field, text, read, expected) => {
    await go('/feed')
    await go(at)
    await open()
    await type(field, text)
    await back()
    const after = { asked: await asked(), hash: await hash(), value: await read() }
    check(
      `${name} и сразу «Назад» — записано, ушли без ответа на вопрос — Р-126`,
      after.asked === false && after.hash === '#/feed' && after.value === expected,
      JSON.stringify(after),
    )
  }
  await passes('цена отметки', '/cycle/draft-1', openPrice, cell, '1500', () => priceOf('draft-mark-2'), 1500)

  // ─ Дата другой отметки закрывает начатую
  await go('/cycle/draft-1')
  await openDate('12.01.2026')
  await step(`set(${markDate}, '2026-01-20')`)
  await openDate('10.02.2026')
  const dateAsked = await asked()
  await answer('Остаться')
  const dateKept = await run(`${markDate}?.value`)
  await openDate('10.02.2026')
  await answer('Уйти без сохранения')
  const dateOther = await run(`${markDate}?.value`)
  // Набрано ниже, в другом поле: оно остаётся, спрашивать не о чем.
  await step(`set(${markPrice}, '50')`)
  await openDate('12.01.2026')
  const dateQuiet = { asked: await asked(), date: await run(`${markDate}?.value`) }
  await step(`set(${markPrice}, '')`)
  check(
    'дата другой отметки при начатой — вопрос, «Остаться» — цела, «Уйти» — открыта другая; не начата — без вопроса — Р-126',
    dateAsked === true &&
      dateKept === '2026-01-20' &&
      dateOther === '2026-02-10' &&
      dateQuiet.asked === false &&
      dateQuiet.date === '2026-01-12',
    `вопрос ${dateAsked}, ${dateKept}; потом ${dateOther}; ${JSON.stringify(dateQuiet)}`,
  )

  // ─ Быстрая кнопка
  const card = async () => (await stored('templates', 'id', 'seed-quick')) ?? {}
  const quickPrice = `document.querySelector('.quick__card:not(.category) .price-input')`
  const openQuick = () => unfold('Быстрые кнопки')
  await go('/feed')
  await go('/settings')
  await openQuick()
  await type(quickPrice, 'семьсот')
  await leaveField()
  const quickRefused = await seen(quickPrice)
  await back()
  const quickAsked = await asked()
  await answer('Остаться')
  const quickKept = await seen(quickPrice)
  // Та же цена другой записью: поле возвращает записанный вид.
  await type(quickPrice, '7 00')
  await leaveField()
  const quickSame = await seen(quickPrice)
  await back()
  const quickAfter = { asked: await asked(), hash: await hash(), price: (await card()).preset?.marks?.[0]?.price }
  check(
    'цена в быстрой кнопке: непонятая — замечание и вопрос; та же другой записью — без вопроса — Р-126',
    has(quickRefused?.note ?? '', 'Цена — число') &&
      quickAsked === true &&
      quickKept?.text === 'семьсот' &&
      quickSame?.text === '700' &&
      quickSame.note === '' &&
      quickAfter.asked === false &&
      quickAfter.hash === '#/feed' &&
      quickAfter.price === 700,
    `${JSON.stringify(quickRefused)}; вопрос ${quickAsked}, ${JSON.stringify(quickKept)}; ${JSON.stringify(quickSame)}; ${JSON.stringify(quickAfter)}`,
  )
  await passes('цена в быстрой кнопке', '/settings', openQuick, quickPrice, '800', async () => (await card()).preset?.marks?.[0]?.price, 800)
  await passes(
    'название кнопки',
    '/settings',
    openQuick,
    `document.querySelector('.quick__card:not(.category) .field input')`,
    'Всё сразу',
    async () => (await card()).label,
    'Всё сразу',
  )

  // ─ Название, которое уже есть, а слить отказались
  const taken = async (what, name, other, still) => {
    const field = `document.querySelector('input[aria-label="Название ${what} «${name}»"]')`
    await go('/feed')
    await go('/settings')
    await unfold('Категории и названия')
    await run(`window.smokeConfirm ??= window.confirm
      window.smokeAsked = null
      window.confirm = (text) => { window.smokeAsked = text; return false }`)
    await type(field, other)
    await leaveField()
    const merge = await run('window.smokeAsked')
    const kept = await seen(field)
    await back()
    const question = await asked()
    await answer('Остаться')
    const stayed = await seen(field)
    await type(field, '')
    await leaveField()
    const restored = await seen(field)
    await back()
    const after = { asked: await asked(), hash: await hash(), still: await still() }
    await run('window.confirm = window.smokeConfirm')
    check(
      `название ${what} занято, слить отказались: набранное с замечанием на месте, «Назад» спрашивает; стёр — прежнее, без вопроса — Р-126`,
      has(merge ?? '', 'Слить') &&
        kept?.text === other &&
        has(kept.note, 'такое название уже есть') &&
        question === true &&
        stayed?.text === other &&
        restored?.text === name &&
        restored.note === '' &&
        after.asked === false &&
        after.hash === '#/feed' &&
        after.still === true,
      `«${merge}»; ${JSON.stringify(kept)}; вопрос ${question}, ${JSON.stringify(stayed)}; стёрто — ${JSON.stringify(restored)}; ${JSON.stringify(after)}`,
    )
  }
  await taken('категории', 'Гигиена', 'Дом', async () => (await stored('categories', 'name', 'Гигиена')) !== null)
  await taken('группы', 'Первая', 'Вторая', async () => (await stored('items', 'id', 'draft-1'))?.group === 'Первая')

  // ─ Удаление позиции вместе с набранным
  await go('/cycle/draft-gone')
  await step(`set(${fieldOf('Название')}, 'уже не нужна')`)
  await confirmed(`byText('button', 'Удалить')?.click()`)
  const deleted = { asked: await asked(), hash: await hash(), item: await stored('items', 'id', 'draft-gone') }
  check(
    'позиция с начатой правкой удалена — без вопроса, открыто «Сейчас» — Р-126',
    deleted.asked === false && deleted.hash === '#/' && deleted.item === null,
    JSON.stringify(deleted),
  )
  await send('Emulation.setFocusEmulationEnabled', { enabled: false })
}

/**
 * «Название кнопки» идёт за записью: уход из нетронутого поля не возвращает
 * старое, набранное держится и пишется. Своя метрика в занятое имя — вопрос,
 * отказ оставляет записи и набранное, согласие сливает (Р-127).
 */
async function namesScenario() {
  // Без окна уход с поля сам не случается.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const at = new Date().toISOString()
  await restore('names.json', {
    measures: [
      { id: 'own-1', updatedAt: at, metric: 'пульс', date: '2026-01-02', value: 60 },
      { id: 'own-2', updatedAt: at, metric: 'пульс', date: '2026-01-03', value: 62 },
      { id: 'own-3', updatedAt: at, metric: 'Сатурация', date: '2026-01-02', value: 98 },
    ],
  })

  // ─ Быстрая кнопка
  const field = `document.querySelector('.quick__card:not(.category) .field input')`
  const shown = () => run(`${field}?.value ?? null`)
  const label = async () => (await stored('templates', 'id', 'seed-quick'))?.label
  /** Название меняет другой: в базе новое, а экран узнаёт об этом, только если сказано (`tell`). */
  const elsewhere = async (text, tell) => {
    await run(`new Promise((resolve, reject) => {
      const request = indexedDB.open('dnevniki')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const tx = request.result.transaction('templates', 'readwrite')
        const all = tx.objectStore('templates')
        all.get('seed-quick').onsuccess = (event) =>
          all.put({ ...event.target.result, label: ${JSON.stringify(text)}, updatedAt: new Date().toISOString() })
        tx.oncomplete = () => {
          request.result.close()
          if (${tell}) {
            const channel = new BroadcastChannel('dnevniki:changed')
            channel.postMessage(['templates'])
            channel.close()
          }
          resolve(true)
        }
        tx.onerror = () => reject(tx.error)
      }
    })`)
    await sleep(600)
  }
  const visit = async (text) => {
    await step(`const el = ${field}
      el.focus()
      ${text === undefined ? '' : `set(el, ${JSON.stringify(text)})`}`)
  }
  const leaveField = () => step(`document.activeElement.blur()`)

  await go('/feed')
  await go('/settings')
  await unfold('Быстрые кнопки')
  const first = await shown()
  await elsewhere('Поправлено там', false)
  await visit()
  await leaveField()
  const silent = await label()
  await elsewhere('Поправлено ещё раз', true)
  const told = await shown()
  await visit()
  await leaveField()
  const untouched = await label()
  check(
    'название кнопки поправлено в другом месте: поле показывает новое, уход из него старого не возвращает — Р-127',
    first !== null && silent === 'Поправлено там' && told === 'Поправлено ещё раз' && untouched === told,
    `было «${first}»; в базе «${silent}»; в поле «${told}», в базе «${untouched}»`,
  )

  await visit('Моё название')
  await elsewhere('Чужое название', true)
  const held = await shown()
  await leaveField()
  const mine = await label()
  await elsewhere('Чужое позднее', true)
  const later = await shown()
  check(
    'набранное название кнопки держится и пишется по уходу, дальше поле снова идёт за записью — Р-127',
    held === 'Моё название' && mine === 'Моё название' && later === 'Чужое позднее',
    `набрано «${held}», в базе «${mine}», потом в поле «${later}»`,
  )
  await elsewhere('', true)

  // ─ Своя метрика
  const metric = `document.querySelector('input[aria-label="Название метрики «пульс»"]')`
  const kinds = async () =>
    (await storedAll('measures'))
      .filter((each) => each.id.startsWith('own-'))
      .map((each) => `${each.id} ${each.metric}`)
      .sort()
      .join(', ')
  /** Вписать имя и уйти с поля; `ok` — ответ на вопрос. */
  const rename = async (text, ok) => {
    await act(`window.smokeConfirm ??= window.confirm
      window.smokeAsked = null
      window.confirm = (asked) => { window.smokeAsked = asked; return ${ok} }`)
    await step(`const el = ${metric}
      el.focus()
      set(el, ${JSON.stringify(text)})`)
    await leaveField()
    await run('window.confirm = window.smokeConfirm')
    return {
      asked: await run('window.smokeAsked'),
      text: await run(`${metric}?.value ?? null`),
      note: await run(`${metric}?.parentElement.querySelector('.field__error')?.textContent ?? ''`),
      records: await kinds(),
    }
  }
  await go('/feed')
  await go('/settings')
  await unfold('Категории и названия')
  await unfold('Здоровье')
  const before = await kinds()
  const own = await rename('сатурация', false)
  const preset = await rename('вес', false)
  check(
    'своя метрика в занятое имя, своё или встроенное, — вопрос; отказ — записи прежние, набранное в поле — Р-127',
    own.asked === 'Слить «пульс» с «Сатурация»? Записи перейдут к «Сатурация».' &&
      own.text === 'сатурация' &&
      has(own.note, 'такое название уже есть') &&
      own.records === before &&
      preset.asked === 'Слить «пульс» с «Вес»? Записи перейдут к «Вес».' &&
      preset.text === 'вес' &&
      preset.records === before,
    `${JSON.stringify(own)}; ${JSON.stringify(preset)}`,
  )
  const merged = await rename('сатурация', true)
  check(
    'согласился — измерения перешли к той метрике — Р-127',
    merged.asked !== null && merged.records === 'own-1 Сатурация, own-2 Сатурация, own-3 Сатурация',
    JSON.stringify(merged),
  )
  await send('Emulation.setFocusEmulationEnabled', { enabled: false })
}

/**
 * Лупа «Сейчас» (Р-134): находит позицию из свёрнутого блока, отложенную и
 * архивную; отмеченная стоит на месте и при другом запросе, отметка снимается;
 * «Закрыть» возвращает прокрутку, раскрытые блоки и набранное в форме.
 */
async function cycleSearchScenario() {
  const updatedAt = new Date().toISOString()
  const day = (shift) => {
    const date = new Date()
    date.setDate(date.getDate() + shift)
    return localDay(date)
  }
  const item = (id, name, over) => ({ id, updatedAt, name, cat: 'Гигиена', intervalDays: null, ...over })
  const mark = (itemId, shift) => ({ id: `${itemId}-mark`, updatedAt, itemId, date: day(shift) })
  await restore('look.json', {
    items: [
      // Отметь её — срок уйдёт дальше соседнего: на месте она, только если его держат.
      item('look-late', 'Ёршик просроченный', { intervalDays: 400 }),
      item('look-calm', 'Ёршик новый', { intervalDays: 365 }),
      item('look-paused', 'Насадка', { group: 'Ёршики для кухни', intervalDays: 10, pausedUntil: day(20) }),
      item('look-undated', 'Старый ёршик'),
      item('look-gone', 'Ёршик выброшенный', { intervalDays: 30, archived: true }),
    ],
    cycleEvents: [
      mark('look-late', -430), mark('look-calm', -10), mark('look-paused', -40), mark('look-undated', -5), mark('look-gone', -300),
    ],
  })

  const type = (text) => step(`set(document.querySelector('.search-over .search'), ${JSON.stringify(text)})`, 400)
  const seen = () =>
    act(`const root = document.querySelector('.search-over')
      if (!root) return null
      return {
        said: root.querySelector('[role="status"]').textContent,
        names: [...root.querySelectorAll('.cycle__name')].map((el) => el.textContent.trim()).join(),
        buttons: [...root.querySelectorAll('.mark')].map((el) => el.textContent.trim()).join(),
        archived: [...root.querySelectorAll('.cycle__cat')].map((el) => el.textContent.includes('в архиве')).join(),
      }`)
  /** Кнопка отметки в карточке `name` внутри `root`; карточки нет — undefined. */
  const button = (root, name) => `[...document.querySelectorAll('${root} li.cycle')]
    .find((el) => el.querySelector('.cycle__name')?.textContent.trim() === '${name}')?.querySelector('.mark')`
  const marks = async (id) =>
    (await storedAll('cycleEvents')).filter((each) => each.itemId === id && each.date === day(0)).length
  /** Что под поиском должно вернуться: прокрутка, блоки, набранное. */
  const under = () =>
    act(`return JSON.stringify({
      y: Math.round(window.scrollY),
      folds: [...document.querySelectorAll('.fold__btn')].map((el) => el.textContent.trim() + ' ' + el.getAttribute('aria-expanded')),
      name: document.querySelector('form input')?.value ?? null,
    })`)

  await go('/feed')
  await go('/')
  await act(`const ok = byText('.fold__btn', 'В норме')
    if (ok.getAttribute('aria-expanded') === 'true') ok.click()`)
  await click('button', 'Добавить позицию')
  await step(`set(document.querySelector('form input'), 'Набрано до поиска')`)
  await step('window.scrollTo(0, 150)')
  const before = await under()
  const folded = await act(`return ${button('', 'Ёршик новый')} === undefined`)

  const opened = await act(`document.querySelector('.search-open').click()
    const field = document.querySelector('.search-over .search')
    return { focused: document.activeElement === field, name: field.getAttribute('aria-label') }`)
  await sleep(600)
  const empty = await seen()
  await type('  ЕРШИК ')
  const all = await seen()
  const order = 'Ёршик просроченный,Ёршик новый,Насадка,Старый ёршик,Ёршик выброшенный'
  check(
    'лупа «Сейчас»: позиция из свёрнутого блока, отложенная, без срока и архивная — последней; пустое поле — подсказка — Р-134',
    folded === true &&
      opened?.focused === true &&
      opened.name === 'Поиск по циклам' &&
      empty?.names === '' &&
      empty.said === 'Позиция, категория или группа' &&
      all?.names === order &&
      all.archived === 'false,false,false,false,true' &&
      all.said === 'Нашлось: 5 позиций',
    `${JSON.stringify(opened)}; ${JSON.stringify(empty)}; ${JSON.stringify(all)}`,
  )

  const tap = (name) => step(`const mark = ${button('.search-over', name)}
    mark.click()`)
  await tap('Ёршик новый')
  const calm = { ...(await seen()), marks: await marks('look-calm') }
  await tap('Ёршик новый')
  const calmBack = { ...(await seen()), marks: await marks('look-calm') }
  await tap('Ёршик просроченный')
  await type('ёрш')
  const late = { ...(await seen()), marks: await marks('look-late') }
  check(
    'в найденной: «Отметить», отменить; отмеченная стоит на месте и при другом запросе — Р-134',
    calm.names === order &&
      calm.buttons === 'Отметить,Отмечено,Отметить,Отметить,Отметить' &&
      calm.marks === 1 &&
      calmBack.names === order &&
      !calmBack.buttons.includes('Отмечено') &&
      calmBack.marks === 0 &&
      late.names === order &&
      late.buttons.startsWith('Отмечено') &&
      late.marks === 1,
    `${JSON.stringify(calm)}; ${JSON.stringify(calmBack)}; ${JSON.stringify(late)}`,
  )

  await type('такого нет')
  const none = await seen()
  await step(`byText('.search-over__bar button', 'Закрыть').click()`)
  const after = await under()
  const held = await act(`return ${button('', 'Ёршик просроченный')}?.textContent ?? 'карточки нет'`)
  check(
    '«Закрыть» возвращает место, блоки и набранное в форме; отмеченная и в блоке на месте — Р-134',
    none?.said === 'Не нашлось: „такого нет“' &&
      none.names === '' &&
      (await seen()) === null &&
      JSON.parse(before).y === 150 &&
      JSON.parse(before).name === 'Набрано до поиска' &&
      after === before &&
      held === 'Отмечено',
    `${none?.said}; было ${before}; стало ${after}; в блоке «${held}»`,
  )
  await click('form button', 'Отмена')
}

/**
 * Карточка записи с набранной датой или числом серий (Р-127): тап по
 * названию, «Когда выходит» и «Правка» спрашивают; соседняя чистая и та же
 * после записи — нет.
 */
async function cardScenario() {
  const at = new Date().toISOString()
  const base = { type: 'series', start: null, end: null, status: 'planned', score: null, updatedAt: at }
  const cards = [
    { id: 'card-1', title: 'Проба карточки', ...base },
    { id: 'card-2', title: 'Проба соседней', ...base, release: { date: localDay(), weekly: true } },
  ]
  await restore('cards.json', { content: cards })
  const day = `${new Date().getFullYear() + 1}-04-12`
  const [own, near] = cards.map((each) => each.title)
  const card = (title) => `[...document.querySelectorAll('.month-group li')]
    .find((li) => li.querySelector('.cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`
  const tap = (title, name) =>
    step(`const place = ${card(title)}
      const button = [...place.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})
      button.click()`)
  const date = `${card(own)}?.querySelector('.release input[type=date]')`
  const count = `${card(near)}?.querySelector('.release input[inputmode="numeric"]')`
  const valueOf = (field) => run(`${field}?.value ?? null`)
  const isOpen = (title) => run(`${card(title)}?.querySelector('.entry__more') !== null`)

  await go('/feed')
  await go('/content')
  await click('button.chip', 'к просмотру')
  await tap(own, own)
  await tap(own, 'Когда выходит')
  await step(`set(${date}, '${day}')`)

  // Чистая соседняя: раскрыть, «Когда выходит», свернуть.
  await tap(near, near)
  await tap(near, 'Когда выходит')
  const opened = await isOpen(near)
  await tap(near, near)
  const quiet = { opened, asked: await asked(), open: await isOpen(near), date: await valueOf(date) }
  check(
    'набрано в одной карточке — соседняя чистая сворачивается без вопроса — Р-127',
    quiet.opened === true && quiet.asked === false && quiet.open === false && quiet.date === day,
    JSON.stringify(quiet),
  )

  const kept = {}
  for (const name of [own, 'Когда выходит', 'Правка']) {
    await tap(own, name)
    const question = await asked()
    await answer('Остаться')
    kept[name] = { question, date: await valueOf(date) }
  }
  check(
    'дата набрана: тап по названию, «Когда выходит» и «Правка» спрашивают, «Остаться» — дата на месте — Р-127',
    Object.values(kept).every((each) => each.question === true && each.date === day),
    JSON.stringify(kept),
  )

  await tap(near, near)
  await step(`set(${count}, '12')`)
  await tap(near, near)
  const countAsked = await asked()
  await answer('Остаться')
  const countKept = await valueOf(count)
  await tap(near, 'Записать')
  await tap(near, near)
  const countSaved = { asked: await asked(), open: await isOpen(near), count: (await stored('content', 'id', 'card-2'))?.release?.count }
  check(
    'число серий набрано — вопрос; записано — карточка сворачивается сразу, хотя в соседней набрано — Р-127',
    countAsked === true &&
      countKept === '12' &&
      countSaved.asked === false &&
      countSaved.open === false &&
      countSaved.count === 12,
    `вопрос ${countAsked}, «${countKept}»; ${JSON.stringify(countSaved)}`,
  )

  await tap(own, own)
  await answer('Уйти без сохранения')
  const closed = { open: await isOpen(own), release: (await stored('content', 'id', 'card-1'))?.release }
  await tap(own, own)
  const again = await valueOf(date)
  await tap(own, own)
  const clean = { asked: await asked(), open: await isOpen(own) }
  check(
    '«Уйти» — карточка свёрнута, дата не записана; дальше чистая сворачивается сразу — Р-127',
    closed.open === false && closed.release === undefined && again === '' && clean.asked === false && clean.open === false,
    `${JSON.stringify(closed)}; снова раскрыта «${again}»; ${JSON.stringify(clean)}`,
  )

  const later = new Date().toISOString()
  await restore('cards-gone.json', { content: cards.map((each) => ({ ...each, updatedAt: later, deleted: true })) })
}

/**
 * Один вопрос в день в «Заголовке» (Р-123): зависший сериал и две записи
 * «к просмотру». Вопрос на экране один; «Досмотрел» и «Убрать» отменяются
 * с прежними полями; ответили — второго сегодня нет; после «Жду» разбор
 * пуст. Следующий день прогон не ждёт: память показа стирается. У фильма —
 * «Посмотрел» и в вопросе, и во фразе, заодно с блоками ниже (Р-132).
 *
 * Записи после себя убирает: у следующих сценариев «Смотрю» пустое.
 */
async function questionScenario() {
  const kept = (days, tail, over) => {
    const at = Date.now() - days * 86_400_000
    const stamp = new Date(at).toISOString()
    return { id: ulidAt(at, tail), updatedAt: stamp, type: 'film', start: null, end: null, status: 'planned', score: null, ...over }
  }
  const stale = kept(40, 11, {
    title: 'Старый сериал',
    type: 'series',
    status: 'active',
    start: new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10),
    end: '2025-01',
  })
  const first = kept(60, 12, { title: 'Проба вопроса с таким длинным названием, что оно занимает несколько строк', comment: 'советовали' })
  // Не фильм: у того в вопросе вместо «Начал» — «Посмотрел» (Р-132).
  const second = kept(50, 13, { title: 'Вторая проба вопроса', type: 'series' })
  await restore('question.json', { content: [stale, first, second] })

  const saved = (id) => stored('content', 'id', id)
  const same = (now, was) => {
    const flat = (each) => JSON.stringify(Object.entries({ ...each, updatedAt: '' }).sort())
    return now !== null && flat(now) === flat(was)
  }
  /** «Сейчас» как на новый день: стирается, что уже спрашивали. Не на самом «Сейчас» — оно дописало бы своё. */
  const newDay = async () => {
    await go('/settings')
    await run(`new Promise((done, fail) => {
      const request = indexedDB.open('dnevniki')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const tx = request.result.transaction('settings', 'readwrite')
        tx.objectStore('settings').delete('headline')
        tx.oncomplete = () => { request.result.close(); done() }
        tx.onabort = () => { request.result.close(); fail(tx.error) }
      }
    })`)
    await go('/')
  }
  const asked = () =>
    act(`const asks = [...document.querySelectorAll('.headline__ask')]
      const place = asks[0]?.closest('[data-fact]')
      return {
        count: asks.length,
        ask: asks[0]?.textContent ?? null,
        id: place?.dataset.fact ?? null,
        buttons: [...(place?.querySelectorAll('button') ?? [])].map((el) => el.textContent.trim()).join(', '),
      }`)
  const text = (id) =>
    act(`return document.querySelector('.headline [data-fact="${id}"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`)
  const press = async (id, label) => {
    await act(`const button = [...document.querySelectorAll('.headline [data-fact="${id}"] button')]
        .find((el) => el.textContent.trim() === ${JSON.stringify(label)})
      if (!button) throw new Error(${JSON.stringify(`нет кнопки «${label}» у вопроса`)})
      button.click()`)
    await sleep(700)
  }
  /**
   * Ряд ответов в узком окне: прокрутка вбок, правый край, самая низкая кнопка,
   * строк, обрезанные надписи. `font` — во сколько раз крупнее шрифт
   * «Заголовка», как при крупном шрифте телефона.
   */
  const narrow = async (font = 1) => {
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
    await sleep(500)
    const seen = await act(`const texts = [...document.querySelectorAll('.headline *')]
      const sizes = texts.map((el) => parseFloat(getComputedStyle(el).fontSize))
      if (${font} !== 1) texts.forEach((el, index) => { el.style.fontSize = sizes[index] * ${font} + 'px' })
      const all = [...document.querySelector('.headline__ask').parentElement.querySelectorAll('button')]
      const buttons = all.map((el) => el.getBoundingClientRect())
      const seen = {
        scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        count: buttons.length,
        right: Math.max(...buttons.map((box) => box.right)),
        low: Math.min(...buttons.map((box) => box.height)),
        lines: new Set(buttons.map((box) => Math.round(box.top))).size,
        cut: all.filter((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight).map((el) => el.textContent),
      }
      texts.forEach((el) => { el.style.fontSize = '' })
      return seen`)
    await send('Emulation.clearDeviceMetricsOverride')
    await sleep(300)
    return seen
  }
  const fits = (seen) =>
    seen?.scroll === 0 && seen.count === 4 && seen.right <= 320 && seen.low >= 44 && seen.cut.length === 0

  // ─ «Ещё смотришь?»
  await newDay()
  const watch = await asked()
  const watchNarrow = await narrow()
  check(
    'на «Сейчас» один вопрос — о зависшем, с тремя ответами и «Не сейчас» — Р-123',
    watch?.count === 1 &&
      watch.ask === 'Ещё смотришь?' &&
      watch.id === `stale:${stale.id}` &&
      watch.buttons === 'Досмотрел, Бросил, Смотрю, Не сейчас',
    JSON.stringify(watch),
  )
  await press(watch.id, 'Досмотрел')
  const finished = await saved(stale.id)
  const afterFinish = await asked()
  await press(watch.id, 'Отменить')
  const reopened = await saved(stale.id)
  check(
    '«Досмотрел» в вопросе пишет окончание, второго вопроса нет; «Отменить» — прежние поля — Р-123',
    finished?.status === 'done' && finished.end !== stale.end && afterFinish?.count === 0 && same(reopened, stale),
    `${JSON.stringify(finished)} → ${JSON.stringify(reopened)}; вопросов ${afterFinish?.count}`,
  )

  // ─ «Ещё ждёшь?»: зависшую только что тронули, о ней больше не спросят
  await newDay()
  const wait = await asked()
  const phrase = await text(wait?.id)
  const waitNarrow = await narrow()
  const waitLarge = await narrow(2)
  check(
    'на другой день вопрос о первой из разбора: «В списке с…» — Р-123',
    wait?.count === 1 &&
      wait.ask === 'Ещё ждёшь?' &&
      wait.id === `triage:${first.id}` &&
      wait.buttons === 'Жду, Убрать, Посмотрел, Не сейчас' &&
      /^В списке с [а-я]+( \d{4})?: «Проба вопроса/.test(phrase ?? ''),
    `${JSON.stringify(wait)}; «${phrase}»`,
  )
  check(
    '320 px: ответы и «Не сейчас» целиком, под палец, без прокрутки вбок, и при шрифте вдвое крупнее — Р-123, Р-132',
    fits(watchNarrow) && fits(waitNarrow) && fits(waitLarge),
    `${JSON.stringify(watchNarrow)}; ${JSON.stringify(waitNarrow)}; крупно ${JSON.stringify(waitLarge)}`,
  )
  await press(wait.id, 'Убрать')
  const gone = await saved(first.id)
  const afterRemove = await asked()
  await press(wait.id, 'Отменить')
  const returned = await saved(first.id)
  check(
    '«Убрать» — записи нет, второго вопроса тоже; «Отменить» — есть, с прежними полями — Р-123',
    gone === null && afterRemove?.count === 0 && same(returned, first),
    `${JSON.stringify(returned)}; вопросов ${afterRemove?.count}`,
  )

  await newDay()
  const last = await asked()
  await press(last?.id, 'Жду')
  const waited = await saved(second.id)
  const done = await text(last?.id)
  await go('/content')
  await act(`byText('button.chip', 'к просмотру')?.click()`)
  await sleep(500)
  const opener = await act(`return document.querySelector('.triage-open')?.textContent ?? null`)
  check(
    '«Жду» — правка без изменений и без «Отменить», в «Разобрать список» записи больше нет — Р-123',
    last?.id === `triage:${second.id}` &&
      last.buttons === 'Жду, Убрать, Начал, Не сейчас' &&
      same(waited, second) &&
      waited.updatedAt > second.updatedAt &&
      has(done ?? '', 'Готово') &&
      !has(done ?? '', 'Отменить') &&
      opener === null,
    `${JSON.stringify(last)}; «${done}»; разбор: ${opener}`,
  )

  // ─ «Смотрю» пусто: вопрос и предложение взяли бы одну и ту же запись, давнюю
  const buried = (list) => list.map((each) =>({ ...each, updatedAt: new Date().toISOString(), deleted: true }))
  const oldest = kept(80, 14, { title: 'Самая давняя' })
  const next = kept(70, 15, { title: 'Следующая за ней' })
  await restore('offer.json', { content: [...buried([stale, first, second]), oldest, next] })
  await newDay()
  const facts = () => act(`return [...document.querySelectorAll('.headline [data-fact]')].map((el) => el.dataset.fact)`)
  const [offered, about] = [await facts(), await asked()]
  await press(`triage:${oldest.id}`, 'Жду')
  const [answered, thanks] = [await facts(), await text(`triage:${oldest.id}`)]
  await go('/settings')
  await go('/')
  const again = await facts()
  check(
    'о давней записи вопрос, а предлагается следующая; ответ и возврат на экран предложения не меняют — Р-129',
    JSON.stringify(offered) === JSON.stringify([`suggest:${next.id}`, `triage:${oldest.id}`]) &&
      about?.id === `triage:${oldest.id}` &&
      has(thanks ?? '', 'Готово') &&
      JSON.stringify(answered) === JSON.stringify(offered) &&
      JSON.stringify(again) === JSON.stringify([`suggest:${next.id}`]),
    `${offered}; вопрос ${about?.id}; после «Жду» — ${answered}, «${thanks}»; после возврата — ${again}`,
  )

  // ─ Фильм (Р-132): «Посмотрел» в «Ещё ждёшь?» и во фразе; «Отменить» — прежние даты и оценка
  const day = localDay()
  const seen = (now, was) => same(now, { ...was, status: 'done', start: day, end: day })
  const asking = kept(120, 16, { title: 'Фильм из вопроса', start: '2026-04', score: 5 })
  const film = kept(110, 17, { title: 'Фильм из фразы', start: '2026-05', score: 6, comment: 'цел' })
  await restore('film.json', { content: [...buried([oldest, next]), asking, film] })
  await newDay()
  const about2 = await asked()
  await press(`triage:${asking.id}`, 'Посмотрел')
  const [answeredFilm, thanks2] = [await saved(asking.id), await text(`triage:${asking.id}`)]
  await press(`triage:${asking.id}`, 'Отменить')
  const askingBack = await saved(asking.id)
  check(
    '«Посмотрел» в «Ещё ждёшь?» — «просмотрено» сегодня; «Отменить» — «к просмотру», прежние дата и оценка — Р-132',
    about2?.id === `triage:${asking.id}` &&
      about2.buttons === 'Жду, Убрать, Посмотрел, Не сейчас' &&
      seen(answeredFilm, asking) &&
      has(thanks2 ?? '', 'Готово Отменить') &&
      same(askingBack, asking),
    `${JSON.stringify(about2)}; ${JSON.stringify(answeredFilm)}, «${thanks2}» → ${JSON.stringify(askingBack)}`,
  )

  const lead = await text(`suggest:${film.id}`)
  await press(`suggest:${film.id}`, 'Посмотрел')
  const [leadSeen, leadDone] = [await saved(film.id), await text(`suggest:${film.id}`)]
  await press(`suggest:${film.id}`, 'Отменить')
  const [leadBack, leadAgain] = [await saved(film.id), await text(`suggest:${film.id}`)]
  check(
    'фраза сверху: «Можно посмотреть…» и «Посмотрел», ряда оценок нет; «Отменить» — всё прежнее — Р-132',
    has(lead ?? '', 'Можно посмотреть «Фильм из фразы»') &&
      has(lead ?? '', 'Посмотрел') &&
      seen(leadSeen, film) &&
      (leadDone ?? '').endsWith('Готово Отменить') &&
      same(leadBack, film) &&
      leadAgain === lead,
    `«${lead}»; ${JSON.stringify(leadSeen)}, «${leadDone}» → ${JSON.stringify(leadBack)}, «${leadAgain}»`,
  )

  // ─ Фраза и блоки ниже — об одном и том же
  const out = kept(20, 18, { title: 'Фильм в прокате', release: { date: day } })
  await restore('out.json', { content: [...buried([asking]), out] })
  await newDay()
  /** Кнопка фильма в блоке под фразой; null — его там нет. */
  const mark = (block, title) => `[...([...document.querySelectorAll('section')]
    .find((el) => el.querySelector('.fold__btn')?.textContent.trim() === '${block}')?.querySelectorAll('li') ?? [])]
    .find((li) => li.querySelector('.watch__title')?.textContent.trim() === '${title}')?.querySelector('.mark')`
  const both = async () => ({
    top: (await facts()).filter((id) => id.endsWith(out.id) || id.endsWith(film.id)).map((id) => id.split(':')[0]).sort().join(', '),
    out: await act(`return ${mark('Выходит', out.title)}?.textContent.trim() ?? null`),
    offer: await act(`return ${mark('Что посмотреть', film.title)}?.textContent.trim() ?? null`),
  })
  const start = await both()
  await press(`release:today:${out.id}`, 'Посмотрел')
  await press(`suggest:${film.id}`, 'Посмотрел')
  const above = await both()
  await press(`release:today:${out.id}`, 'Отменить')
  await press(`suggest:${film.id}`, 'Отменить')
  const undone = await both()
  await act(`const button = ${mark('Выходит', out.title)}
    button.click()`)
  await sleep(700)
  await act(`const button = ${mark('Что посмотреть', film.title)}
    button.click()`)
  await sleep(700)
  const below = await both()
  const whole = (each) => each.top === 'release, suggest' && each.out === 'Посмотрел' && each.offer === 'Посмотрел'
  check(
    '«Посмотрел» сверху убирает фильм из «Выходит» и «Что посмотреть», «Отменить» возвращает; тап в блоке убирает его сверху — Р-132',
    whole(start) &&
      above.out === null &&
      above.offer === null &&
      whole(undone) &&
      below.top === '' &&
      below.out === null &&
      below.offer === 'Отменить' &&
      seen(await saved(out.id), out) &&
      seen(await saved(film.id), film),
    JSON.stringify({ start, above, undone, below }),
  )

  await restore('question-gone.json', { content: buried([film, out]) })
}

/**
 * Копия, загруженная при открытых «Настройках» (#136): категории, быстрые
 * кнопки и названия здоровья видят записи сразу, без ухода с экрана;
 * «Удалить» предлагает перенос, а переименование уводит позиции с собой.
 */
async function restoredScenario() {
  // Без окна уход с поля сам не случается.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await go('/settings')
  await unfold('Быстрые кнопки')
  await unfold('Категории и названия')
  await unfold('Циклы')
  await unfold('Здоровье')

  const row = (name) => `[...document.querySelectorAll('li.category')].find((el) => el.querySelector('input').value === '${name}')`
  const seen = () =>
    act(`return {
      positions: ${row('Проба копии')}?.querySelector('.muted').textContent.replace(/\\u00A0/g, ' ') ?? null,
      quick: [...document.querySelectorAll('.quick__card:not(.category)')].filter((el) => el.textContent.includes('Позиция копии 1')).length,
      symptom: document.querySelector('[aria-label="Название «озноб из копии»"]')?.closest('.row').textContent.replace(/\\u00A0/g, ' ') ?? null,
    }`)
  const before = await seen()
  const at = new Date().toISOString()
  await restore('restored.json', {
    categories: [{ id: 'cat:проба копии', updatedAt: at, name: 'Проба копии', order: 90 }],
    items: [1, 2, 3, 4, 5].map((n) => ({
      id: `restored-${n}`, updatedAt: at, name: `Позиция копии ${n}`, cat: 'Проба копии', intervalDays: null,
    })),
    templates: [
      { id: 'restored-quick', updatedAt: at, label: '', kind: 'cycle', preset: { marks: [{ itemId: 'restored-1' }] }, order: 90 },
    ],
    tags: [{ id: 'restored-chill', updatedAt: at, name: 'озноб из копии', scope: 'symptom' }],
    episodes: [
      { id: 'restored-ill', updatedAt: at, title: 'Болезнь из копии', source: 'self', start: '2026-02-10', end: '2026-02-12', symptoms: ['restored-chill'] },
    ],
  })
  const after = await seen()
  check(
    'копия загружена при открытых «Настройках» — позиции, быстрая кнопка и симптом видны сразу — #136',
    before?.positions === null &&
      before.quick === 0 &&
      before.symptom === null &&
      after?.positions === '5 позиций' &&
      after.quick === 1 &&
      has(after.symptom ?? '', '1 эпизод'),
    `${JSON.stringify(before)} → ${JSON.stringify(after)}`,
  )

  // Спроси он «Удалить категорию?», в безголовом браузере ответить было бы некому.
  await step(`const el = ${row('Проба копии')}
    window.smokeAsked = null
    window.smokeConfirm ??= window.confirm
    window.confirm = (text) => { window.smokeAsked = text; return false };
    [...el.querySelectorAll('button')].find((each) => each.textContent.trim() === 'Удалить').click()`)
  await run('window.confirm = window.smokeConfirm')
  const removing = { asked: await run('window.smokeAsked'), text: await act(`return ${row('Проба копии')}?.innerText ?? ''`) }
  check(
    '«Удалить» у категории с позициями из копии предлагает перенос — #136',
    removing.asked === null && has(removing.text, 'Позиции перенести в') && has(removing.text, 'Перенести и удалить'),
    JSON.stringify(removing),
  )

  await step(`const el = ${row('Проба копии')}.querySelector('input')
    el.focus()
    set(el, 'Копия с новым именем')`)
  await step(`document.activeElement.blur()`)
  const moved = (await storedAll('items')).filter((each) => each.id.startsWith('restored-')).map((each) => each.cat)
  const count = await act(`return ${row('Копия с новым именем')}?.querySelector('.muted').textContent ?? null`)
  check(
    'переименование категории из копии уводит с собой все её позиции — #136',
    moved.length === 5 && moved.every((cat) => cat === 'Копия с новым именем') && has(count ?? '', '5 позиций'),
    `${JSON.stringify(moved)}; ${count}`,
  )
  await send('Emulation.setFocusEmulationEnabled', { enabled: false })
}

/**
 * Необычная дата (Р-129): форма спрашивает до записи, «Поправить дату»
 * оставляет набранное, «Записать как есть» пишет. Заодно — «Тренировки» на
 * 320 px: минуты с километрами целиком и без прокрутки вбок.
 */
async function oddDateScenario() {
  const question = () => run(`document.querySelector('.odd-date p')?.textContent ?? null`)
  const field = (name) => run(`${fieldOf(name)}?.value ?? null`)
  const press = (label) => click('.odd-date button', label)
  const own = async (store, key, value) => (await storedAll(store)).filter((each) => each[key] === value)

  // ─ Измерение за 2062 год
  await go('/feed')
  await go('/health')
  const form = `[...document.querySelectorAll('form.row')].find((el) => el.querySelector('.price-input'))`
  const typed = () => act(`const el = ${form}
    return { date: el.querySelector('input[type=date]').value, value: el.querySelector('.price-input').value }`)
  await step(`const el = ${form}
    set(el.querySelector('input[type=date]'), '2062-12-24')
    set(el.querySelector('.price-input'), '70,7')`)
  const submit = () => step(`const el = ${form}
    el.querySelector('button[type=submit]').click()`)
  await submit()
  const asked = await question()
  const early = (await own('measures', 'value', 70.7)).length
  await press('Поправить дату')
  const [left, kept] = [await question(), await typed()]
  check(
    'измерение за 2062 год — вопрос до записи; «Поправить дату» оставляет набранное — Р-129',
    has(asked ?? '', '24.12.2062') && early === 0 && left === null && kept?.date === '2062-12-24' && kept.value === '70,7',
    `«${asked}»; записано ${early}; осталось ${JSON.stringify(kept)}`,
  )

  await step(`const el = ${form}
    set(el.querySelector('input[type=date]'), '${localDay()}')`)
  await submit()
  const usual = { asked: await question(), dates: (await own('measures', 'value', 70.7)).map((each) => each.date) }
  check(
    'дату поправили — записано без вопроса — Р-129',
    usual.asked === null && JSON.stringify(usual.dates) === JSON.stringify([localDay()]),
    JSON.stringify(usual),
  )

  // ─ Болезнь за 1206 год и всё-таки записать
  await click('button', 'Завести эпизод')
  await step(`set(${fieldOf('Что за эпизод')}, 'Проба года')
    set(${fieldOf('Начало')}, '1206-12-01')
    set(${fieldOf('Окончание')}, '1206-12-05')`)
  await click('form button', 'Завести')
  const old = await question()
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await sleep(500)
  const narrow = await act(`const boxes = [...document.querySelectorAll('.odd-date button')].map((el) => el.getBoundingClientRect())
    return { count: boxes.length, right: Math.max(...boxes.map((box) => box.right)), low: Math.min(...boxes.map((box) => box.height)) }`)
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)
  await press('Записать как есть')
  const [ill] = await own('episodes', 'title', 'Проба года')
  check(
    'болезнь за 1206 год — один вопрос; «Записать как есть» пишет; на 320 px кнопки под палец — Р-129',
    has(old ?? '', 'Начало — 01.12.1206') &&
      ill?.start === '1206-12-01' &&
      narrow?.count === 2 &&
      narrow.right <= 320 &&
      narrow.low >= 44,
    `«${old}»; ${JSON.stringify(ill)}; ${JSON.stringify(narrow)}`,
  )

  // ─ Тренировка: год двумя цифрами не прочитать — не вопрос, а замечание; завтра — вопрос
  const kind = `document.querySelector('input[placeholder="бег, зал, растяжка"]')`
  await click('button', 'Записать тренировку')
  await step(`set(${kind}, 'проба даты')
    set(${kind}.closest('form').querySelector('input[type=date]'), '0026-12-24')`)
  const save = () => step(`${kind}.closest('form').querySelector('button[type=submit]').click()`)
  await save()
  const note = await run(`${kind}.closest('form').querySelector('.field__error')?.textContent ?? null`)
  await step(`set(${kind}.closest('form').querySelector('input[type=date]'), '${localDay(new Date(Date.now() + 86_400_000))}')`)
  await save()
  const ahead = await question()
  await press('Поправить дату')
  await step(`const buttons = [...${kind}.closest('form').querySelectorAll('button')]
    buttons.find((el) => el.textContent.trim() === 'Отмена').click()`)
  check(
    'тренировка: год 0026 — замечание под датой, завтрашний день — вопрос — Р-129',
    has(note ?? '', '24.12.0026') && has(ahead ?? '', 'ещё не наступил') && (await own('tags', 'name', 'проба даты')).length === 0,
    `«${note}»; «${ahead}»`,
  )

  // ─ Контент: месяц 1999 года — вопрос, будущий — нет
  await go('/content')
  await click('button', 'Добавить запись')
  await click('form button.chip', 'смотрю')
  await step(`set(${fieldOf('Название')}, 'Проба месяца')
    set(${fieldOf('Начало')}, '1999-05')`)
  await click('form button', 'Добавить')
  const month = await question()
  await press('Поправить дату')
  const title = await field('Название')
  const nextYear = `${new Date().getFullYear() + 1}-05`
  await step(`set(${fieldOf('Начало')}, '${nextYear}')`)
  await click('form button', 'Добавить')
  const [entry] = await own('content', 'title', 'Проба месяца')
  check(
    'контент: май 1999 — вопрос, набранное цело; будущий месяц пишется без вопроса — Р-129',
    has(month ?? '', 'Начало — май 1999') && title === 'Проба месяца' && entry?.start === nextYear,
    `«${month}»; «${title}»; ${JSON.stringify(entry)}`,
  )

  // ─ «Тренировки» на 320 px
  const at = new Date().toISOString()
  await restore('narrow.json', {
    tags: [{ id: 'narrow-bike', updatedAt: at, name: 'велосипед', scope: 'activity' }],
    sessions: Array.from({ length: 12 }, (_, i) => ({
      id: `narrow-${i}`, updatedAt: at, activity: 'narrow-bike', date: `2026-03-${10 + i}`,
      durationMin: i === 0 ? 2701 : 21, distanceKm: i === 0 ? 291.1 : 3,
    })),
  })
  await go('/health')
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await sleep(500)
  await unfold('Тренировки')
  await unfold('Последние записи')
  const table = await act(`const row = [...document.querySelectorAll('.stats tr')].find((el) => el.textContent.includes('2932'))
    return {
      text: row?.textContent.replace(/\\u00A0/g, ' ') ?? null,
      scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      right: Math.max(...[...document.querySelectorAll('.stats td, .stats button')].map((el) => el.getBoundingClientRect().right)),
    }`)
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)
  check(
    '320 px: в «Тренировках» минуты и километры целиком, без прокрутки вбок — #136',
    has(table?.text ?? '', '2932 мин · 324,1 км') && table.scroll === 0 && table.right <= 320,
    JSON.stringify(table),
  )
}

/**
 * «Найти дату выхода» (Р-111) на подставной базе: найти → выбрать → строка
 * с номером серии в карточке и на «Сейчас»; новый сезон просмотренного —
 * в «Выходит»; в записи только связь, «Отвязать» её убирает; в сеть уходит
 * только название и номер; после 429 — ни запроса.
 *
 * «Смотрю» после себя оставляет пустым.
 */
async function findScenario() {
  /** Тот же час через столько дней — серия выйдет в этот день по часам машины. */
  const inDays = (days) => {
    const at = new Date()
    at.setDate(at.getDate() + days)
    return at.toISOString()
  }
  const show = (id, name, over) => ({ id, name, premiered: '2023-09-29', status: 'Running', network: null, ...over })
  const japan = { network: { name: 'NTV', country: { name: 'Japan', code: 'JP' } } }
  const embedded = {
    901: { nextepisode: { season: 1, number: 5, airstamp: inDays(1) }, previousepisode: { season: 1, number: 4, airstamp: inDays(-6) } },
    902: { nextepisode: { season: 2, number: 1, airstamp: inDays(20) } },
  }
  datesReply = (url) => {
    const id = /\/shows\/(\d+)\?/.exec(url)?.[1]
    if (id) return { status: 200, body: { ...show(Number(id), `Show ${id}`), _embedded: embedded[id] } }
    if (url.includes('Nothing')) return { status: 200, body: [] }
    return {
      status: 200,
      body: [{ show: show(901, 'Find Probe', japan) }, { show: show(903, 'Find Probe: Old', { status: 'Ended' }) }],
    }
  }

  const base = { type: 'series', end: null, updatedAt: new Date().toISOString() }
  const askedBefore = datesAsked.length
  await restore('find.json', {
    content: [
      { id: 'find-1', title: 'Проба поиска', titleOrig: 'Find Probe', ...base, status: 'active', start: '2026-02', score: null, comment: 'цел' },
      { id: 'find-2', title: 'Проба сезона', ...base, type: 'anime', status: 'done', start: '2026-01', score: 9, ext: { source: 'tvmaze', id: '902' } },
    ],
  })
  const saved = () => stored('content', 'id', 'find-1')
  const card = (title) => `[...document.querySelectorAll('li')]
    .find((li) => li.querySelector('.watch__title, .cycle__name')?.textContent.trim() === ${JSON.stringify(title)})`
  const textOf = (title) => act(`return ${card(title)}?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  /** Тап раньше полусекунды не считается (Р-104). */
  const press = async (label) => {
    await act(`const button = [...(${card('Проба поиска')}?.querySelectorAll('button') ?? [])]
        .find((el) => el.textContent.trim().startsWith(${JSON.stringify(label)}))
      if (!button) throw new Error(${JSON.stringify(`нет кнопки «${label}»`)})
      button.click()`)
    await sleep(800)
  }
  const field = `document.querySelector('.find input')`

  // ─ Найти: поле заполнено, что уйдёт — сказано, выбирает человек
  await go('/content?open=find-1')
  await press('Когда выходит')
  await press('Найти дату выхода')
  const before = { value: await run(`${field}?.value`), text: await textOf('Проба поиска') }
  const searches = () => datesAsked.slice(askedBefore).filter(({ url }) => url.includes('/search/'))
  const early = searches().length
  await act(`byText('.find form button', 'Найти').click()`)
  await sleep(800)
  const options = await run(`[...document.querySelectorAll('.find__item')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim())`)
  const untouched = await saved()
  check(
    '«Найти дату выхода»: в поле оригинальное название, до отправки сказано, что уйдёт; найденное с приметами — Р-111',
    before.value === 'Find Probe' &&
      has(before.text, 'Название уйдёт на tvmaze.com. Больше ничего.') &&
      early === 0 &&
      JSON.stringify(options) === JSON.stringify(['Find Probe 2023 · Япония · идёт', 'Find Probe: Old 2023 · закончен']) &&
      !('ext' in untouched),
    `в поле «${before.value}»; запросов до отправки ${early}; ${JSON.stringify(options)}`,
  )

  // ─ Выбрать: строка с номером серии, в записи — только связь
  await press('Find Probe')
  await sleep(700)
  const linked = await saved()
  const inCard = await textOf('Проба поиска')
  const source = await run(`document.querySelector('.release-source')?.href ?? null`)
  const { ext, updatedAt, ...rest } = linked
  const { updatedAt: _, ...plain } = untouched
  check(
    'выбрал — «5-я серия — завтра» и источник; в записи прибавилась только связь — Р-111',
    has(inCard, '5-я серия — завтра') &&
      has(inCard, 'Даты: TVmaze') &&
      source === 'https://www.tvmaze.com/shows/901' &&
      JSON.stringify(ext) === JSON.stringify({ source: 'tvmaze', id: '901' }) &&
      JSON.stringify(rest) === JSON.stringify(plain),
    `${inCard.slice(0, 90)}; ${source}; ${JSON.stringify(linked)}`,
  )

  // ─ «Сейчас»: и та же строка, и новый сезон просмотренного — без «Начал»
  await send('Page.reload')
  await sleep(1500)
  await go('/')
  const now = await textOf('Проба поиска')
  const season = await textOf('Проба сезона')
  const again = await saved()
  check(
    '«Сейчас»: серия — в «Смотрю сейчас», новый сезон оценённого — в «Выходит», без «Начал» — Р-111',
    has(now, '5-я серия — завтра') && has(season, 'Проба сезона 2-й сезон — ') && !has(season, 'Начал'),
    `${now}; ${season}`,
  )

  // ─ Что ушло: одно название, по разу на номер; ни cookie, ни адреса страницы
  const asked = datesAsked.slice(askedBefore)
  const urls = asked.map(({ url }) => url.replace('https://api.tvmaze.com', ''))
  const embed = '?embed[]=nextepisode&embed[]=previousepisode'
  const headers = asked.flatMap(({ headers }) => Object.keys(headers)).map((name) => name.toLowerCase())
  check(
    'в сеть ушли только название и номера, по разу; обновление запись не правит — Р-111',
    JSON.stringify([...urls].sort()) ===
      JSON.stringify(['/search/shows?q=Find%20Probe', `/shows/901${embed}`, `/shows/902${embed}`]) &&
      !headers.includes('cookie') &&
      !headers.includes('referer') &&
      again.updatedAt === updatedAt,
    `${urls.join(', ')}; заголовки: ${[...new Set(headers)].join(', ')}`,
  )

  // ─ «Отвязать», не нашлось, 429
  await go('/content?open=find-1')
  await press('Когда выходит')
  await press('Отвязать')
  const unlinked = await saved()
  const afterUnlink = await textOf('Проба поиска')
  await press('Найти дату выхода')
  const search = async (query) => {
    await act(`set(${field}, ${JSON.stringify(query)})`)
    await sleep(200)
    await act(`byText('.find form button', 'Найти').click()`)
    await sleep(800)
    return textOf('Проба поиска')
  }
  const nothing = await search('Nothing')
  datesReply = () => ({ status: 429, body: {} })
  const limited = await search('Find')
  const askedAt429 = datesAsked.length
  const after429 = await search('Find Probe')
  const { updatedAt: __, ...left } = unlinked
  check(
    '«Отвязать» — связи и даты нет, остальное цело; «Не нашлось»; после 429 — ни запроса — Р-111',
    JSON.stringify(left) === JSON.stringify(plain) &&
      !has(afterUnlink, 'серия —') &&
      has(nothing, 'Не нашлось. Попробуй оригинальное название или впиши день сам') &&
      has(limited, 'База не ответила, попробуй позже') &&
      has(after429, 'База не ответила, попробуй позже') &&
      datesAsked.length === askedAt429,
    `${JSON.stringify(unlinked)}; ${line(nothing, 'Не нашлось')}; после 429 запросов ${datesAsked.length - askedAt429}`,
  )
  await press('Досмотрел')
}

/**
 * «Отложить» (Р-118): просроченная уходит с «Требует внимания» в «Отложено»
 * и переживает перезагрузку, дата руками проверяется, правка названия паузу
 * не трогает, «Вернуть сейчас» возвращает просроченной. Свою позицию
 * сценарий за собой убирает.
 */
async function pauseScenario() {
  const now = new Date().toISOString()
  /** Дни по часам страницы: приложение считает от местного дня. */
  const dayOf = (shift) =>
    run(`(() => {
      const d = new Date()
      d.setDate(d.getDate() + ${shift})
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    })()`)
  const short = (day) => `${day.slice(8)}.${day.slice(5, 7)}`
  const [day, tomorrow, week] = [await dayOf(0), await dayOf(1), await dayOf(7)]
  await restore('pause.json', {
    items: [{ id: 'pause-1', updatedAt: now, name: 'Насос на даче', cat: 'Дача', intervalDays: 5 }],
    cycleEvents: [{ id: 'pause-mark-1', updatedAt: now, itemId: 'pause-1', date: await dayOf(-20) }],
  })

  const tap = async (label) => {
    await act(`
      const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim().startsWith(${JSON.stringify(label)}))
      if (!button) throw new Error('нет кнопки ' + ${JSON.stringify(label)})
      button.click()`)
    await sleep(700)
  }
  const until = async () => (await stored('items', 'id', 'pause-1'))?.pausedUntil
  const status = () => run(`document.querySelector('.block.cycle .cycle__status')?.textContent ?? ''`)
  /** В каком блоке «Сейчас» стоит карточка и что на ней написано. */
  const place = () =>
    act(`const card = [...document.querySelectorAll('li.cycle')]
      .find((li) => li.querySelector('.cycle__name')?.textContent.trim().startsWith('Насос'))
      if (!card) return 'карточки нет'
      return card.closest('.block').querySelector('.fold__btn').textContent + ': ' + card.querySelector('.cycle__status').textContent`)

  await go('/')
  const before = await place()
  await go('/cycle/pause-1')
  await tap('Отложить')

  // Дата руками: сегодняшняя — отказ, введённое на месте.
  const field = `document.querySelector('.pause input[type=date]')`
  const submit = `document.querySelector('.pause form button').click()`
  await act(`set(${field}, '${day}')`)
  await sleep(200)
  await act(submit)
  await sleep(600)
  const refused = await act(`return { note: document.querySelector('.pause .field__error')?.textContent ?? '', typed: ${field}.value }`)
  check(
    '«Отложить» до сегодня — под полем сказано, почему нет, и ничего не записано — Р-118',
    has(refused?.note ?? '', 'позже сегодняшнего') && refused?.typed === day && (await until()) === undefined,
    `${JSON.stringify(refused)}; в базе ${await until()}`,
  )

  const chip = await act(`return startsWith('button', 'На неделю')?.textContent ?? ''`)
  await tap('На неделю')
  const paused = await status()
  check(
    '«На неделю»: один тап, дата — та, что на кнопке — Р-118',
    chip === `На неделю · ${short(week)}` && (await until()) === week && paused === `отложено до ${short(week)}`,
    `кнопка «${chip}», в базе ${await until()}, на экране «${paused}»`,
  )

  // Пауза сокращается, а правка названия её не трогает.
  await tap('Отложить')
  await act(`set(${field}, '${tomorrow}')`)
  await sleep(200)
  await act(submit)
  await sleep(700)
  const shorter = await until()
  await act(`set(${fieldOf('Название')}, 'Насос и фильтр')`)
  await sleep(200)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(700)
  const renamed = await stored('items', 'id', 'pause-1')
  check(
    'отложенную можно сдвинуть назад; правка названия паузу не трогает — Р-118',
    shorter === tomorrow && renamed?.name === 'Насос и фильтр' && renamed?.pausedUntil === tomorrow,
    `${shorter}; ${JSON.stringify(renamed)}`,
  )

  await go('/')
  const folded = await act(`return startsWith('.fold__head', 'Отложено')?.textContent`)
  const hidden = await place()
  await unfold('Отложено')
  const inside = await place()
  await send('Page.reload')
  await sleep(2000)
  await unfold('Отложено')
  const reloaded = await place()
  check(
    'на «Сейчас» отложенная — только в свёрнутом «Отложено», и после перезапуска тоже — Р-118',
    before === 'Требует внимания: перебор 15 дней' &&
      folded === 'Отложено· 1' &&
      hidden === 'карточки нет' &&
      inside === `Отложено: отложено до ${short(tomorrow)}` &&
      reloaded === inside &&
      (await until()) === tomorrow,
    `было «${before}»; «${folded}», свёрнут: ${hidden}; внутри «${inside}»; после перезапуска «${reloaded}», ${await until()}`,
  )

  await tap('Вернуть сейчас')
  const back = await place()
  await send('Page.reload')
  await sleep(2000)
  const kept = await place()
  check(
    '«Вернуть сейчас» — снова просрочена, блока «Отложено» нет, после перезапуска так же — Р-118',
    back === before && kept === before && (await until()) === null && !has(await screen(), 'Отложено'),
    `«${back}», после перезапуска «${kept}», в базе ${await until()}`,
  )

  await go('/cycle/pause-1')
  await act(`byText('button', 'Удалить')?.click()`)
  await sleep(300)
  await act(`byText('button', 'Удалить и отметки')?.click()`)
  await sleep(800)
}

/**
 * «Отметить», быстрая кнопка, «Выздоровел»: второй тап вдогонку не задевает
 * ни соседа, ни только что поставленное; после полуночи — новый день, и на
 * нетронутом экране, и в записи.
 *
 * Последним среди сценариев со своими записями: часы страницы здесь
 * переводятся вперёд и возвращаются перезагрузкой.
 */
async function tapScenario() {
  const now = new Date().toISOString()
  /** День по часам страницы: `shift` — на сколько дней от сегодня. */
  const dayOf = (shift) =>
    run(`(() => {
      const d = new Date()
      d.setDate(d.getDate() + ${shift})
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    })()`)
  const [weekAgo, day, tomorrow] = [await dayOf(-7), await dayOf(0), await dayOf(1)]
  const item = { updatedAt: now, cat: 'Дом', intervalDays: 1 }
  const ill = { updatedAt: now, source: 'self', start: weekAgo, end: null, symptoms: [] }
  await restore('taps.json', {
    items: [
      { id: 'pair-1', name: 'Проба А', ...item },
      { id: 'pair-2', name: 'Проба Б', ...item },
      { id: 'pair-3', name: 'Проба В', ...item },
    ],
    cycleEvents: [
      { id: 'pair-mark-1', updatedAt: now, itemId: 'pair-1', date: weekAgo },
      { id: 'pair-mark-2', updatedAt: now, itemId: 'pair-2', date: weekAgo },
      { id: 'pair-mark-3', updatedAt: now, itemId: 'pair-3', date: weekAgo },
    ],
    // Пока одна: закрылась — под палец встаёт блок ниже. Ещё две приедут потом.
    episodes: [{ id: 'ill-1', title: 'Болезнь А', ...ill }],
    content: [
      { id: 'near-1', title: 'Соседний фильм', type: 'film', status: 'active', score: null, start: now.slice(0, 7), end: null, updatedAt: now },
    ],
  })

  const card = (name) => `[...document.querySelectorAll('li.cycle')]
    .find((li) => li.querySelector('.cycle__name')?.textContent.trim() === ${JSON.stringify(name)})?.querySelector('.mark')`
  const label = (button) => act(`return (${button})?.textContent.trim() ?? 'кнопки нет'`)
  /** Тапы в одну точку экрана: второй попадает в то, что встало под палец. */
  const tap = async (button, times = 1) => {
    await act(`
      const el = ${button}
      if (!el) throw new Error('кнопки для тапа нет: ' + ${JSON.stringify(button)})
      el.scrollIntoView({ block: 'center' })
      const box = el.getBoundingClientRect()
      const press = () => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.click()
      press()
      if (${times} === 1) return true
      return new Promise((done) => setTimeout(() => { press(); done(true) }, 120))`)
    await sleep(700)
  }
  const marks = async (id, date) =>
    (await storedAll('cycleEvents')).filter((each) => each.itemId === id && each.date === date).length
  const endOf = async (id) => (await stored('episodes', 'id', id))?.end
  const watched = async () =>
    (await storedAll('content')).filter((each) => each.status === 'active').map((each) => each.title).sort().join(', ')

  // ─ Второй тап вдогонку
  await go('/')
  await tap(card('Проба А'), 2)
  const [first, second] = [await marks('pair-1', day), await marks('pair-2', day)]
  check(
    'двойной тап «Отметить» — одна отметка, соседняя позиция не отмечена',
    first === 1 && second === 0 && (await label(card('Проба А'))) === 'Отмечено',
    `отметок сегодня: у первой ${first}, у соседней ${second}; на кнопке «${await label(card('Проба А'))}»`,
  )

  const quick = `document.querySelector('.quick .mark')`
  const pressed = () => run(`${quick}?.getAttribute('aria-pressed')`)
  const quickBefore = await pressed()
  await tap(quick, 2)
  const quickTwice = await pressed()
  await tap(quick)
  check(
    'двойной тап по быстрой кнопке — как один, следующий тап позже возвращает',
    quickBefore === 'true' && quickTwice === 'false' && (await pressed()) === 'true',
    `нажата: была ${quickBefore}, после двойного ${quickTwice}, после ещё одного ${await pressed()}`,
  )

  // Позиция своя, которую проверка выше задеть не могла.
  await go('/cycle/pair-3')
  const own = `document.querySelector('.cycle__foot .mark')`
  await tap(own, 2)
  const ownTwice = `${await marks('pair-3', day)}, «${await label(own)}»`
  await tap(own)
  const ownUndone = `${await marks('pair-3', day)}, «${await label(own)}»`
  check(
    'экран позиции: двойной тап оставляет отметку, повторный позже — снимает',
    ownTwice === '1, «Отмечено»' && ownUndone === '0, «Отметить»',
    `после двойного: ${ownTwice}; после повторного: ${ownUndone}`,
  )

  // Прежние болезни прогона закрываются: блок ниже поднимется, только если
  // в «Болею сейчас» не осталось никого.
  for (const other of (await storedAll('episodes')).filter((each) => each.end === null && each.id !== 'ill-1')) {
    await go(`/episode/${other.id}`)
    await tap(`byText('button', 'Выздоровел сегодня')`)
  }
  await go('/')
  const filmsBefore = await watched()
  await tap(card('Болезнь А'), 2)
  const filmsAfter = await watched()
  check(
    '«Сейчас»: двойной тап «Выздоровел» не задевает «Досмотрел» из блока ниже',
    (await endOf('ill-1')) === day && filmsAfter === filmsBefore && filmsAfter.includes('Соседний фильм'),
    `окончание ${await endOf('ill-1')}; смотрю: было ${filmsBefore}, стало ${filmsAfter}`,
  )

  await go('/episode/ill-1')
  await tap(`byText('button', 'Снова открыть')`, 2)
  const reopened = await endOf('ill-1')
  await tap(`byText('button', 'Выздоровел сегодня')`, 2)
  check(
    'экран болезни: двойной тап «Снова открыть» и «Выздоровел сегодня» — как один',
    reopened === null && (await endOf('ill-1')) === day,
    `окончание: ${reopened}, потом ${await endOf('ill-1')}`,
  )

  await restore('taps-ill.json', {
    episodes: [
      { id: 'ill-2', title: 'Болезнь Б', ...ill },
      { id: 'ill-3', title: 'Болезнь В', ...ill },
    ],
  })
  await go('/health')
  await tap(card('Болезнь Б'), 2)
  check(
    '«Здоровье»: двойной тап «Выздоровел» закрывает одну болезнь',
    (await endOf('ill-2')) === day && (await endOf('ill-3')) === null,
    `окончания: ${await endOf('ill-2')}, ${await endOf('ill-3')}`,
  )

  // ─ Полночь. Часы страницы подменяются: `ahead` — на сколько они спешат.
  const clock = (ahead) =>
    run(`(() => {
      const Real = (window.smokeDate ??= Date)
      const ahead = ${ahead}
      window.Date = class extends Real {
        constructor(...args) {
          if (args.length === 0) super(Real.now() + ahead)
          else super(...args)
        }
        static now() { return Real.now() + ahead }
      }
    })()`)
  const DAY = 24 * 60 * 60 * 1000

  // Экран открыт вчера и не перерисован: таймер полуночи о подмене не знает.
  await go('/cycle/pair-3')
  await clock(DAY)
  await tap(own)
  const history = await screen()
  check(
    'экран открыт со вчера: «Отметить» пишет новый день, и на кнопке «Отмечено»',
    (await marks('pair-3', tomorrow)) === 1 &&
      (await marks('pair-3', day)) === 0 &&
      has(history, tomorrow.split('-').reverse().join('.')) &&
      (await label(own)) === 'Отмечено',
    `новым днём ${await marks('pair-3', tomorrow)}, вчерашним ${await marks('pair-3', day)}; на кнопке «${await label(own)}»`,
  )
  await tap(own)
  await clock(0)

  const cut = (await stored('items', 'name', 'Стрижка'))?.id
  await go('/')
  await clock(DAY)
  await tap(quick)
  await tap(card('Болезнь В'))
  check(
    'экран открыт со вчера: быстрая кнопка и «Выздоровел» пишут новый день, вчерашняя отметка цела',
    (await marks(cut, tomorrow)) === 1 && (await marks(cut, day)) === 1 && (await endOf('ill-3')) === tomorrow,
    `отметок новым днём ${await marks(cut, tomorrow)}, вчерашним ${await marks(cut, day)}; окончание ${await endOf('ill-3')}`,
  )
  await tap(quick)
  await clock(0)
  await go('/episode/ill-3')
  await tap(`byText('button', 'Снова открыть')`)

  // Экран открыт за три секунды до полуночи, и его никто не трогает.
  await clock(`new Real(new Real().setHours(23, 59, 57, 0)).getTime() - Real.now()`)
  await go('/')
  const facts = async () => ({
    head: await run(`document.querySelector('.topbar__title .muted')?.textContent ?? ''`),
    item: await act(`return (${card('Проба В')})?.closest('li').innerText.replace(/\\s+/g, ' ') ?? ''`),
    ill: await act(`return (${card('Болезнь В')})?.closest('li').innerText.replace(/\\s+/g, ' ') ?? ''`),
  })
  const evening = await facts()
  await sleep(4500)
  const night = await facts()
  check(
    'в полночь на нетронутом экране сменились число, срок и «идёт N-й день»',
    evening.head !== night.head &&
      evening.item !== night.item &&
      evening.ill.includes('идёт 8-й день') &&
      night.ill.includes('идёт 9-й день'),
    `было: ${Object.values(evening).join('; ')}; стало: ${Object.values(night).join('; ')}`,
  )

  // Свои часы возвращает только новая загрузка страницы.
  await send('Page.reload')
  await sleep(2000)
}

/**
 * Демо-данные (Я-44, Я-45 «FamilyCore»): вход из настроек на устройстве
 * со своими записями; в демо — полоса и выдуманные записи всех трёх
 * модулей, своих не видно, синхронизации нет и к GitHub не уходит ни один
 * запрос (по событиям сети вкладки); «Выйти» спрашивает, отказ оставляет
 * в демо; выход возвращает свои записи и стирает демо-базу.
 */
async function demoScenario() {
  const bar = 'Демо: данные выдуманные'
  await send('Network.enable')
  await go('/feed')
  const own = await screen()
  check('до демо — свои записи на месте', has(own, 'Второй фильм') && !has(own, bar), line(own, 'Второй фильм'))

  // По заголовкам блоков, а не по тексту экрана: «синхронизация» есть
  // и в строке про справку наверху «Настроек».
  const syncBlock = `[...document.querySelectorAll('.fold__btn')].some((el) => el.textContent.trim().startsWith('Синхронизация'))`
  await go('/settings')
  check('до демо — блок «Синхронизация» в настройках есть', (await run(syncBlock)) === true)
  await unfold('Демо-данные')
  // Счёт — с нажатия: перезагрузка в демо тоже не должна звать GitHub.
  const hitsBefore = githubHits
  const datesBefore = datesAsked.length
  await act(`window.confirm = (text) => { localStorage.setItem('smokeEnterAsked', text); return true }; byText('button', 'Открыть демо')?.click()`)
  await sleep(2500)
  check('«Открыть демо» в настройках спрашивает — Я-46 «FamilyCore»', String(await run(`localStorage.getItem('smokeEnterAsked')`)).includes('сотрётся при выходе'))

  await headlineScenario()
  await menuScenario()

  await go('/')
  await unfoldAll()
  const today = await screen()
  check(
    'демо «Сейчас»: полоса, позиции по категориям, срок прошёл и подходит — Я-44 «FamilyCore»',
    has(today, bar) &&
      has(today, 'Гигиена') &&
      has(today, 'Авто') &&
      has(today, 'Зубная щётка') &&
      has(today, 'перебор') &&
      has(today, 'подходит к сроку') &&
      has(today, 'Простуда') &&
      has(today, 'Звёздный почтальон'),
    line(today, 'Демо'),
  )
  // Строка соседа в общей базе лежит — её положил `nearbyScenario`.
  const neighbour = await withNearby(`apps.get('zloty')`)
  const nearbyShown = await run(`Boolean(${NEARBY})`)
  check(
    'в демо «Рядом» на «Сейчас» нет, хотя сосед зовёт — Я-58 «FamilyCore»',
    neighbour?.value?.name === 'Злотые' && nearbyShown === false,
    `строка соседа: ${neighbour?.value?.name}; блок: ${nearbyShown}`,
  )

  await memoriesScenario()

  await go('/health')
  await unfoldAll()
  const health = await screen()
  check(
    'демо «Здоровье»: болезнь, измерения, тренировки',
    has(health, bar) && has(health, 'Простуда') && has(health, 'Измерения') && has(health, 'Бассейн'),
    health.replace(/\s+/g, ' ').slice(0, 160),
  )

  await go('/content')
  const content = await screen()
  check('демо «Контент»: записи', has(content, bar) && has(content, 'Северный маяк'), line(content, 'маяк'))
  // Поиск «Записей» прилипает под полосой демо, а не под неё (Р-101):
  // отступ сверху — ровно её высота.
  await unfold('Записи')
  const pin = await act(`const bar = document.querySelector('.demo-bar')
    const pin = document.querySelector('.search-pin')
    return { bar: bar?.offsetHeight ?? null, top: pin ? getComputedStyle(pin).top : null }`)
  check(
    'демо: поиск «Записей» прилипает под полосой — Р-101',
    typeof pin?.bar === 'number' && pin.bar > 0 && parseFloat(pin.top ?? '') === pin.bar,
    JSON.stringify(pin),
  )
  // И поиск из шапки — тоже под ней (Р-133), сколько ни листай.
  await act(`document.querySelector('.search-open').click()`)
  await sleep(300)
  await act(`set(document.querySelector('.search-over .search'), 'а')`)
  await sleep(300)
  const over = await act(`window.scrollTo(0, 400)
    return {
      bar: document.querySelector('.demo-bar')?.getBoundingClientRect().bottom ?? null,
      top: document.querySelector('.search-over__bar').getBoundingClientRect().top,
      y: window.scrollY,
    }`)
  check(
    'демо: поле лупы прилипает под полосой — Р-133',
    over?.y > 100 && over.bar > 0 && Math.abs(over.top - over.bar) <= 1,
    JSON.stringify(over),
  )
  await sleep(600)
  await act(`byText('.search-over__bar button', 'Закрыть').click()`)
  await sleep(300)

  await askScenario()

  await go('/feed')
  const feed = await screen()
  check(
    'демо «Лента»: всё по датам, своих записей нет',
    has(feed, bar) && has(feed, 'Простуда') && has(feed, 'Северный маяк') && !has(feed, 'Второй фильм'),
    line(feed, 'Простуда'),
  )

  await go('/settings')
  const settings = await screen()
  check(
    'в демо «Синхронизации» в настройках нет, «Демо-данные» — с выходом — Я-44 «FamilyCore»',
    (await run(syncBlock)) === false && has(settings, 'Выйти из демо'),
    line(settings, 'демо'),
  )
  check(
    'в демо раздела «Рядом» в настройках нет — Р-117',
    (await act(`return Boolean(byText('.fold__btn', 'Рядом'))`)) === false,
  )
  check('в демо ни одного запроса к GitHub — Я-44 «FamilyCore»', githubHits === hitsBefore, `запросов ${githubHits - hitsBefore}`)
  check('в демо ни одного запроса к TVmaze — Р-111', datesAsked.length === datesBefore, `запросов ${datesAsked.length - datesBefore}`)

  await act(`window.confirm = () => false; document.querySelector('.demo-bar__leave')?.click()`)
  await sleep(700)
  check('«Выйти» с отказом — демо остаётся — Я-45 «FamilyCore»', has(await screen(), bar))

  await act(`window.confirm = (text) => { localStorage.setItem('smokeAsked', text); return true }; document.querySelector('.demo-bar__leave')?.click()`)
  await sleep(2500)
  await go('/feed')
  const back = await screen()
  const asked = await run(`localStorage.getItem('smokeAsked')`)
  const bases = await run(`indexedDB.databases().then((list) => list.map((each) => each.name).join(', '))`)
  check(
    'выход: спросил, свои записи вернулись, демо-база стёрта — Я-44, Я-45 «FamilyCore»',
    Boolean(asked) &&
      has(back, 'Второй фильм') &&
      !has(back, bar) &&
      !has(back, 'Северный маяк') &&
      !String(bases).includes('dnevniki-demo'),
    `${asked}; базы: ${bases}`,
  )
}

/**
 * «Заголовок» (Р-122) — в демо: там известно, что сегодня верно, а блоков ещё
 * никто не трогал. Крупно — завтрашняя премьера, и перезагрузка её не меняет;
 * «Отметить» в строке пишет отметку, второй тап вдогонку её не отменяет,
 * «Отменить» снимает. Записи демо после себя оставляет как были.
 */
async function headlineScenario() {
  const lead = () => run(`document.querySelector('.headline__lead')?.textContent ?? ''`)
  // Не `go('/')`: здесь проверяется и то, что блоки свёрнуты.
  await run(`location.hash = '/'`)
  await sleep(700)
  const phrase = await lead()
  await send('Page.reload')
  await sleep(2000)
  const again = await lead()
  check(
    '«Сейчас» начинается одной фразой, перезагрузка её не меняет — Р-122',
    phrase === 'Завтра выходит «Ночной экспресс»' && again === phrase,
    `«${phrase}», потом «${again}»`,
  )

  const order = await act(`return [...document.querySelectorAll('#root .headline, #root .fold__btn, #root button')]
    .map((el) => el.matches('.headline') ? 'Заголовок' : el.textContent.trim())
    .filter((text, index, all) => all.indexOf(text) === index)`)
  const folds = () =>
    act(`return Object.fromEntries([...document.querySelectorAll('.fold__head')].map((head) => [
      head.querySelector('.fold__btn').textContent.trim(),
      (head.querySelector('.fold__btn').getAttribute('aria-expanded') === 'false' ? 'свёрнут ' : 'раскрыт ') +
        (head.querySelector('.fold__summary')?.textContent ?? ''),
    ]))`)
  const before = await folds()
  const at = (name) => order?.indexOf(name) ?? -1
  check(
    'прежние блоки под фразой свёрнуты, с числом; «Добавить позицию» — под ними, перед «Тратами» — Р-122',
    before?.['Болею сейчас'] === 'свёрнут · 1' &&
      before['Смотрю сейчас'] === 'свёрнут · 2' &&
      before['Выходит'] === 'свёрнут · 1' &&
      before['Требует внимания'] === 'свёрнут · 3' &&
      at('Заголовок') >= 0 &&
      at('Заголовок') < at('Болею сейчас') &&
      at('Без срока') < at('Добавить позицию') &&
      at('В норме') < at('Добавить позицию') &&
      at('Добавить позицию') + 1 === at('Траты'),
    `${JSON.stringify(before)}; ${order?.join(', ')}`,
  )

  const brush = `[...document.querySelectorAll('.headline__row')].find((el) => el.textContent.includes('Зубная щётка'))`
  const row = () => act(`return ${brush}?.innerText.replace(/\\s+/g, ' ').trim() ?? 'строки нет'`)
  /** Тапы в одну точку: второй попадает в то, что встало на место кнопки. */
  const tap = async (label, times = 1) => {
    await act(`const button = [...(${brush}?.querySelectorAll('button') ?? [])].find((el) => el.textContent.trim() === ${JSON.stringify(label)})
      if (!button) throw new Error(${JSON.stringify(`в заголовке нет кнопки «${label}»`)})
      button.scrollIntoView({ block: 'center' })
      const box = button.getBoundingClientRect()
      const press = () => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.click()
      press()
      if (${times} === 1) return true
      return new Promise((done) => setTimeout(() => { press(); done(true) }, 120))`)
    await sleep(700)
  }
  const item = (await storedAll('items', 'dnevniki-demo'))?.find((each) => each.name === 'Зубная щётка')?.id
  const marks = async () => (await storedAll('cycleEvents', 'dnevniki-demo')).filter((each) => each.itemId === item).length
  const [marksBefore, asked] = [await marks(), await row()]
  await tap('Отметить', 2)
  const [marksDone, done, during] = [await marks(), await row(), await folds()]
  await tap('Отменить')
  const [marksBack, back, after] = [await marks(), await row(), await folds()]
  check(
    '«Отметить» в заголовке: двойной тап — одна отметка и «Готово · Отменить», в блоках ниже она уже видна — Р-122',
    asked === '97 дней Зубная щётка, срок — 90 Отметить' &&
      done === '97 дней Зубная щётка, срок — 90 Готово Отменить' &&
      marksDone === marksBefore + 1 &&
      during?.['Требует внимания'] === 'свёрнут · 2',
    `«${asked}» → «${done}»; отметок ${marksBefore} → ${marksDone}; «Требует внимания» ${during?.['Требует внимания']}`,
  )
  check(
    '«Отменить» в заголовке — отметки нет, кнопка и блоки как были — Р-122',
    back === asked && marksBack === marksBefore && JSON.stringify(after) === JSON.stringify(before),
    `«${back}»; отметок ${marksBack}; ${JSON.stringify(after)}`,
  )

  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await sleep(500)
  const narrow = await act(`const box = (el) => el.getBoundingClientRect()
    const block = document.querySelector('.headline')
    return {
      scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      right: Math.max(...[...block.querySelectorAll('*')].map((el) => box(el).right)),
      low: Math.min(...[...block.querySelectorAll('.headline__row, .headline__text, button')].map((el) => box(el).height)),
    }`)
  check(
    '320 px: «Заголовок» без прокрутки вбок, строки и кнопки под палец — Р-122',
    narrow?.scroll === 0 && narrow.right <= 320 && narrow.low >= 44,
    JSON.stringify(narrow),
  )
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)
}

/** Меню «⋯» (Р-122): три строки; закрывается Escape, тапом мимо и когда Табом ушли дальше. */
async function menuScenario() {
  const items = () =>
    act(`return [...document.querySelectorAll('.topbar__item')].map((el) => el.textContent.trim()).join(', ')`)
  const open = async () => {
    await act(`document.querySelector('.topbar__more')?.click()`)
    await sleep(300)
    return items()
  }
  // Нажатия — настоящие, через браузер: фокус по Табу двигает только он.
  const key = async (name, code) => {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code })
    }
    await sleep(300)
  }

  const opened = await open()
  await key('Escape', 27)
  const escaped = await items()

  const reopened = await open()
  const spot = await act(`const { left, top } = document.querySelector('.topbar__title h1').getBoundingClientRect()
    return { x: left + 5, y: top + 5 }`)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 })
  }
  await sleep(300)
  const outside = await items()

  await open()
  await run(`document.querySelectorAll('.topbar__item')[1].focus()`)
  await key('Tab', 9)
  const inside = await items()
  await key('Tab', 9)
  const left = await items()
  check(
    'меню «⋯»: три строки, закрывается Escape, тапом мимо и когда Табом ушли дальше — Р-122',
    opened === 'Спросить ИИ, Справка, Настройки' &&
      escaped === '' &&
      reopened === opened &&
      outside === '' &&
      inside === opened &&
      left === '',
    `открыто: ${opened}; Escape: «${escaped}»; мимо: «${outside}»; Таб внутри: «${inside}», дальше: «${left}»`,
  )
}

/**
 * «В этот день» (Р-116) — в демо, где есть начатое ровно год и месяц назад:
 * хотя бы один из двух сроков есть в любой день года. Блок последний на
 * «Сейчас», прежнего «Год назад» нет, строка ведёт к самой записи,
 * «Скрыть на сегодня» прячет и после перезагрузки.
 */
async function memoriesScenario() {
  // По заголовку блока, а не по тексту экрана: «В этот день» есть и в «Что нового».
  const block = `[...document.querySelectorAll('.fold__btn')]
    .find((el) => el.textContent.trim() === 'В этот день')?.closest('section')`
  const seen = await act(`const block = ${block}
    const titles = [...document.querySelectorAll('.fold__btn')].map((el) => el.textContent.trim())
    return {
      titles,
      last: Boolean(block) && block.nextElementSibling === null,
      rows: block ? [...block.querySelectorAll('.then__row')].map((el) => [el.getAttribute('href'), el.innerText]) : [],
    }`)
  const own = seen?.rows.find(([href]) => href?.startsWith('#/content?open='))
  check(
    'демо «Сейчас»: «В этот день» — последним, «Год назад» отдельным блоком нет — Р-116',
    seen?.last === true && !seen.titles.includes('Год назад') && own !== undefined,
    JSON.stringify(seen),
  )
  check(
    '«В этот день»: циклов нет, у каждой строки есть адрес записи — Р-116',
    seen?.rows.length > 0 && seen.rows.every(([href, text]) => /^#\/(content\?open=|episode\/|health\?open=)/.test(href ?? '') && !has(text, 'Циклы')),
    JSON.stringify(seen?.rows),
  )

  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  await sleep(500)
  const narrow = await act(`const block = ${block}
    return {
      scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      right: Math.max(...[...block.querySelectorAll('*')].map((el) => el.getBoundingClientRect().right)),
      low: Math.min(...[...block.querySelectorAll('.then__row, .btn')].map((el) => el.getBoundingClientRect().height)),
    }`)
  check(
    '320 px: «В этот день» без прокрутки вбок, строки и кнопка под палец — Р-116',
    narrow?.scroll === 0 && narrow.right <= 320 && narrow.low >= 44,
    JSON.stringify(narrow),
  )
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)

  await act(`const row = [...document.querySelectorAll('.then__row')].find((el) => el.getAttribute('href') === ${JSON.stringify(own?.[0] ?? '')})
    row?.click()`)
  await sleep(900)
  const focused = await run(`document.querySelector('.cycle--focus')?.innerText ?? ''`)
  check(
    'тап по строке «В этот день» разворачивает саму запись — Р-116',
    own !== undefined && has(focused, own[1].split('\n')[0]) && has(focused, 'Правка'),
    focused.replace(/\s+/g, ' ').slice(0, 70),
  )

  await go('/')
  const shownBefore = await run(`Boolean(${block})`)
  await act(`byText('button', 'Скрыть на сегодня')?.click()`)
  await sleep(400)
  const shownAfter = await run(`Boolean(${block})`)
  await send('Page.reload')
  await sleep(2000)
  const reloaded = await run(`Boolean(${block})`)
  check(
    '«Скрыть на сегодня» прячет «В этот день» и после перезагрузки — Р-116',
    shownBefore === true && shownAfter === false && reloaded === false && has(await screen(), 'Зубная щётка'),
    `виден: до ${shownBefore}, после тапа ${shownAfter}, после перезагрузки ${reloaded}`,
  )
}

/**
 * «Спросить ИИ» (Я-50 «FamilyCore») — в демо, где записи есть: строка меню
 * «⋯» ведёт на `#/ai`; там оба вопроса, чипы периода и пять
 * чипов разделов, «Собираю записи…» сменяется размером текста, «Скопировать»
 * активна. Период и разделы встают под вопрос сами (Р-117). На узких телефонах,
 * обычным и крупным шрифтом, «Сейчас», день, лупа и «⋯» — в одну строку,
 * других значков в шапке нет (Р-122, Р-134).
 */
async function askScenario() {
  await go('/')
  for (const [width, times] of [[320, 1], [360, 1], [390, 1], [481, 1], [320, 1.3], [360, 1.3]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 1, mobile: true })
    await sleep(500)
    const head = await act(`const row = document.querySelector('.topbar')
      const day = [...row.querySelectorAll('.topbar__title .muted, .topbar__day')].find((el) => el.checkVisibility())
      const parts = [row.querySelector('h1'), day, ...row.querySelectorAll('.gear')]
      const middles = () => parts.map((el) => Math.round(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2))
      const said = day.textContent
      const tops = middles()
      // Самая длинная дата года: иначе итог зависел бы от дня прогона.
      const weekday = day.querySelector('.topbar__weekday')
      const text = weekday ? [weekday.firstChild, day.lastChild] : [day.firstChild]
      const now = text.map((node) => node.nodeValue)
      const longestDay = weekday ? ['понедельник', '28 сентября'] : ['пн 28 июн']
      text.forEach((node, at) => { node.nodeValue = longestDay[at] })
      // Крупный шрифт увеличивает буквы, а не отступы; в демо точки о синхронизации нет — ставим свою.
      const sizes = [...row.querySelectorAll('*')].map((el) => [el, parseFloat(getComputedStyle(el).fontSize)])
      sizes.forEach(([el, size]) => { el.style.fontSize = size * ${times} + 'px' })
      const dot = document.createElement('span')
      dot.className = 'dot'
      row.querySelector('.topbar__more').append(dot)
      const boxes = parts.map((el) => el.getBoundingClientRect())
      const spot = dot.getBoundingClientRect()
      const seen = {
        names: [...row.querySelectorAll('.gear')].map((el) => el.getAttribute('aria-label')).join(),
        day: said,
        tops,
        longest: middles(),
        // Одна строка текста, а не две: перенос середину не сдвигает.
        lines: boxes[1].height / parseFloat(getComputedStyle(day).fontSize),
        gap: Math.min(...boxes.slice(1).map((box, at) => box.left - boxes[at].right)),
        right: Math.max(...boxes.map((box) => box.right)),
        dot: spot.width > 0 && spot.right <= boxes.at(-1).right && spot.left >= boxes.at(-1).left,
        scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      dot.remove()
      sizes.forEach(([el]) => el.style.removeProperty('font-size'))
      text.forEach((node, at) => { node.nodeValue = now[at] })
      return seen`)
    check(
      `${width} px${times > 1 ? ', крупный шрифт' : ''}: «Сейчас», день, лупа и «⋯» — в одну строку, без прокрутки вбок — Р-122, Р-134`,
      head?.names === 'Поиск,Меню' &&
        (width > 480 ? /^[а-я]+, \d{1,2} [а-я]+$/ : /^[а-я]{2} \d{1,2} [а-я]{3}$/).test(head.day) &&
        Math.max(...head.tops) - Math.min(...head.tops) <= 4 &&
        Math.max(...head.longest) - Math.min(...head.longest) <= 4 &&
        head.lines < 2 &&
        head.gap >= 0 &&
        head.right <= width &&
        head.dot &&
        head.scroll === 0,
      JSON.stringify(head),
    )
  }
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)

  await menu('Спросить ИИ')
  const hash = await run('location.hash')
  // Записи собираются из базы — ждём, пока подпись сменится.
  for (let round = 0; round < 10 && has(await screen(), 'Собираю записи'); round++) await sleep(300)
  const ask = await screen()
  const chips = await act(`const group = document.querySelector('[role="group"][aria-label="Разделы"]')
    const copy = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Скопировать')
    return {
      sections: group ? [...group.querySelectorAll('.chip')].map((el) => el.textContent.trim()) : [],
      copy: copy ? !copy.disabled : null,
    }`)
  check(
    '«Спросить ИИ»: меню ведёт на #/ai, вопросы, период, пять разделов — Я-50 «FamilyCore»',
    hash === '#/ai' &&
      has(ask, 'Здоровье и тренировки') &&
      has(ask, 'Что смотреть дальше') &&
      has(ask, 'Свой вопрос') &&
      has(ask, '7 дней') &&
      has(ask, 'Месяц') &&
      has(ask, 'Квартал') &&
      chips?.sections.join(', ') === 'Циклы, Болезни, Измерения, Тренировки, Контент',
    `${hash}; разделы: ${chips?.sections.join(', ')}`,
  )
  check(
    '«Спросить ИИ»: записи собраны — размер текста, «Скопировать» активна',
    !has(ask, 'Собираю записи') && has(ask, 'знак') && chips?.copy === true,
    `${line(ask, 'знак')}; скопировать: ${chips?.copy}`,
  )

  // Свой период и разделы у вопроса (Я-60 «FamilyCore», Р-117). Что ушло бы
  // ИИ, видно в «Показать текст».
  const chosen = async () => {
    for (let round = 0; round < 10 && has(await screen(), 'Собираю записи'); round++) await sleep(300)
    await unfold('Показать текст')
    return act(`const labels = (selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent.trim()).join(', ')
      return {
        spans: labels('[aria-label="Период"] .chip'),
        span: labels('[aria-label="Период"] [aria-checked="true"]'),
        sections: labels('[aria-label="Разделы"] [aria-pressed="true"]'),
        text: document.querySelector('pre.prompt')?.textContent ?? '',
      }`)
  }
  const said = (each) => `${each?.span}; ${each?.sections}; ${each?.text.match(/^(Период|## ).*$/gm)?.join(' | ')}`

  const health = await chosen()
  check(
    '«Здоровье и тренировки»: сами встали «Квартал» и три раздела, четвёртый период есть — Р-117',
    health?.spans === '7 дней, Месяц, Квартал, Всё время' &&
      health.span === 'Квартал' &&
      health.sections === 'Болезни, Измерения, Тренировки' &&
      has(health.text, '## Болезни') &&
      !has(health.text, '## Контент'),
    said(health),
  )

  await act(`byText('button', 'Что смотреть дальше')?.click()`)
  await sleep(500)
  const content = await chosen()
  check(
    '«Что смотреть дальше»: сами встали «Всё время» и только «Контент», болезней в тексте нет — Р-117',
    content?.span === 'Всё время' &&
      content.sections === 'Контент' &&
      has(content.text, 'всё время') &&
      has(content.text, '## Контент') &&
      !has(content.text, '## Болезни'),
    said(content),
  )
}

/**
 * Разрешение на уведомления для адреса приложения. Без него «Проверить
 * сейчас» упирается в вопрос о разрешении, на который в безголовом
 * браузере некому ответить.
 *
 * Выдаётся из сессии самой вкладки. Через отдельное соединение с браузером
 * не работает, и молча: без контекста ответ «ok», а вкладка по-прежнему
 * видит «не спрашивали»; с контекстом вкладки браузер отвечает, что такого
 * контекста не знает. Проверено 10.09.2026 на Chrome из прогона.
 */
async function grantNotifications() {
  const reply = await send('Browser.grantPermissions', {
    origin: new URL(APP).origin,
    permissions: ['notifications'],
  })
  // Ответ с ошибкой приходит без `result` — `send` отдаёт undefined.
  return reply !== undefined
}

/** Строка экрана с образцом внутри. Для внятного отчёта о непрошедшем. */
function line(text, part) {
  const flat = (value) => value.replace(/\u00A0/g, ' ')
  return flat(text)
    .split('\n')
    .find((each) => each.toLowerCase().includes(part.toLowerCase())) ?? ''
}

// ─── Копия настоящих данных (Р-72) ─────────────────────────────────────────

/** Разворачивает все свёрнутые блоки, вложенные тоже: они появляются после внешних. */
async function unfoldAll() {
  for (let round = 0; round < 3; round++) {
    await act(`document.querySelectorAll('.fold__btn[aria-expanded="false"]').forEach((el) => el.click())`)
    await sleep(400)
  }
}

/**
 * Экраны на копии настоящих данных. Копия загружается тем же путём, что
 * у человека, — «Восстановить из копии», — и каждый экран открывается со
 * всеми развёрнутыми блоками: ошибка на кривой записи прячется именно
 * в свёрнутом. Условие прохода прежнее — ни одной ошибки в консоли.
 *
 * Данные остаются во временном профиле браузера и удаляются вместе с ним.
 * Миграции IndexedDB здесь не проверяются — копия ложится в базу текущей
 * схемы; их проверяет `npm run check:data`.
 * В `PARTS` не входит — нужен файл; потому и имя не на `…Scenario`.
 */
async function dataScreens(file) {
  await send('Runtime.enable')
  await send('Page.enable')
  await send('DOM.enable')

  await send('Page.navigate', { url: APP })
  await sleep(2000)

  await go('/settings')
  await unfold('Экспорт и импорт')
  // Поле копии, а не импорта записей: у копии в списке типов есть text/plain.
  const field = await send('Runtime.evaluate', {
    expression: `document.querySelector('input[type=file][accept*="text/plain"]')`,
  })
  const objectId = field?.result?.objectId
  check('поле «Восстановить из копии» найдено', Boolean(objectId))
  if (!objectId) return

  await send('DOM.setFileInputFiles', { files: [file], objectId })
  await sleep(3000)
  const restored = await screen()
  const loaded = /Загружено записей: (\d+)/.exec(restored.replace(/ /g, ' '))
  check('копия загрузилась через «Восстановить из копии» — Р-72', loaded !== null, loaded?.[0] ?? restored.slice(0, 160))

  const routes = ['/', '/health', '/health/summary', '/content', '/feed', '/settings', '/help']

  // Экраны позиции и эпизода — первые попавшиеся, если они есть.
  await go('/')
  // По адресу, а не по классу: у карточки болезни на «Сейчас» тот же класс.
  const item = await run(`document.querySelector('a[href^="#/cycle/"]')?.getAttribute('href') ?? ''`)
  if (item) routes.push(item.replace(/^#/, ''))
  await go('/health')
  const episode = await run(`document.querySelector('a[href^="#/episode/"]')?.getAttribute('href') ?? ''`)
  if (episode) routes.push(episode.replace(/^#/, ''))

  for (const route of routes) {
    await go(route)
    await unfoldAll()
    const text = await screen()
    // Сообщение самого экрана — «Эпизод не найден», — а не слова где угодно: они
    // есть и в «Что нового», и могут быть в записях.
    const missing = await act(`return [...document.querySelectorAll('.stub')].map((el) => el.textContent.trim())
      .find((each) => /не найден/i.test(each)) ?? null`)
    check(
      `${route} — открылся на настоящих данных, всё развёрнуто`,
      text.trim().length > 0 && !has(text, 'База не открылась') && missing === null,
      missing ?? text.replace(/\s+/g, ' ').slice(0, 80),
    )
  }
}

// ─── Начало части ──────────────────────────────────────────────────────────

/** День по часам этой машины; у браузера они те же. */
function localDay(date = new Date()) {
  const two = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/**
 * Кладёт в пустую базу то, что в одной длинной цепочке оставили бы прежние
 * сценарии, — тем же путём, что у человека, «Восстановить из копии». `sets` —
 * наборы ниже; запись с тем же id в позднем наборе заменяет прежнюю.
 */
async function seed(...sets) {
  await listen()
  await send('Page.navigate', { url: APP })
  await sleep(1000)

  const at = new Date().toISOString()
  const data = {}
  for (const set of sets) {
    for (const [store, rows] of Object.entries(set(localDay()))) {
      const byId = new Map((data[store] ?? []).map((row) => [row.id, row]))
      for (const row of rows) byId.set(row.id, { updatedAt: at, ...row })
      data[store] = [...byId.values()]
    }
  }
  const count = Object.values(data).reduce((sum, rows) => sum + rows.length, 0)
  const file = join(profile, 'seed.json')
  writeFileSync(file, JSON.stringify({ schemaVersion: 2, exportedAt: at, data }))

  // Части стартуют разом, и машина в эту минуту занята: ждём само поле и итог, а не паузу.
  const field = 'input[type=file][accept*="text/plain"]'
  const until = async (condition, step) => {
    for (let i = 0; i < 20; i++) {
      if (await run(condition)) return
      await step()
    }
    throw new Error(`начало части: копия не загрузилась, на экране — ${(await screen()).slice(0, 200)}`)
  }
  await until(`document.querySelector(${JSON.stringify(field)}) !== null`, async () => {
    await go('/settings')
    await unfold('Экспорт и импорт')
  })
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: field })
  await send('DOM.setFileInputFiles', { nodeId, files: [file] })
  await until(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ').includes('Загружено записей: ${count}')`, () => sleep(500))

  await go('/')
  await send('Page.reload')
  await sleep(1000)
}

/** После `scenario`: «Стрижка» с быстрой кнопкой, просроченный «Фильтр», по записи в «Здоровье». */
const habits = (today) => ({
  tags: [
    { id: 'seed-throat', name: 'горло', scope: 'symptom' },
    { id: 'seed-run', name: 'бег', scope: 'activity' },
  ],
  items: [
    { id: 'seed-cut', name: 'Стрижка', cat: 'Гигиена', intervalDays: null },
    { id: 'seed-filter', name: 'Фильтр', cat: 'Гигиена', intervalDays: 10 },
  ],
  cycleEvents: [
    { id: 'seed-cut-1', itemId: 'seed-cut', date: '2026-07-02', price: 1200.5 },
    { id: 'seed-cut-2', itemId: 'seed-cut', date: today, price: 700 },
    { id: 'seed-filter-1', itemId: 'seed-filter', date: '2026-07-01' },
  ],
  templates: [
    { id: 'seed-quick', label: '', kind: 'cycle', preset: { marks: [{ itemId: 'seed-cut', price: 700 }] }, order: 0 },
  ],
  episodes: [{ id: 'seed-ill', title: 'Пробный эпизод', source: 'self', start: today, end: today, symptoms: ['seed-throat'] }],
  sessions: [{ id: 'seed-session', activity: 'seed-run', date: today, durationMin: 45, note: 'полегче' }],
  measures: [{ id: 'seed-weight', metric: 'weight', date: today, value: 78.5 }],
})

/** После `contentScenario`: два просмотренных, одно без оценки, в разных месяцах. */
const watched = (today) => ({
  content: [
    { id: 'seed-anime', type: 'anime', title: 'Пробное аниме', start: today.slice(0, 7), end: today, status: 'done', score: 7.5 },
    {
      id: 'seed-second', type: 'anime', title: 'Второй фильм', end: null, status: 'done', score: null,
      start: `${today.slice(0, 4)}-${today.slice(5, 7) === '03' ? '01' : '03'}`,
    },
  ],
})

/** Для `seedRemoved`: позиция, которую удалят вместе с отметкой. */
const doomed = (today) => ({
  items: [{ id: 'seed-gone', name: 'Проба цены', cat: 'Гигиена', intervalDays: 45 }],
  cycleEvents: [{ id: 'seed-gone-1', itemId: 'seed-gone', date: today, price: 700 }],
})

/** После `settingsScenario`: категория переименована, кнопка на обе позиции, болезнь идёт, сериал смотрят. */
const settled = (today) => ({
  categories: [{ id: 'cat:гигиена', name: 'Уход', order: 0 }],
  items: habits(today).items.map((each) => ({ ...each, cat: 'Уход' })),
  cycleEvents: [
    { id: 'seed-cut-3', itemId: 'seed-cut', date: '2026-02-02' },
    { id: 'seed-filter-2', itemId: 'seed-filter', date: today },
  ],
  templates: [
    {
      id: 'seed-quick', label: '', kind: 'cycle', order: 0,
      preset: { marks: [{ itemId: 'seed-cut', price: 700 }, { itemId: 'seed-filter' }] },
    },
  ],
  episodes: [
    { id: 'seed-cough', title: 'Затянувшийся кашель', source: 'self', start: today, end: null, symptoms: [] },
    { id: 'seed-angina', title: 'Ангина', source: 'self', start: '2026-02-01', end: '2026-02-06', symptoms: ['seed-throat'] },
  ],
  content: [
    { id: 'seed-course', type: 'course', title: 'Курс из Obsidian', start: '2026-02', end: null, status: 'done', score: 8 },
    { id: 'stale-series', type: 'series', title: 'Забытый сериал', start: '2026-01', end: null, status: 'active', score: null },
  ],
})

/** После `suggestScenario`: «смотрю» пусто, в «к просмотру» — трое. */
const wished = (today) => ({
  content: [
    { ...settled(today).content[1], end: today, status: 'done' },
    ...[['5', 'Книга наугад', 'book'], ['6', 'Фильм наугад', 'film'], ['7', 'Ещё фильм наугад', 'film']].map(
      ([n, title, type]) => ({ id: `why-${n}`, type, title, start: null, end: null, status: 'planned', score: null }),
    ),
  ],
})

/** Для `unsavedScenario`: по две строки, чтобы было куда тапнуть при начатой правке. */
const typed = (today) => ({
  content: [
    { id: 'typed-wish', type: 'film', title: 'Проба премьеры', start: null, end: null, status: 'planned', score: null },
    {
      id: 'typed-weekly', type: 'series', title: 'Проба серий', start: today.slice(0, 7), end: null, status: 'active', score: null,
      release: { date: today, weekly: true },
    },
    // Давно не тронутая — её одну предложит разбор.
    {
      id: 'typed-old', type: 'book', title: 'Проба разбора', start: null, end: null, status: 'planned', score: null,
      updatedAt: new Date(Date.now() - 200 * 86_400_000).toISOString(),
    },
  ],
  measures: [
    { id: 'typed-weight', metric: 'weight', date: '2026-01-02', value: 80, note: 'утром' },
    { id: 'typed-weight-2', metric: 'weight', date: '2026-01-03', value: 81, note: 'вечером' },
  ],
  sessions: [{ id: 'typed-session', activity: 'seed-run', date: '2026-01-02', durationMin: 30, note: 'под дождём' }],
})

/** Для `twoWindowsScenario`: по записи на правку в двух окнах и по одной на удаление. */
const twice = () => ({
  items: [
    { id: 'two-item', name: 'Проба двух окон', cat: 'Гигиена', intervalDays: 30 },
    { id: 'two-priced', name: 'Проба цены в двух окнах', cat: 'Гигиена', intervalDays: 30 },
  ],
  cycleEvents: [{ id: 'two-mark', itemId: 'two-priced', date: '2026-03-10' }],
  episodes: [
    { id: 'two-ill', title: 'Болезнь в двух окнах', source: 'self', start: '2026-03-01', end: '2026-03-05', symptoms: [] },
  ],
  measures: [
    { id: 'two-weight', metric: 'weight', date: '2026-01-05', value: 90, note: 'вес в двух окнах' },
    { id: 'two-weight-gone', metric: 'weight', date: '2026-01-06', value: 91, note: 'вес удалят' },
    { id: 'two-pressure', metric: 'bp', date: '2026-01-05', value: 120, value2: 80, note: 'давление в двух окнах' },
  ],
  sessions: [
    { id: 'two-session', activity: 'seed-run', date: '2026-01-05', durationMin: 40, note: 'бег в двух окнах' },
    { id: 'two-session-gone', activity: 'seed-run', date: '2026-01-06', durationMin: 41, note: 'бег удалят' },
  ],
  content: [
    { id: 'two-film', type: 'film', title: 'Фильм в двух окнах', start: '2026-03', end: null, status: 'done', score: null },
  ],
})

/** Для `unsavedCyclesScenario`: две группы в одной категории, позиция на удаление, кнопка с ценой. */
const drafted = () => ({
  items: [
    { id: 'draft-1', name: 'Проба правки', cat: 'Гигиена', group: 'Первая', intervalDays: 30 },
    { id: 'draft-2', name: 'Проба соседа', cat: 'Гигиена', group: 'Вторая', intervalDays: 30 },
    { id: 'draft-gone', name: 'Проба удаления', cat: 'Гигиена', intervalDays: 45 },
  ],
  cycleEvents: [
    { id: 'draft-mark-1', itemId: 'draft-1', date: '2026-01-10' },
    { id: 'draft-mark-2', itemId: 'draft-1', date: '2026-02-10', price: 1200 },
  ],
  templates: [
    {
      id: 'seed-quick', label: '', kind: 'cycle', order: 0,
      preset: { marks: [{ itemId: 'draft-1', price: 700 }, { itemId: 'draft-2' }] },
    },
  ],
})

const seedHabits = () => seed(habits)
const seedTyped = () => seed(habits, typed, twice)
const seedDrafted = () => seed(habits, drafted)
const seedWatched = () => seed(habits, watched)
/** После `inputScenario`. Удаляется кнопкой: надгробие без живой записи копия не принимает. */
const seedRemoved = async () => {
  await seed(habits, watched, doomed)
  await go('/cycle/seed-gone')
  await act(`byText('button', 'Удалить')?.click()`)
  await sleep(300)
  await act(`byText('button', 'Удалить и отметки')?.click()`)
  await sleep(800)
}
const seedSettled = () => seed(habits, watched, settled)
const seedWished = () => seed(habits, watched, settled, wished)

/**
 * Валюта цен (Р-135): выбрали — знак сменился на экранах без перезапуска, числа
 * прежние; настройка — на устройстве, не в записях. В конце — снова «₽».
 */
async function currencyScenario() {
  const updatedAt = new Date().toISOString()
  await restore('currency.json', {
    items: [{ id: 'coin', updatedAt, name: 'Проба валюты', cat: 'Гигиена', intervalDays: null }],
    cycleEvents: [{ id: 'coin-mark', updatedAt, itemId: 'coin', date: '2026-02-01', price: 1900.5 }],
  })
  const saved = () =>
    run(`new Promise((resolve, reject) => {
      const request = indexedDB.open('dnevniki')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const row = request.result.transaction('settings').objectStore('settings').get('currency')
        row.onsuccess = () => {
          request.result.close()
          resolve(row.result?.value ?? null)
        }
        row.onerror = () => reject(row.error)
      }
    })`)
  const field = `document.querySelector('input[name="currency"]')`
  const section = () => run(`${field}.closest('section').innerText`)
  const typed = (text) => step(`set(${field}, ${JSON.stringify(text)}); byText('button', 'Сохранить').click()`)

  await go('/settings')
  await unfold('Валюта')
  const about = await section()
  check(
    '«Валюта»: сказано, что цены не пересчитываются и что выбор — на каждом устройстве — Р-135',
    has(about, 'не пересчитываются') && has(about, 'на каждом устройстве отдельно'),
    about.replace(/\s+/g, ' '),
  )

  await click('.chip', '€')
  await go('/cycle/coin')
  const item = await screen()
  const hint = await run(`document.querySelector('input[placeholder^="цена"]')?.placeholder`)
  await step(`set(document.querySelector('input[placeholder^="цена"]'), '€700'); byText('button', 'Добавить').click()`)
  const added = (await storedAll('cycleEvents')).filter((each) => each.itemId === 'coin').map((each) => each.price)
  await go('/feed')
  const feed = await screen()
  check(
    'выбрали «€» — позиция, подсказка поля и «Лента» в евро, числа прежние — Р-135',
    has(item, '1 900,50 €') && !has(item, '₽') && hint === 'цена, €' && has(feed, '1 900,50 €') && !has(feed, '₽'),
    `«${hint}»; ${item.replace(/\s+/g, ' ').slice(0, 300)}`,
  )
  check('цена со знаком своей валюты записана числом — Р-135', added.sort().join() === '1900.5,700', added.join())

  await go('/settings')
  await typed('12')
  const refused = await section()
  const kept = await run(`${field}.value`)
  check(
    'не валюта — замечание под полем, набранное на месте, записана прежняя — Р-135',
    has(refused, 'Валюта — знак или буквы') && kept === '12' && (await saved()) === '€',
    `«${kept}», записана ${await saved()}; ${refused.replace(/\s+/g, ' ')}`,
  )
  await typed('zł')
  await send('Page.reload')
  await sleep(2000)
  await go('/cycle/coin')
  const restarted = await screen()
  check(
    'своя валюта пережила перезапуск — Р-135',
    (await saved()) === 'zł' && has(restarted, '1 900,50 zł'),
    restarted.replace(/\s+/g, ' ').slice(0, 200),
  )

  // Соседнее окно: записало в базу и сказало своим каналом.
  await run(`new Promise((resolve, reject) => {
    const request = indexedDB.open('dnevniki')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('settings', 'readwrite')
      tx.objectStore('settings').put({ key: 'currency', value: '₽' })
      tx.onerror = () => reject(tx.error)
      tx.oncomplete = () => {
        request.result.close()
        const neighbour = new BroadcastChannel('dnevniki:currency')
        neighbour.postMessage(null)
        setTimeout(() => resolve(neighbour.close()), 300)
      }
    }
  })`)
  const fromNeighbour = await screen()
  check(
    'валюту сменили в соседнем окне — открытый экран показал её сразу — Р-135',
    has(fromNeighbour, '1 900,50 ₽') && !has(fromNeighbour, 'zł'),
    fromNeighbour.replace(/\s+/g, ' ').slice(0, 200),
  )
}

// ─── Прогон ────────────────────────────────────────────────────────────────

/**
 * Части прогона: идут разом, у каждой свой браузер и пустая база, внутри —
 * шаги подряд. Каждый `…Scenario` — ровно в одной части, забытый роняет прогон.
 *
 * Новый сценарий — в конец той части, чьи данные ему нужны; своих данных
 * не ждёт — в самую короткую (время частей — в конце вывода). Сценарии
 * одной части видят записи друг друга, разных — нет.
 */
const PARTS = {
  // Пустая база: приветствие, циклы, «Здоровье».
  base: [listen, scenario],
  content: [seedHabits, contentScenario, filmScenario],
  // Поиск кладёт 120 записей и не убирает — последним.
  input: [seedWatched, inputScenario, searchScenario],
  settings: [seedRemoved, settingsScenario, namesScenario, cycleSearchScenario, currencyScenario],
  // «Что посмотреть» досматривает всё, что осталось в «смотрю» от двух первых.
  watching: [seedSettled, closedScenario, scoreScenario, suggestScenario, seenScenario],
  release: [seedWished, releaseScenario, triageScenario, pauseScenario, cardScenario],
  // Отдельно: ему нужен пустой разбор, а разбор списка оставляет записи, если споткнулся.
  question: [seedWished, questionScenario, restoredScenario, oddDateScenario],
  // Отдельно: ходит по всем формам двух разделов — самый долгий из сценариев.
  unsaved: [seedTyped, unsavedScenario, twoWindowsScenario],
  // Отдельно по той же причине: все формы циклов и названий.
  cycles: [seedDrafted, unsavedCyclesScenario],
  tap: [seedWished, findScenario, tapScenario, offlineScenario],
  // Соседа в общую базу кладёт «Рядом», демо проверяет, что там его не видно.
  demo: [seedWished, nearbyScenario, demoScenario],
}

// Собираем сами, а не полагаемся на dist от прошлого раза. Прогон,
// который молча проверяет вчерашнюю сборку, хуже отсутствующего:
// он показывает зелёное на сломанном коде. Проверено — так и вышло,
// когда сборка была отдельным шагом.
const buildApp = () => build({ root: ROOT, logLevel: 'warn' })

// Настоящие данные — одним процессом, без частей: файл нужен только здесь.
if (DATA !== null) {
  if (!existsSync(DATA)) throw new Error(`Файла копии нет: ${DATA}`)
  await buildApp()
}
const steps = DATA === null ? await splitRun(import.meta.url, PARTS, buildApp) : [() => dataScreens(DATA)]

let server
let browser
let profile

process.on('exit', () => browser?.kill())

try {
  server = await startServer()
  profile = mkdtempSync(join(tmpdir(), 'dnevniki-smoke-'))
  browser = spawn(
    findBrowser(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      // Пустой временный профиль: своей базы у прогона нет и быть не должно.
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  await connect(await pageSocket())
  await runSteps(steps, checks)
} catch (failure) {
  problems.push(failure instanceof Error ? failure.message : String(failure))
} finally {
  socket?.close()
  browser?.kill()
  await server?.close()
}

// Браузер отпускает профиль не мгновенно, и на Windows удаление сразу
// после kill падает с EPERM. Не удалось — не беда: это папка во временных.
await sleep(500)
if (profile) {
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // Останется до следующей уборки временных файлов.
  }
}

const failed = checks.filter((each) => !each.passed)

for (const each of checks) {
  console.log(`${each.passed ? '  ok' : 'НЕТ '} ${each.what}${each.seen ? ` — ${each.seen}` : ''}`)
}

if (problems.length > 0) {
  console.log('\nБраузер сообщил об ошибках:')
  for (const problem of problems) console.log(`  ${problem}`)
}

const bad = failed.length > 0 || problems.length > 0
console.log(
  bad
    ? `\nЧасть не прошла: проверок ${checks.length}, не сошлось ${failed.length}, ошибок ${problems.length}`
    : `\nЧасть прошла: ${checks.length} проверок, ошибок нет`,
)

if (DATA === null) await reportPart(checks, problems)

process.exit(bad ? 1 : 0)
