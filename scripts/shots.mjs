/**
 * Снимки всех экранов на демо-данных и замер вёрстки.
 *
 * Прогон (`smoke.mjs`) отвечает на вопрос «работает ли», а на вопрос
 * «не вылезла ли вёрстка» не отвечает никто: на экран смотрят глазами.
 * Здесь оба ответа: PNG каждого экрана в `shots/` — для глаз, замер на
 * шести ширинах — для того, что глаз пропустит.
 *
 * Запуск: `npm run shots`; часть экранов — `npm run shots -- health`: все,
 * чьё имя начинается с этого слова. Собирает сам, как прогон.
 *
 * Данные — только демо приложения (Я-44 «FamilyCore»): пустой временный
 * профиль браузера, вход кнопкой «Открыть демо». Адрес GitHub закрыт,
 * обращение к нему — ошибка.
 *
 * Два запуска подряд дают одинаковые картинки: часы страницы стоят на
 * `NOW`, случайность — от постоянного зерна, время сборки — тоже `NOW`.
 *
 * Код выхода 1 — новое нарушение вёрстки, ошибка в консоли или экран,
 * который не открылся. Нарушения, которые уже были, — в `KNOWN`.
 *
 * Обвязка браузера — короткая копия из `smoke.mjs`: почему не Playwright,
 * сказано там же.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'shots')

/** Свой порт отладки: у прогона — 9333, и они могут идти одновременно. */
const DEBUG_PORT = 9334

/** День и час, на которых стоят часы страницы: полдень по `ZONE`. */
const NOW = '2026-12-22T09:00:00.000Z'
const ZONE = 'Europe/Moscow'

/**
 * Экраны. `name` — начало имени файла и слово для запуска части; `route` —
 * адрес. Экран одной записи адреса заранее не знает: `link` — начало адреса
 * ссылки, `from` — экран, на котором берётся первая такая. `tap` — кнопка,
 * которую нажать, открыв экран: первая с такой надписью; `then` — что нажать
 * следом, `first` — чип, который нажать до неё. `form` — кнопка,
 * которая раскрывает форму: в кадре форма, в базу ничего не пишется. `fill` —
 * шаги ввода, который не поймут: в кадре замечания под полями, в базу тоже
 * ничего. `steps` — такие же шаги, но к виду без замечаний: что должно
 * появиться, называет `expected`. Все они снимаются только как открылись,
 * зато в обеих темах. `unfold` — сперва раскрыть блоки «Сейчас», которые
 * открываются свёрнутыми (Р-122); `dark` — тёмная тема и у обычного экрана,
 * на обеих ширинах; `large` — ещё и первый экран на узких телефонах, обычным
 * и крупным шрифтом.
 *
 * Экраны с `form` и `fill` стоят раньше раскрытых соседей: что раскрыто, устройство
 * помнит, и чужие таблицы попали бы в кадр. «Сейчас» — наоборот, первым:
 * у него в кадре как раз свёрнутое.
 */
const SCREENS = [
  // Меню «⋯» поверх фразы (Р-122): базы не трогает, блоки ещё свёрнуты.
  {
    name: 'today-menu',
    route: '/',
    steps: [`document.querySelector('.topbar__more').click()`],
    expected: '.topbar__item',
  },
  // Лупа в шапке (Р-134): сама шапка — пока блоки свёрнуты, найденное, пустое поле.
  { name: 'today-loupe', route: '/', steps: ['void 0'], expected: '.topbar .search-open', large: true },
  { name: 'today', route: '/', dark: true },
  {
    name: 'today-search',
    route: '/',
    steps: [
      `document.querySelector('.search-open').click()`,
      `set(document.querySelector('.search-over .search'), 'ст')`,
    ],
    expected: '.search-over .cycle + .cycle',
    large: true,
  },
  {
    name: 'today-search-empty',
    route: '/',
    steps: [`document.querySelector('.search-open').click()`],
    expected: '.search-over .cycles:empty',
    large: true,
  },
  {
    name: 'today-notes',
    route: '/',
    unfold: true,
    fill: [
      `press('Добавить позицию')`,
      `const form = document.querySelector('form')
       set(form.querySelector('input'), 'Фильтр')
       set(form.querySelector('[placeholder="по истории"]'), '4,5')`,
      `press('Добавить')`,
    ],
  },
  // После «Досмотрел»: запись на месте с «Отменить» (Р-104).
  { name: 'today-closed', route: '/', unfold: true, tap: 'Досмотрел' },
  // И с оценкой из ряда (Р-107): число и половинка подсвечены.
  { name: 'today-rated', route: '/', unfold: true, tap: 'Досмотрел', then: ['8', '8,5'] },
  {
    name: 'cycle-notes',
    from: '/',
    link: '#/cycle/',
    fill: [
      `const form = section('Отметка задним числом')
       set(form.querySelector('input[type=date]'), '')
       set(form.querySelector('.price-input'), 'семьсот')
       set(section('Позиция').querySelector('[placeholder="по истории"]'), '4,5')`,
      `press('Добавить', section('Отметка задним числом'))
       press('Сохранить', section('Позиция'))`,
    ],
  },
  // Раскрытый ряд «Отложить» с замечанием под датой (Р-118).
  {
    name: 'cycle-pause',
    from: '/',
    link: '#/cycle/',
    fill: [`press('Отложить')`, `press('Отложить', document.querySelector('.pause form'))`],
  },
  // Непонятая цена осталась в поле, под ней замечание (Р-126). Окна у браузера
  // нет, и уход с поля приходится назвать событием.
  {
    name: 'cycle-price',
    from: '/',
    link: '#/cycle/',
    fill: [
      `document.querySelector('[aria-label^="Цена отметки"]').click()`,
      `const price = document.querySelector('.stats .price-input')
       set(price, '1500 с чаевыми')
       price.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
    ],
  },
  { name: 'cycle', from: '/', link: '#/cycle/' },
  {
    name: 'health-notes',
    route: '/health',
    fill: [
      `press('Записать тренировку')
       press('Давление')`,
      `const session = document.querySelector('[placeholder="мин"]').closest('form')
       set(session.querySelector('input[type=date]'), '')
       set(session.querySelector('[placeholder="мин"]'), '40 мин')
       set(session.querySelector('[placeholder="км"]'), 'пять')
       const measure = document.querySelector('[placeholder="низ"]').closest('form')
       set(measure.querySelector('input[type=date]'), '')
       set(measure.querySelector('[placeholder="низ"]'), 'много')`,
      `press('Записать', document.querySelector('[placeholder="мин"]').closest('form'))
       press('Записать', document.querySelector('[placeholder="низ"]').closest('form'))`,
    ],
  },
  // Необычная дата (Р-129): вопрос на месте кнопок — в ряду измерения и в форме болезни, где он о двух датах.
  {
    name: 'health-odd-date',
    route: '/health',
    steps: [
      `press('Завести эпизод')`,
      `const measure = [...document.querySelectorAll('form.row')].find((el) => el.querySelector('.price-input'))
       set(measure.querySelector('input[type=date]'), '2062-12-22')
       set(measure.querySelector('.price-input'), '77,4')
       const episode = document.querySelector('form.form')
       set(episode.querySelector('input'), 'ОРВИ')
       const [start, end] = episode.querySelectorAll('input[type=date]')
       set(start, '1206-12-01')
       set(end, '1206-12-05')`,
      `press('Записать')`,
      `press('Завести')`,
    ],
    expected: '.row > .odd-date',
  },
  { name: 'health-new', route: '/health', form: 'Завести эпизод' },
  { name: 'health', route: '/health' },
  { name: 'health-summary', route: '/health/summary' },
  {
    name: 'episode-notes',
    from: '/health',
    link: '#/episode/',
    fill: [
      `const [start, end] = document.querySelectorAll('form input[type=date]')
       set(start, '2026-06-10')
       set(end, '2026-06-09')`,
      `press('Сохранить')`,
    ],
  },
  { name: 'episode', from: '/health', link: '#/episode/' },
  {
    name: 'content-notes',
    route: '/content',
    fill: [
      `press('Добавить запись')`,
      `set(document.querySelector('form input'), 'Новая запись')
       set(document.querySelector('.score-input'), '8/10')`,
      `press('Добавить')`,
    ],
  },
  { name: 'content', route: '/content' },
  // Новый фильм (Р-130): одна дата с «сегодня» и «вчера», под ней ряд оценок.
  {
    name: 'content-film',
    route: '/content',
    steps: [
      `press('Добавить запись')`,
      `const form = document.querySelector('form')
       press('Фильм', form)
       set(form.querySelector('input'), 'Бумажный змей')`,
      `press('8', document.querySelector('form'))`,
    ],
    expected: 'form .score-row .chip--on',
  },
  // Лупа в шапке (Р-133): сама шапка, найденное во всех статусах, ничего не нашлось.
  { name: 'content-loupe', route: '/content', steps: ['void 0'], expected: '.search-open', large: true },
  {
    name: 'content-search',
    route: '/content',
    steps: [
      `document.querySelector('.search-open').click()`,
      `set(document.querySelector('.search-over .search'), 'а')`,
      `press('Северный маяк')`,
    ],
    expected: '.search-over .entry__more',
    large: true,
  },
  {
    name: 'content-search-none',
    route: '/content',
    steps: [
      `document.querySelector('.search-open').click()`,
      `set(document.querySelector('.search-over .search'), 'Высокопревосходительствующий')`,
    ],
    expected: '.search-over .cycles:empty',
    large: true,
  },
  // «Что посмотреть» (Р-108): под предложениями с причиной — случайные.
  {
    name: 'content-suggest',
    route: '/content',
    steps: [`press('3 случайных')`],
    expected: '.suggest .btn + .cycles .cycle',
  },
  // Единственный фильм демо выходит завтра: строка вместо кнопки, чип на месте (Р-115).
  {
    name: 'content-suggest-ahead',
    route: '/content',
    steps: [`press('Фильм')`],
    expected: '.suggest > .chips + p.muted',
  },
  // «Когда выходит» (Р-109): у «смотрю» первыми дни недели, у «к просмотру» — дата.
  {
    name: 'content-release-notes',
    route: '/content',
    fill: [
      `press('Звёздный почтальон')`,
      `press('Когда выходит')`,
      `set(document.querySelector('.release input[inputmode="numeric"]'), 'полсезона')`,
      `press('Записать')
       press('Записать дату')`,
    ],
  },
  // В поле — только месяц, а тапнули день недели: не записано ничего (Р-113).
  {
    name: 'content-release-unwritten',
    route: '/content',
    fill: [
      `press('Звёздный почтальон')`,
      `press('Когда выходит')`,
      `press('Только месяц')`,
      `set(document.querySelector('.release input[type=month]'), '2027-04')`,
      `press('Ср')`,
    ],
  },
  {
    name: 'content-release',
    route: '/content',
    steps: [`press('Звёздный почтальон')`, `press('Когда выходит')`],
    expected: '.release .chip--on',
  },
  {
    name: 'content-release-planned',
    route: '/content',
    steps: [`press('Северный маяк, 2 сезон')`, `press('Когда выходит')`],
    expected: '.release > .release__date:first-child',
  },
  // Дата набрана, а тапнули по названию: карточка сперва спрашивает (Р-127).
  {
    name: 'content-release-leave',
    route: '/content',
    steps: [
      `press('Северный маяк, 2 сезон')`,
      `press('Когда выходит')`,
      `set(document.querySelector('.release input[type=date]'), '2027-04-12')`,
      `press('Северный маяк, 2 сезон')`,
    ],
    expected: 'dialog.leave[open]',
  },
  // «К просмотру» в «Записях»: что скоро выходит — сверху (Р-110).
  {
    name: 'content-planned',
    route: '/content',
    steps: [`press('к просмотру')`],
    expected: '.month-group .release-line',
  },
  { name: 'content-closed', route: '/content', tap: 'Досмотрел' },
  // Фильм из «к просмотру» после «Посмотрел» и оценки, рядом — сериал с «Начал» (Р-131).
  { name: 'content-seen', route: '/content', first: 'к просмотру', tap: 'Посмотрел', then: ['8'] },
  { name: 'feed', route: '/feed' },
  { name: 'settings', route: '/settings' },
  { name: 'help', route: '/help' },
  { name: 'ai', route: '/ai' },
  // Вопрос со своим периодом (Р-117); выбрано руками другое — «Выбрать подходящее».
  {
    name: 'ai-content',
    route: '/ai',
    steps: [`press('Что смотреть дальше')`],
    expected: '[aria-label="Период"] .chip--on:last-child',
  },
  {
    name: 'ai-fits',
    route: '/ai',
    steps: [`press('Что смотреть дальше')`, `press('Месяц')`, `press('Болезни')`],
    expected: '.chips + p.muted + .btn',
  },
  // Разбор «к просмотру» (Р-112): повтор, следующая карточка с «Вернуть», конец.
  // Повтор заводится здесь же, а второй шаг его убирает: в демо повторов нет.
  {
    name: 'content-triage',
    route: '/content',
    steps: [
      `press('Добавить запись')`,
      `const form = document.querySelector('form')
       press('Фильм', form)
       press('к просмотру', form)
       set(form.querySelector('input'), 'Последний трамвай')
       set(form.querySelector('textarea'), 'Советовали на работе: смотреть вечером и без пересказов')`,
      `press('Добавить', document.querySelector('form'))`,
      `press('к просмотру')`,
      `document.querySelector('.triage-open').click()`,
    ],
    expected: '.triage__repeat',
  },
  {
    name: 'content-triage-next',
    route: '/content',
    steps: [`press('к просмотру')`, `document.querySelector('.triage-open').click()`, `press('Убрать')`],
    expected: '.triage__last',
  },
  {
    name: 'content-triage-done',
    route: '/content',
    steps: [`press('к просмотру')`, `document.querySelector('.triage-open').click()`, `press('Жду')`],
    expected: '.triage [role="status"]',
  },
  // «Без оценки»: ряд стоит и на карточке. Закрытой на экране записи там нет
  // (Р-113), а в демо всё оценено, — поэтому запись заводится здесь же, ближе к концу.
  {
    name: 'content-unrated',
    route: '/content',
    steps: [
      `press('Добавить запись')`,
      `const form = document.querySelector('form')
       press('Фильм', form)
       press('просмотрено', form)
       set(form.querySelector('input'), 'Дом у переправы')`,
      `press('Добавить', document.querySelector('form'))`,
      `press('Без оценки')`,
    ],
    expected: '.score-row',
  },
  // «Правка» просмотренного фильма (Р-130): тоже одна дата. Фильм заводится здесь же.
  {
    name: 'content-film-edit',
    route: '/content',
    steps: [
      `press('Добавить запись')`,
      `const form = document.querySelector('form')
       press('Фильм', form)
       set(form.querySelector('input'), 'Бумажный змей')`,
      `press('Добавить', document.querySelector('form'))`,
      `press('Бумажный змей')`,
      `press('Правка')`,
    ],
    expected: 'form .chip--today + .chip--today',
  },
  // «Сейчас» с пустым «смотрю»: строка «Что посмотреть» (Р-108). Последним:
  // оба «смотрю» демо здесь досматриваются, и остальные экраны их лишились бы.
  {
    name: 'today-suggest',
    route: '/',
    unfold: true,
    steps: [
      `press('Досмотрел')`,
      `press('Досмотрел')`,
      `location.hash = '/feed'`,
      `location.hash = '/'`,
      `unfoldToday()`,
    ],
    expected: '.watch .reason',
  },
  // «Отметить» в карточке, а не в «Заголовке», — она на месте с «Отмечено» (Р-114).
  // Быстрая кнопка перед этим — чтобы в «Скоро» было не одно название.
  // В конце: отметки остаются в демо-базе.
  {
    name: 'today-marked',
    route: '/',
    unfold: true,
    steps: [
      `press('Бельё и фильтр')`,
      `const marks = [...document.querySelectorAll('li.cycle .mark')]
       marks.find((el) => el.textContent.trim() === 'Отметить').click()`,
    ],
    expected: '.soon a + a',
  },
  // Отложенная (Р-118): экран позиции и раскрытый блок «Отложено» на «Сейчас».
  // Совсем последними: отложенное тоже остаётся в демо-базе.
  {
    name: 'cycle-paused',
    from: '/',
    link: '#/cycle/',
    steps: [`press('Отложить')`, `document.querySelector('.pause .chip').click()`],
    expected: '.cycle--paused .pause__links button + button',
  },
  {
    name: 'today-paused',
    route: '/',
    steps: [
      `document.querySelector('a[href^="#/cycle/"]').click()`,
      `press('Отложить')`,
      `document.querySelector('.pause .chip').click()`,
      `location.hash = '/'`,
      `press('Отложено')`,
    ],
    expected: '.cycle--paused .pause__links button',
  },
  // Лупа находит архивную и отложенную (Р-134): в архив уходит первая со своего
  // экрана и в демо-базе остаётся, отложена она шагом выше.
  {
    name: 'today-search-archived',
    route: '/',
    steps: [
      `document.querySelector('a[href^="#/cycle/"]').click()`,
      `press('В архив')`,
      `location.hash = '/'`,
      `document.querySelector('.search-open').click()`,
      // Есть в каждой категории или названии демо: какая позиция первая, решает срок.
      `set(document.querySelector('.search-over .search'), 'а')`,
    ],
    expected: '.search-over .cycle__cat--archived',
  },
  // Сезон, который копят (Р-120): у одного середина, другой вышел вчера целиком.
  // Оба заводятся здесь и остаются в демо-базе — поэтому в самом конце. В
  // «Записях» строка есть у обоих, в «Выходит» — только у вышедшего.
  {
    name: 'season-card',
    route: '/content',
    steps: [
      `press('к просмотру')`,
      ...season('Дальний рейс', 12),
      ...season('Хроники северного побережья', 3),
      `location.hash = '/feed'`,
      `location.hash = '/content'`,
      `press('к просмотру')`,
    ],
    expected: '.month-group .release-line',
  },
  { name: 'season-today', route: '/', unfold: true, steps: [`location.hash = '/'`], expected: '.watch__title--full' },
  // Слить отказались — название осталось в поле с замечанием; так же цена
  // в кнопке (Р-126). После «Настроек»: свёрнутость разделов здесь меняется.
  // Открывается через «Ленту»: до первого шага раскрыты все разделы, а в них
  // есть слова «не найден», по которым узнаётся неоткрывшийся экран.
  {
    name: 'settings-names',
    route: '/feed',
    fill: [
      `location.hash = '/settings'`,
      `document.querySelectorAll('.fold__btn[aria-expanded="true"]').forEach((el) => el.click())`,
      `const names = ['Быстрые кнопки', 'Категории и названия']
       names.forEach((name) => press(name))`,
      // Подраздел помнит своё: свёрнут он или нет, зависит от того, раскрывали ли «Настройки» раньше.
      `const inner = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Циклы')
       if (inner.getAttribute('aria-expanded') === 'false') inner.click()`,
      `window.confirm = () => false
       const field = document.querySelector('[aria-label^="Название категории"]')
       set(field, document.querySelectorAll('[aria-label^="Название категории"]')[1].value)
       const price = document.querySelector('.quick__card .price-input')
       set(price, 'семьсот')`,
      `const typed = [document.querySelector('[aria-label^="Название категории"]'), document.querySelector('.quick__card .price-input')]
       typed.forEach((el) => el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))`,
    ],
  },
  // Валюта цен (Р-135): набрано не то — замечание под полем, валюта прежняя.
  {
    name: 'settings-currency',
    route: '/feed',
    fill: [
      `location.hash = '/settings'`,
      `document.querySelectorAll('.fold__btn[aria-expanded="true"]').forEach((el) => el.click())`,
      `press('Валюта')`,
      `set(document.querySelector('input[name="currency"]'), '12')
       press('Сохранить')`,
    ],
  },
  // Запись удалили в другом окне, пока её правят (Р-128). Удалённое из демо-базы
  // не возвращается — поэтому последними.
  {
    name: 'gone-measure',
    route: '/health',
    steps: [
      `document.querySelector('tr.tap').click()`,
      `set(document.querySelector('.stats form textarea'), 'после отпуска')`,
      removedElsewhere('measures', `each.metric === 'weight' && each.value === 77.3`),
      `press('Сохранить', document.querySelector('.stats form'))`,
    ],
    expected: 'form [role="alert"] .btn',
  },
  {
    name: 'gone-item',
    from: '/',
    link: '#/cycle/',
    steps: [
      `set(section('Позиция').querySelector('input'), 'Новое название')`,
      removedElsewhere('items', `location.hash.endsWith(each.id)`),
      `press('Сохранить', section('Позиция'))`,
    ],
    expected: 'form [role="alert"] .btn',
  },
  // Фильм во фразе сверху и в «Ещё ждёшь?» (Р-132): в демо такого нет, поэтому
  // весь прежний контент демо-базы здесь удаляется, — после них снимать нечего.
  {
    name: 'today-film',
    route: '/feed',
    steps: [onlyFilms(), `location.hash = '/'`],
    expected: '.headline__lead + .headline__detail + .headline__acts .btn--primary',
  },
  {
    name: 'today-film-done',
    route: '/',
    steps: [`press('Посмотрел', document.querySelector('.headline'))`],
    expected: '.headline__lead--done',
  },
  // Позиция с ценами в своей валюте (Р-135). Валюта остаётся выбранной — последним.
  {
    name: 'cycle-currency',
    route: '/',
    unfold: true,
    steps: [
      `window.was = [...document.querySelectorAll('a[href^="#/cycle/"]')].find((el) => el.textContent.trim() === 'Стрижка').hash
       location.hash = '/settings'`,
      `const fold = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Валюта')
       if (fold.getAttribute('aria-expanded') === 'false') fold.click()`,
      `press('zł')`,
      `location.hash = window.was`,
    ],
    expected: 'input[placeholder="цена, zł"]',
  },
]

/**
 * Шаг: вместо всего контента — два давних фильма «к просмотру», об одном спросят,
 * другой предложат. День внесения берётся из `id`, и он нужен старый. Память
 * «Заголовка» — будто вчера крупно было «пора»: сегодня очередь предложения.
 */
function onlyFilms() {
  const films = [
    { id: '01M10000000000000000000001', updatedAt: '2026-08-25T09:00:00.000Z', title: 'Долгая переправа' },
    { id: '01M30000000000000000000002', updatedAt: '2026-09-19T09:00:00.000Z', title: 'Последний маяк' },
  ].map((each) => ({ ...each, type: 'film', start: null, end: null, status: 'planned', score: null }))
  return `return new Promise((done, fail) => {
    const request = indexedDB.open('dnevniki-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['content', 'settings'], 'readwrite')
      const rows = tx.objectStore('content')
      rows.getAll().onsuccess = ({ target }) => {
        const films = ${JSON.stringify(films)}
        const gone = target.result.map((each) => ({ ...each, deleted: true }))
        for (const each of [...gone, ...films]) rows.put(each)
      }
      tx.objectStore('settings').put({ key: 'headline', value: { day: '2026-12-21', lead: 'cycle:x', kind: 'due' } })
      tx.onabort = () => fail(tx.error)
      tx.oncomplete = () => { request.result.close(); done() }
    }
  })`
}

/** Шаг: другое окно удалило запись — надгробие в базе и весть по каналу ядра (Я-66). */
function removedElsewhere(store, which) {
  return `return new Promise((done, fail) => {
    const request = indexedDB.open('dnevniki-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const base = request.result
      const tx = base.transaction('${store}', 'readwrite')
      const rows = tx.objectStore('${store}')
      rows.getAll().onsuccess = ({ target }) =>
        target.result.filter((each) => ${which}).forEach((each) => rows.put({ ...each, deleted: true }))
      tx.oncomplete = () => {
        base.close()
        const channel = new BroadcastChannel('dnevniki-demo:changed')
        channel.postMessage(['${store}'])
        channel.close()
        done()
      }
    }
  })`
}

/** Шаги: завести в «к просмотру» сериал с 7 декабря по понедельникам. */
function season(title, count) {
  return [
    `press('Добавить запись')`,
    `const form = document.querySelector('form')
     press('Сериал', form)
     press('к просмотру', form)
     set(form.querySelector('input'), '${title}')`,
    `press('Добавить', document.querySelector('form'))`,
    `press('${title}')`,
    `press('Когда выходит')`,
    `set(document.querySelector('.release input[type=date]'), '2026-12-07')`,
    `press('Пн')`,
    `set(document.querySelector('.release input[inputmode="numeric"]'), '${count}')`,
    `press('Записать')`,
    `press('${title}')`,
  ]
}

/** Раздел «Напоминания» с включённым звонком: свой шаг, `visitBell`. */
const BELL = 'settings-bell'

/** Приветствие первого запуска (Р-70): до входа в демо, свой шаг, `visitWelcome`. */
const WELCOME = 'welcome'

/** «Найти дату выхода» на подставной базе: свой шаг, `visitFind`. */
const FIND = 'content-find'

/** «Рядом» с подставными соседями: свой шаг, `visitNearby`. */
const NEARBY = 'nearby'

/**
 * Сервер «Звонка» — настоящий, и снимкам к нему нельзя. Адрес закрыт у всего
 * браузера, а не у страницы: план досылает и работник, мимо её запретов.
 */
const NO_SERVER = '--host-resolver-rules=MAP zvonok.goigolden88.workers.dev ~NOTFOUND'

/** Ширины замера. До 1000 px окно — телефон или планшет, шире — компьютер. */
const WIDTHS = [320, 360, 390, 768, 1280, 1920]

/** На каких ширинах снимать: `open` — как открылся, `unfolded` — всё раскрыто. */
const SHOT_WIDTHS = { open: [360, 1280], unfolded: [360] }

/**
 * Нарушения, которые были до этого скрипта: печатаются, но не валят.
 * Элемент — ровно так, как его называет вывод. Починили — строку убрать,
 * иначе то же нарушение вернётся незамеченным.
 */
const KNOWN = [
  // «Смотрю сейчас»: название с многоточием.
  { screen: 'today-notes', widths: [320], element: 'a.watch__title «Звёздный почтальон»' },
  { screen: 'today', widths: [320], element: 'a.watch__title «Звёздный почтальон»' },
  { screen: 'today-closed', widths: [320], element: 'a.watch__title «Звёздный почтальон»' },
  { screen: 'today-rated', widths: [320], element: 'a.watch__title «Звёздный почтальон»' },
  { screen: 'season-today', widths: [320], element: 'a.watch__title «Звёздный почтальон»' },
  // «Быстрые кнопки»: названия вещей наезжают на цену.
  { screen: 'settings', widths: [320], element: 'span.quick__item «Смена постельного белья»' },
  { screen: 'settings', widths: [320], element: 'span.quick__item «Картридж, первая ступень»' },
  { screen: 'settings-names', widths: [320], element: 'span.quick__item «Смена постельного белья»' },
  { screen: 'settings-names', widths: [320], element: 'span.quick__item «Картридж, первая ступень»' },
]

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

// ─── Запуск ────────────────────────────────────────────────────────────────

let app = ''

function findBrowser() {
  const found = BROWSERS.find((path) => path && existsSync(path))
  if (!found) throw new Error('Браузер на Chromium не найден. Укажите путь в переменной CHROME_PATH.')
  return found
}

/** Сборка и просмотр. Время сборки видно в «Настройках», поэтому и оно стоит. */
async function startServer() {
  await build({ root: ROOT, logLevel: 'warn', define: { __BUILD_TIME__: JSON.stringify(NOW) } })
  const started = await preview({ root: ROOT })
  app = started.resolvedUrls?.local?.[0] ?? ''
  if (!app) {
    await started.close()
    throw new Error('Сервер просмотра не назвал адрес')
  }
  return started
}

async function pageSocket() {
  for (let i = 0; i < 40; i++) {
    try {
      const tabs = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json())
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

/** Всё, что валит запуск, кроме вёрстки: ошибки консоли, экраны, сеть. */
const problems = []

/** Что открыто сейчас — чтобы ошибка консоли называла экран. */
let where = 'запуск'

let socket
let seq = 0
const waiting = new Map()

function connect(url) {
  socket = new WebSocket(url)

  socket.onmessage = (event) => {
    const { id, method, params, result, error } = JSON.parse(event.data)
    if (id !== undefined) {
      const { done, fail } = waiting.get(id)
      waiting.delete(id)
      if (error) fail(new Error(`Браузер отказал: ${error.message}`))
      else done(result)
      return
    }
    if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails
      problems.push(`${where}: ${details.exception?.description ?? details.text}`)
    }
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      problems.push(`${where}: ${params.args.map((arg) => arg.value ?? arg.description).join(' ')}`)
    }
    if (method === 'Network.requestWillBeSent' && params.request.url.includes('api.github.com')) {
      problems.push(`${where}: запрос к GitHub — ${params.request.url}`)
    }
    if (method === 'Fetch.requestPaused') {
      const { url } = params.request
      if (!where.startsWith(FIND)) problems.push(`${where}: запрос к TVmaze — ${url}`)
      void send('Fetch.fulfillRequest', {
        requestId: params.requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'Access-Control-Allow-Origin', value: '*' },
          { name: 'Content-Type', value: 'application/json' },
        ],
        body: Buffer.from(JSON.stringify(datesReply(url))).toString('base64'),
      })
    }
  }

  // Браузер упал посреди шага — сказать, а не ждать ответа вечно.
  socket.onclose = () => {
    for (const { fail } of waiting.values()) fail(new Error('Браузер закрылся'))
    waiting.clear()
  }

  return new Promise((done, fail) => {
    socket.onopen = done
    socket.onerror = () => fail(new Error('Браузер не принял соединение'))
  })
}

function send(method, params = {}) {
  const id = ++seq
  return new Promise((done, fail) => {
    waiting.set(id, { done, fail })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function run(expression) {
  const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (reply.exceptionDetails) {
    throw new Error(reply.exceptionDetails.exception?.description ?? 'ошибка в сценарии')
  }
  return reply.result.value
}

// ─── На странице ───────────────────────────────────────────────────────────
// Функции ниже выполняются в браузере: туда уходит их текст, поэтому из
// этого файла они не видят ничего, кроме своих аргументов.

/** Стоящие часы и случайность от зерна. Ставится до кода приложения. */
function freeze(now) {
  const Real = Date
  window.Date = class extends Real {
    constructor(...args) {
      super(...(args.length === 0 ? [now] : args))
    }
    static now() {
      return now
    }
  }
  let seed = 65
  Math.random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
}

/** Отпечаток экрана: сменился — экран ещё рисуется. */
function look() {
  const root = document.querySelector('#root')
  const loading = [...document.querySelectorAll('.muted')].some((el) =>
    /^(Открываю|Собираю|Читаю|Разбираю) [^.]*…$/.test(el.textContent.trim()),
  )
  const ready = document.readyState === 'complete' && Boolean(root?.querySelector('h1')) && !loading
  return document.fonts.ready.then(() => ({
    ready,
    print: `${innerWidth}×${document.documentElement.scrollHeight} ${root?.innerText ?? ''}`,
  }))
}

/**
 * Замер вёрстки: прокрутка вбок, элементы за краем окна, надписи шире
 * своего места. Блок с намеренной прокруткой вбок меряется сам, а его
 * содержимое — нет. Ширина окна приходит снаружи: на телефоне браузер
 * отдаляет вылезшую страницу, и `innerWidth` врёт.
 */
function measure(width) {
  const found = []
  const flat = (text) => text.replace(/\s+/g, ' ').trim()
  const named = (el) => {
    const classes = [...el.classList].map((each) => `.${each}`).join('')
    const text = flat(el.innerText ?? el.textContent ?? '') || el.getAttribute('aria-label') || ''
    return `${el.tagName.toLowerCase()}${classes} «${text.slice(0, 60)}»`
  }
  const flow = (el) => getComputedStyle(el).overflowX
  const scrolls = (el) => el !== document.body && ['auto', 'scroll'].includes(flow(el))
  const within = (el, test) => {
    for (let up = el.parentElement; up && up !== document.documentElement; up = up.parentElement) {
      if (test(up)) return true
    }
    return false
  }

  const root = document.documentElement
  const extra = root.scrollWidth - width
  if (extra > 0) found.push({ kind: 'прокрутка страницы вбок', element: 'страница', over: extra })

  const outside = new Map()
  for (const el of document.body.querySelectorAll('*')) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    if (within(el, scrolls)) continue

    const boxes = [el.getBoundingClientRect()]
    const texts = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && flat(node.data))
    // Надпись без переноса торчит из блока, а сам блок — в пределах окна.
    // Обрезанную надпись браузер наружу не рисует — её ловит замер ниже.
    if (flow(el) === 'visible' && !within(el, (up) => flow(up) !== 'visible')) {
      for (const node of texts) {
        const range = document.createRange()
        range.selectNodeContents(node)
        boxes.push(range.getBoundingClientRect())
      }
    }
    const over = Math.max(
      ...boxes.filter((box) => box.width > 0 && box.height > 0).map((box) => Math.max(-box.left, box.right - width)),
    )
    // Полпикселя — округление, а не вылет.
    if (over > 0.5) outside.set(el, Math.ceil(over))

    // Кнопки, чипы, вкладки и всё, у чего есть своя надпись. У полей
    // `scrollWidth` — про введённое, а не про вёрстку, у подписей графика —
    // в единицах рисунка, а не в пикселях.
    const caption = texts.length > 0 || el.matches('button, .btn, .chip, .tab, label')
    if (caption && !scrolls(el) && !(el instanceof SVGElement) && !el.matches('input, textarea, select, option')) {
      const wide = el.scrollWidth - el.clientWidth
      if (el.clientWidth > 0 && wide > 0) found.push({ kind: 'надпись шире места', element: named(el), over: wide })
    }
  }

  // «Отменить» — под палец, как и кнопка, на место которой она встала (Р-104),
  // числа ряда оценок (Р-107), чипы и кнопки «Что посмотреть» (Р-108), ссылки
  // карточки и всё, что в «Когда выходит» (Р-109), кнопки разбора (Р-112),
  // «Отметить» и названия в строке «Скоро» (Р-114), строки «Рядом» (Р-117),
  // всё, что в «Отложить» (Р-118), строки «Заголовка» и меню «⋯» (Р-122),
  // ответ об удалённой записи (Р-128), вопрос о необычной дате (Р-129),
  // «сегодня» и «вчера» в форме (Р-130).
  // Спрятанное — остальной экран под разбором — высоты не имеет.
  const fingers =
    '.after-tap button, .score-row button, .suggest .chip, .suggest .btn, .suggest .mark, .watch .mark, ' +
    '.entry__links button, .release button, .release input, .find button, .find input, .release-source, ' +
    '.search-open, .search-over__bar button, .search-over__bar input, .triage-open, .triage button, .cycle__foot .mark, .soon a, .nearby__row, ' +
    '.pause button, .pause input, .pause__links button, ' +
    '.headline button, .headline__text, .topbar__more, .topbar__item, form [role="alert"] .btn, .odd-date .btn, .form .chip--today'
  for (const el of document.querySelectorAll(fingers)) {
    if (!el.checkVisibility()) continue
    const short = 44 - el.getBoundingClientRect().height
    if (short > 0) found.push({ kind: 'кнопка ниже 44 px', element: named(el), over: short })
  }

  // Числа ряда — одной строкой или двумя по пять, а не семь и три (Р-107).
  for (const numbers of document.querySelectorAll('.score-row__numbers')) {
    const lines = new Map()
    for (const el of numbers.querySelectorAll('button')) {
      const top = Math.round(el.getBoundingClientRect().top)
      lines.set(top, (lines.get(top) ?? 0) + 1)
    }
    const counts = [...lines.values()].join(' и ')
    if (!['10', '5 и 5'].includes(counts)) {
      found.push({ kind: `ряд оценок разбит на ${counts}`, element: named(numbers), over: 0 })
    }
  }

  // Названия в «Скоро» друг на друга не налезают: палец попадает в одно (Р-114).
  const soon = [...document.querySelectorAll('.soon a')]
  for (const [index, el] of soon.entries()) {
    const box = el.getBoundingClientRect()
    for (const other of soon.slice(index + 1)) {
      const next = other.getBoundingClientRect()
      const across = Math.min(box.right, next.right) - Math.max(box.left, next.left)
      const down = Math.min(box.bottom, next.bottom) - Math.max(box.top, next.top)
      if (across > 0.5 && down > 0.5) found.push({ kind: 'ссылки налезают', element: named(el), over: Math.ceil(down) })
    }
  }

  // Название экрана и лупа — в одной строке (Р-133).
  const loupe = document.querySelector('.search-open')
  if (loupe?.checkVisibility()) {
    const head = loupe.closest('header')
    const title = head.querySelector('h1').getBoundingClientRect()
    const box = loupe.getBoundingClientRect()
    const apart = Math.abs((title.top + title.bottom - box.top - box.bottom) / 2)
    if (apart > 2 || title.right > box.left) {
      found.push({ kind: 'лупа не в строке с названием', element: named(loupe), over: Math.ceil(apart) })
    }
    // На «Сейчас» в той же строке ещё день (Р-134) — между названием и лупой.
    const day = [...head.querySelectorAll('.topbar__title .muted, .topbar__day')].find((el) => el.checkVisibility())
    if (day) {
      const { top, bottom, left, right } = day.getBoundingClientRect()
      const off = Math.abs((top + bottom - box.top - box.bottom) / 2)
      if (off > 3 || left < title.right || right > box.left) {
        found.push({ kind: 'день не в строке с лупой', element: named(day), over: Math.ceil(off) })
      }
    }
  }

  // Дни недели — всегда одной строкой (Р-109).
  for (const days of document.querySelectorAll('.weekdays')) {
    const lines = new Set([...days.children].map((el) => Math.round(el.getBoundingClientRect().top)))
    if (lines.size !== 1) found.push({ kind: `дни недели в ${lines.size} строки`, element: named(days), over: 0 })
  }

  // Вместе с виновником за край выходят и его обёртки: называем виновника.
  for (const [el, over] of outside) {
    const deeper = [...el.querySelectorAll('*')].some((each) => outside.has(each))
    if (!deeper) found.push({ kind: 'за краем окна', element: named(el), over })
  }
  return found
}

const onPage = (body, ...args) => run(`(${body})(${args.map((arg) => JSON.stringify(arg)).join(', ')})`)

// ─── Экраны ────────────────────────────────────────────────────────────────

/** Ждёт, пока экран дочитает базу и три раза подряд окажется одинаковым. */
async function settle() {
  let last = null
  let same = 0
  for (let i = 0; i < 100; i++) {
    const { ready, print } = await onPage(look)
    same = ready && print === last ? same + 1 : 0
    if (same === 2) return
    last = print
    await sleep(100)
  }
  throw new Error('экран не дорисовался за 10 секунд')
}

async function resize(width, height) {
  const phone = width < 1000
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone })
  await settle()
}

/**
 * Открывает адрес с чистой загрузкой: экран не зависит от того, что было до
 * него. Через пустую страницу: с набранной формы предыдущего снимка смена
 * адреса не увела бы, а спросила (Р-125).
 */
async function open(route) {
  await send('Page.navigate', { url: 'about:blank' })
  await send('Page.navigate', { url: `${app}#${route}` })
  await sleep(500)
  await settle()
  const at = await run('location.hash')
  if (at !== `#${route}`) throw new Error(`вместо ${route} открылось ${at}`)
  const text = await run('document.querySelector("#root").innerText')
  if (/не найден|База не открылась/.test(text)) throw new Error(`${route}: ${text.replace(/\s+/g, ' ').slice(0, 120)}`)
  if (!text.includes('Демо: данные выдуманные')) throw new Error(`${route}: открыто не демо`)
}

async function routeOf({ route, from, link }) {
  if (route) return route
  await open(from)
  const href = await run(`document.querySelector('a[href^="${link}"]')?.getAttribute('href') ?? ''`)
  if (!href) throw new Error(`на ${from} нет ссылки ${link}…`)
  return href.slice(1)
}

/** Раскрывает все блоки; вложенные появляются после внешних. */
async function unfoldAll() {
  const closed = `document.querySelectorAll('.fold__btn[aria-expanded="false"]')`
  for (let round = 0; round < 6; round++) {
    if ((await run(`${closed}.length`)) === 0) return
    await run(`${closed}.forEach((el) => el.click())`)
    await settle()
  }
  throw new Error('блоки не раскрылись')
}

/**
 * Снимок всей высоты: окно растёт до высоты страницы, и закреплённые
 * полоса и вкладки встают на края, а не поверх середины.
 */
async function shoot(file, width) {
  const height = await run('document.documentElement.scrollHeight')
  await resize(width, height)
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUT, file), Buffer.from(data, 'base64'))
  return height
}

const violations = []
const files = []

const theme = (value) =>
  send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] })

/** Нажимает первую кнопку с такой надписью и ждёт, что на экране появится `expected`. */
async function press(label, expected) {
  const found = await run(`(() => {
    const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(label)})
    button?.click()
    return Boolean(button)
  })()`)
  if (!found) throw new Error(`нет кнопки «${label}»`)
  await settle()
  if (!(await run(`Boolean(document.querySelector('${expected}'))`))) throw new Error(`после «${label}» нет ${expected}`)
}

/**
 * Замер с названиями в 48 букв без пробелов: слово переносится, а не
 * раздвигает экран. Подменяется надпись на экране, а не запись в базе, —
 * после замера она возвращается, и снимок остаётся с настоящей.
 */
async function measureLong(width) {
  const names = `document.querySelectorAll('.cycle__name, .screen-head > h1, .summary b, .reason, .watch__title--full, .find__name, .find__linked > a, .triage__repeat, .triage__done, .soon a, .nearby__row strong, .headline__lead a, .headline__text')`
  await run(`${names}.forEach((el) => {
    el.dataset.was = el.firstChild.data
    el.firstChild.data = 'Щ'.repeat(48)
  })`)
  const found = await onPage(measure, width)
  await run(`${names}.forEach((el) => {
    el.firstChild.data = el.dataset.was
    delete el.dataset.was
  })`)
  return found
}

/** Раскрыть блоки «Сейчас», свёрнутые, пока их не трогали (Р-122). Выполняется на странице. */
function unfoldToday() {
  const names = ['Болею сейчас', 'Смотрю сейчас', 'Что посмотреть', 'Выходит', 'Требует внимания']
  for (const el of document.querySelectorAll('.fold__btn[aria-expanded="false"]')) {
    if (names.includes(el.textContent.trim())) el.click()
  }
}

/**
 * Проходит шаги `fill` и `steps`; в конце на экране — `expected`. Между шагами
 * экран перерисовывается: форма, открытая одним, заполняется следующим. Пишет
 * в поле, как человек: React слушает событие, а не присваивание.
 */
async function walk(steps, expected) {
  for (const step of steps) {
    // Тап раньше чем через полсекунды приложение не считает (Р-104).
    await sleep(600)
    await run(`(() => {
      const set = (el, value) => {
        Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const press = (label, inside = document) =>
        [...inside.querySelectorAll('button')].find((el) => el.textContent.trim() === label).click()
      const section = (title) =>
        [...document.querySelectorAll('h2')].find((el) => el.textContent === title).closest('section')
      ${unfoldToday}
      ${step}
    })()`)
    await settle()
  }
  if (!(await run(`Boolean(document.querySelector('${expected}'))`))) throw new Error(`после шагов нет ${expected}`)
}

/** Открытый экран: замер на всех ширинах, снимок — на своих. */
async function frames(screen, view) {
  for (const width of WIDTHS) {
    await resize(width, 800)
    for (const each of await onPage(measure, width)) violations.push({ screen, view, width, ...each })
    for (const each of await measureLong(width)) {
      violations.push({ screen, view: `${view}, длинные названия`, width, ...each })
    }
    if (!SHOT_WIDTHS[view].includes(width)) continue
    const file = `${screen}-${view}-${width}.png`
    files.push(`${file} — ${width}×${await shoot(file, width)}`)
  }
}

async function darkFrame(screen, widths = [360]) {
  await theme('dark')
  for (const width of widths) {
    await resize(width, 800)
    const file = `${screen}-dark-${width}.png`
    files.push(`${file} — ${width}×${await shoot(file, width)}`)
  }
  await theme('light')
}

/**
 * Крупный шрифт телефона: он увеличивает буквы, а не отступы. Увеличенное
 * второй раз не растёт. Выполняется на странице.
 */
function enlarge(times, inside) {
  const sizes = [...document.querySelectorAll(inside)]
    .filter((el) => el.dataset.large === undefined)
    .map((el) => [el, parseFloat(getComputedStyle(el).fontSize)])
  for (const [el, size] of sizes) {
    el.style.fontSize = `${size * times}px`
    el.dataset.large = ''
  }
}

/**
 * Первый экран на узких телефонах: обычным шрифтом и крупным. Меряется при
 * крупном только шапка и поле поиска: карточки и остальной экран под него
 * не выверялись.
 * Последним — буквы обратно не уменьшить.
 */
async function largeFrames(screen) {
  const narrow = [320, 360]
  for (const large of [false, true]) {
    if (large) {
      await onPage(enlarge, 1.3, '.screen-head *, .topbar *, .search-over__bar *, .search-over__status')
      for (const width of narrow) {
        await resize(width, 640)
        for (const each of await onPage(measure, width)) {
          violations.push({ screen, view: 'крупный шрифт', width, ...each })
        }
      }
      await onPage(enlarge, 1.3, '#root *')
    }
    for (const width of narrow) {
      await resize(width, 640)
      const file = `${screen}-${large ? 'large' : 'top'}-${width}.png`
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(OUT, file), Buffer.from(data, 'base64'))
      files.push(`${file} — ${width}×640`)
    }
  }
}

async function visit(screen) {
  where = screen.name
  await resize(360, 800)
  await open(await routeOf(screen))
  if (screen.unfold) {
    await onPage(unfoldToday)
    await settle()
  }
  if (screen.first) await press(screen.first, '.month-group .mark')
  // «Досмотрел» и «Посмотрел» оставляют на месте записи «Отменить».
  if (screen.tap) await press(screen.tap, '.after-tap')
  for (const label of screen.then ?? []) {
    // Тап раньше чем через полсекунды приложение не считает (Р-104).
    await sleep(600)
    await press(label, '.score-row')
  }
  if (screen.form) await press(screen.form, 'form')
  if (screen.fill) await walk(screen.fill, '.field__error')
  if (screen.steps) await walk(screen.steps, screen.expected)
  const staged = Boolean(screen.tap || screen.form || screen.fill || screen.steps)
  const folds = (await run(`document.querySelectorAll('.fold__btn').length`)) > 0

  for (const view of folds && !staged ? ['open', 'unfolded'] : ['open']) {
    where = `${screen.name}-${view}`
    if (view === 'unfolded') await unfoldAll()
    await frames(screen.name, view)
    if (screen.dark && view === 'open') await darkFrame(screen.name, SHOT_WIDTHS.open)
  }

  if (staged) await darkFrame(screen.name)
  if (screen.large) await largeFrames(screen.name)

  if (screen.tap) {
    // Записи демо-базы общие на все экраны: остальные снимаются как были.
    await run(`document.querySelector('.after-tap button').click()`)
    await settle()
    if (await run(`Boolean(document.querySelector('.after-tap'))`)) throw new Error('«Отменить» не вернула запись')
  }
}

/**
 * «Напоминания» с выбранным часом (Р-106). В демо звонка нет, поэтому раздел
 * снимается до входа — на пустой базе того же временного профиля. Адрес
 * сервера браузеру не известен (`NO_SERVER`), и раздел показывает полный вид:
 * поля, темы и строку «сервер не ответил».
 */
async function visitBell() {
  where = BELL
  await send('Page.navigate', { url: `${app}#/settings` })
  await sleep(1000)
  // Разрешение выдаётся открытой странице; ответить на вопрос браузера некому.
  await send('Browser.grantPermissions', { origin: new URL(app).origin, permissions: ['notifications'] })
  await run('navigator.serviceWorker.ready.then(() => true)')
  await send('Page.reload')
  await sleep(1000)
  await resize(360, 800)
  await run(`[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent === 'Напоминания').click()`)
  await settle()
  await press('Напоминать о просроченном', 'input[type="time"]')

  for (const width of WIDTHS) {
    await resize(width, 800)
    for (const each of await onPage(measure, width)) violations.push({ screen: BELL, view: 'open', width, ...each })
    if (!SHOT_WIDTHS.open.includes(width)) continue
    const file = `${BELL}-${width}.png`
    files.push(`${file} — ${width}×${await shoot(file, width)}`)
  }

  // Дальше — демо: остальные экраны снимаются, как если бы этого шага не было.
  await press('Выключить', '.fold__btn')
  await send('Browser.resetPermissions')
}

/** Приветствие видно только на пустой базе — до демо; в базу ничего не пишется. */
async function visitWelcome() {
  where = WELCOME
  await send('Page.navigate', { url: 'about:blank' })
  await send('Page.navigate', { url: app })
  await sleep(1000)
  await resize(360, 800)
  if (!(await run(`document.querySelector('#root').innerText.includes('Найти дату выхода')`))) {
    throw new Error('на пустой базе нет приветствия')
  }
  await frames(WELCOME, 'open')
  await darkFrame(WELCOME)
}

/**
 * Ответ подставной базы дат: настоящую снимки не зовут, как и прогон. Имена
 * нарочно длинные — им переноситься по слову.
 */
function datesReply(url) {
  const show = (id, name, over) => ({ id, name, premiered: '2023-09-29', status: 'Running', ...over })
  const japan = { network: { name: 'NTV', country: { name: 'Japan', code: 'JP' } } }
  const web = { webChannel: { name: 'YouTube', country: null } }
  if (url.includes('/shows/901?')) {
    const nextepisode = { season: 1, number: 5, airstamp: '2026-12-25T14:00:00+00:00' }
    return { ...show(901, "Frieren: Beyond Journey's End"), _embedded: { nextepisode } }
  }
  if (url.includes('/shows/902?')) {
    const nextepisode = { season: 2, number: 1, airstamp: '2027-01-12T14:00:00+00:00' }
    return { ...show(902, 'Sousou no Frieren'), _embedded: { nextepisode } }
  }
  const first = url.includes('Frieren') ? 901 : 902
  return [
    show(first, "Frieren: Beyond Journey's End", japan),
    show(904, 'Sousou no Frieren: The Magic That Makes You Say What You Are Thinking', web),
    show(905, 'Frieden', { status: 'Ended', premiered: '2020-11-08', network: { country: { code: 'CH' } } }),
  ].map((each) => ({ show: each }))
}

/** Настоящая, пустая база того же временного профиля: без признака демо открывается она. */
async function openOwn(route) {
  await send('Page.navigate', { url: 'about:blank' })
  await send('Page.navigate', { url: `${app}#${route}` })
  await sleep(1000)
  await run(`localStorage.removeItem('dnevniki:demo')`)
  await send('Page.reload')
  await sleep(1000)
  await resize(360, 800)
}

/**
 * «Рядом» (Р-117). В демо блока нет, поэтому — тоже после него, на настоящей
 * базе. Соседи выдуманы: строки в общую базу кладёт сам шаг, как положило бы
 * их ядро соседа. Поводы нарочно длинные, один — со днём.
 */
async function visitNearby() {
  where = NEARBY
  await openOwn('/')
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('nearby')
    request.onupgradeneeded = () => request.result.createObjectStore('apps', { keyPath: 'key' })
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('apps', 'readwrite')
      const put = (key, name, path, label, count, day, link) => tx.objectStore('apps').put({
        key, value: { name, path, computedOn: '2026-12-22', attention: [{ label, count, day, link }] },
      })
      put('zloty', 'Злотые', '/Zloty/', 'Регулярные не внесены', 1, '2026-12-22', '/entries')
      put('delu-vremya', 'Делу Время', '/Delu-Vremya/', 'Дни без единой записи о времени', 3, '2026-12-19', '/')
      tx.oncomplete = () => { request.result.close(); done() }
    }
  })`)
  await walk(
    [
      `press('Добавить позицию')`,
      `const form = document.querySelector('form')
       set(form.querySelector('input'), 'Фильтр для воды')`,
      `press('Добавить', document.querySelector('form'))`,
      `location.hash = '/feed'`,
      `location.hash = '/'`,
    ],
    '.nearby li + li',
  )
  await frames(NEARBY, 'open')
  await darkFrame(NEARBY)

  await walk([`location.hash = '/settings'`, `press('Рядом')`], '.fold__head + .check')
  await frames(`${NEARBY}-settings`, 'open')
  await darkFrame(`${NEARBY}-settings`)
}

/**
 * «Найти дату выхода» (Р-111). В демо поиска нет, поэтому — после него, на
 * настоящей базе того же временного профиля: записи заводятся здесь же.
 */
async function visitFind() {
  where = FIND
  await openOwn('/content')

  const fill = (title, orig, more) => `const form = document.querySelector('form')
    const field = (name) => [...form.querySelectorAll('.field')]
      .find((el) => el.querySelector('span')?.textContent.startsWith(name)).querySelector('input')
    set(form.querySelector('input'), '${title}')
    set(field('Оригинальное'), '${orig}')
    ${more}`
  const card = (title) => [`press('${title}')`, `press('Когда выходит')`, `press('Найти дату выхода')`]
  const submit = `document.querySelector('.find form button').click()`

  await walk(
    [
      `press('Добавить запись')`,
      fill('Фрирен', 'Frieren', ''),
      `press('Добавить')`,
      ...card('Фрирен'),
    ],
    '.find form',
  )
  await frames(`${FIND}-ask`, 'open')
  await darkFrame(`${FIND}-ask`)

  await walk([submit], '.find__item')
  await frames(`${FIND}-list`, 'open')
  await darkFrame(`${FIND}-list`)

  await walk([`document.querySelector('.find__item').click()`], '.release-source')
  await frames(`${FIND}-linked`, 'open')
  await darkFrame(`${FIND}-linked`)

  // Новый сезон просмотренного — на «Сейчас», в «Выходит». Уход с экрана
  // закрывает прежнюю карточку: кнопки ищутся по надписи, и нужна одна.
  await walk(
    [
      `location.hash = '/'`,
      `location.hash = '/content'`,
      `press('Добавить запись')`,
      `press('просмотрено', document.querySelector('form'))`,
      fill('Магическая битва', 'Jujutsu', `set(form.querySelector('.score-input'), '9')`),
      `press('Добавить')`,
      ...card('Магическая битва'),
      submit,
      `document.querySelector('.find__item').click()`,
      `location.hash = '/'`,
      `unfoldToday()`,
    ],
    '#root .watch__row .release-line',
  )
  await frames(`${FIND}-today`, 'open')
  await darkFrame(`${FIND}-today`)
}

async function prepare() {
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['*api.github.com*'] })
  // База дат (Р-111) — подставная, отвечает `datesReply`.
  await send('Fetch.enable', { patterns: [{ urlPattern: '*api.tvmaze.com*' }] })
  await send('Emulation.setTimezoneOverride', { timezoneId: ZONE })
  await send('Emulation.setLocaleOverride', { locale: 'ru-RU' })
  await theme('light')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${freeze})(${Date.parse(NOW)})` })
}

async function enterDemo() {
  where = 'вход в демо'
  // Адрес с `#` страницу не перезагружает — а начинать надо с чистой.
  await send('Page.navigate', { url: 'about:blank' })
  await send('Page.navigate', { url: app })
  await sleep(1000)
  await settle()
  // На пустой базе демо предлагает сам главный экран (Я-45 «FamilyCore»).
  const entered = await run(`(() => {
    const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Открыть демо')
    button?.click()
    return Boolean(button)
  })()`)
  if (!entered) throw new Error('на пустой базе нет кнопки «Открыть демо»')
  await sleep(1500)
  await settle()
}

// ─── Запуск ────────────────────────────────────────────────────────────────

const only = process.argv[2] ?? ''
const chosen = SCREENS.filter((screen) => screen.name.startsWith(only))
const withBell = BELL.startsWith(only)
const withFind = FIND.startsWith(only)
const withWelcome = WELCOME.startsWith(only)
const withNearby = NEARBY.startsWith(only)
if (chosen.length === 0 && !withBell && !withFind && !withWelcome && !withNearby) {
  console.log(`Экрана «${only}» нет. Есть: ${[...SCREENS.map((screen) => screen.name), BELL, WELCOME, FIND, NEARBY].join(', ')}`)
  process.exit(1)
}

let server
let browser
let profile

try {
  server = await startServer()
  // Старые снимки выбранных экранов убираем: оставшийся от прошлого раза
  // выглядел бы свежим.
  mkdirSync(OUT, { recursive: true })
  for (const file of readdirSync(OUT)) {
    if (file.endsWith('.png') && file.startsWith(only)) rmSync(join(OUT, file))
  }

  profile = mkdtempSync(join(tmpdir(), 'dnevniki-shots-'))
  browser = spawn(
    findBrowser(),
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      '--hide-scrollbars',
      '--lang=ru',
      NO_SERVER,
      'about:blank',
    ],
    // Язык полей даты на Linux берётся отсюда, а не из `--lang`.
    { stdio: 'ignore', env: { ...process.env, LANGUAGE: 'ru' } },
  )
  await connect(await pageSocket())
  await prepare()
  if (withBell) {
    try {
      await visitBell()
    } catch (failure) {
      problems.push(`${where}: ${failure.message}`)
    }
  }
  if (withWelcome) {
    try {
      await visitWelcome()
    } catch (failure) {
      problems.push(`${where}: ${failure.message}`)
    }
  }
  if (chosen.length > 0) await enterDemo()

  for (const screen of chosen) {
    try {
      await visit(screen)
    } catch (failure) {
      // Один экран не открылся — остальные всё равно снимаем.
      problems.push(`${where}: ${failure.message}`)
      if (socket.readyState !== WebSocket.OPEN) break
    }
  }
  if (withFind) {
    try {
      await visitFind()
    } catch (failure) {
      problems.push(`${where}: ${failure.message}`)
    }
  }
  if (withNearby) {
    try {
      await visitNearby()
    } catch (failure) {
      problems.push(`${where}: ${failure.message}`)
    }
  }
} catch (failure) {
  problems.push(failure instanceof Error ? failure.message : String(failure))
} finally {
  socket?.close()
  browser?.kill()
  await server?.close()
}

// Браузер отпускает профиль не сразу; не удалилось — останется во временных.
await sleep(500)
if (profile) {
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // Останется до следующей уборки временных файлов.
  }
}

// ─── Итог ──────────────────────────────────────────────────────────────────

const isKnown = (each) =>
  KNOWN.some(
    (known) => known.screen === each.screen && known.widths.includes(each.width) && known.element === each.element,
  )
const line = (each) =>
  `  ${each.screen}, ${each.view}, ${each.width} px: ${each.kind} на ${each.over} px — ${each.element}`

// Одинаковые строки — «×» у каждой записи таблицы — печатаются один раз.
const unique = [...new Map(violations.map((each) => [line(each), each])).values()]
const old = unique.filter(isKnown)
const fresh = unique.filter((each) => !isKnown(each))

console.log(`Снимки в shots/: ${files.length}`)
for (const file of files) console.log(`  ${file}`)
if (old.length > 0) console.log(`\nИзвестные нарушения (KNOWN): ${old.length}\n${old.map(line).join('\n')}`)
if (fresh.length > 0) console.log(`\nНовые нарушения: ${fresh.length}\n${fresh.map(line).join('\n')}`)
if (problems.length > 0) console.log(`\nОшибки: ${problems.length}\n${problems.map((each) => `  ${each}`).join('\n')}`)

const bad = fresh.length > 0 || problems.length > 0
console.log(
  `\n${bad ? 'Не прошло' : 'Прошло'}: экранов ${chosen.length + Number(withBell) + Number(withFind) + Number(withWelcome) + Number(withNearby)}, снимков ${files.length}, ` +
    `новых нарушений ${fresh.length}, известных ${old.length}, ошибок ${problems.length}`,
)
process.exit(bad ? 1 : 0)
