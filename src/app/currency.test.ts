import { describe, expect, it } from 'vitest'
import {
  cleanCurrency,
  createCurrency,
  CURRENCY_HINTS,
  CURRENCY_KEY,
  CURRENCY_MAX,
  DEFAULT_CURRENCY,
  readCurrency,
  withoutSign,
} from './currency.ts'

/** Настройки устройства в памяти. */
function memory(start: Record<string, unknown> = {}) {
  const rows = new Map(Object.entries(start))
  return {
    rows,
    get: async <T>(key: string) => rows.get(key) as T | undefined,
    set: async (key: string, value: unknown) => void rows.set(key, value),
  }
}

describe('валюта — Р-135', () => {
  it('подсказки подходят под собственное правило, умолчание — рубль, первым', () => {
    expect(DEFAULT_CURRENCY).toBe('₽')
    expect(CURRENCY_HINTS[0]).toBe(DEFAULT_CURRENCY)
    for (const hint of CURRENCY_HINTS) expect(cleanCurrency(hint)).toBe(hint)
  })

  it('своя — знак или буквы, пробелы по краям не в счёт', () => {
    for (const sign of ['₴', 'Br', 'CHF', 'сом', 'бел.руб', 'रु']) expect(cleanCurrency(` ${sign} `)).toBe(sign)
  })

  it('пустое, длинное, с цифрой, пробелом или разметкой — не валюта', () => {
    for (const input of ['', '  ', 'x'.repeat(CURRENCY_MAX + 1), '5', '$5', 'бел. руб', '.', '-', '*zł*']) {
      expect(cleanCurrency(input)).toBeNull()
    }
  })

  it('не записана или испорчена — умолчание', () => {
    for (const saved of [undefined, null, 42, '', '12', {}]) expect(readCurrency(saved)).toBe('₽')
    expect(readCurrency('zł')).toBe('zł')
  })
})

describe('withoutSign — цена без знака', () => {
  it('своя валюта — с любой стороны, регистр и точка в конце не важны', () => {
    expect(withoutSign('1 829,50 zł', 'zł')).toBe('1829,50')
    expect(withoutSign('700ZŁ', 'zł')).toBe('700')
    expect(withoutSign('$700', '$')).toBe('700')
    expect(withoutSign('700 тг', 'тг.')).toBe('700')
    expect(withoutSign('700 тг.', 'тг')).toBe('700')
    expect(withoutSign('$.50', '$')).toBe('.50')
  })

  it('рубль понятен при любой валюте', () => {
    for (const text of ['700 ₽', '700 руб.', '700 руб', '700р.']) expect(withoutSign(text, '€')).toBe('700')
  })

  it('чужой знак остаётся: «700 $» — не 700 злотых', () => {
    expect(withoutSign('700 $', 'zł')).toBe('700$')
  })
})

describe('createCurrency — хранение на устройстве', () => {
  it('до чтения — умолчание, после — записанная; подписчик узнаёт', async () => {
    const store = createCurrency(memory({ [CURRENCY_KEY]: '€' }))
    let heard = 0
    store.subscribe(() => heard++)
    expect(store.current()).toBe('₽')
    await store.ready()
    expect(store.current()).toBe('€')
    expect(heard).toBe(1)
  })

  it('выбор записан, показан и сказан соседним окнам', async () => {
    const settings = memory()
    let told = 0
    const store = createCurrency(settings, () => told++)
    let heard = 0
    store.subscribe(() => heard++)
    expect(await store.choose(' zł ')).toBe(true)
    expect([settings.rows.get(CURRENCY_KEY), store.current(), heard, told]).toEqual(['zł', 'zł', 1, 1])
  })

  it('непонятое не записывается и прежнего не меняет', async () => {
    const settings = memory({ [CURRENCY_KEY]: '€' })
    const store = createCurrency(settings)
    await store.ready()
    expect(await store.choose('12')).toBe(false)
    expect([settings.rows.get(CURRENCY_KEY), store.current()]).toEqual(['€', '€'])
  })

  it('поменяли в соседнем окне — перечитал', async () => {
    const settings = memory()
    const store = createCurrency(settings)
    await store.ready()
    settings.rows.set(CURRENCY_KEY, '$')
    await store.reread()
    expect(store.current()).toBe('$')
  })

  it('не записалось — исключением, знак прежний; не прочиталось — молча прежний', async () => {
    const broken = async () => {
      throw new Error('нет места')
    }
    const store = createCurrency({ get: broken, set: broken })
    await store.ready()
    await expect(store.choose('€')).rejects.toThrow('нет места')
    expect(store.current()).toBe('₽')
  })
})

/**
 * Сторож: знак валюты не зашит нигде, кроме `app/currency.ts`. Комментарии
 * и тесты не в счёт, «Что нового» — история, а не правило. `src/shared` — ядро,
 * отсюда не правится.
 */
describe('знак валюты в коде', () => {
  const HOME = 'src/app/currency.ts'
  const SKIP = ['src/shared/', 'src/changes.ts']
  // «$» не ищется: он в каждой строке с подстановкой.
  const WIRED = /[₽€]|zł|рубл|руб\./i

  /** Код без комментариев. Адрес `https://` комментарием не считается. */
  const bare = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

  it('в коде, в тексте экранов и в промпте — только из настройки', async () => {
    // Типов Node в проекте нет: тесты пишутся для кода браузера.
    const fsModule = 'node:fs'
    const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
      readdirSync: (path: string, options: { recursive: true }) => string[]
      readFileSync: (path: string, encoding: 'utf8') => string
    }
    const files = readdirSync('src', { recursive: true })
      .map((path) => `src/${path.replaceAll('\\', '/')}`)
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.ts$/.test(path))
      .filter((path) => !SKIP.some((skip) => path.startsWith(skip)))

    expect(files).toContain('src/modules/cycles/ItemScreen.tsx')
    const wired = files.filter((path) => WIRED.test(bare(readFileSync(path, 'utf8'))))
    expect(wired).toEqual([HOME])
  })
})
