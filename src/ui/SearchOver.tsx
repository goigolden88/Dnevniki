import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { UnsavedInside } from '../shared/ui/useUnsaved.ts'
import { guardTap } from './tapGuard.ts'
import { useDemoBarHeight } from './useDemoBarHeight.ts'
import { useUnsavedHere } from './useUnsavedHere.ts'

/**
 * Поиск поверх экрана (Р-133): лупа в шапке, поле с «Закрыть» у верхнего края,
 * под ним — что нашлось. Что искать и как показать, решает экран.
 *
 * Пока `open`, экран прячет остальное через `hidden`, а не убирает: набранное,
 * фильтры и раскрытые карточки должны дождаться «Закрыть».
 */
export type SearchOver = {
  open: boolean
  show: () => void
  /** `keyboard` — закрыли с клавиатуры: фокус возвращается на лупу. */
  hide: (keyboard: boolean) => void
  button: RefObject<HTMLButtonElement | null>
  field: RefObject<HTMLInputElement | null>
}

/**
 * Открыт ли поиск и куда вернуть прокрутку. Помнит, при каком адресе его
 * открыли: перешли к записи (тап по «Похожим») или нажали вкладку — поиска нет.
 */
export function useSearchOver(): SearchOver {
  const { key } = useLocation()
  const [at, setAt] = useState<string | null>(null)
  const open = at === key
  /** Прокрутка до поиска. */
  const from = useRef<number | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    if (open) {
      window.scrollTo(0, 0)
      return
    }
    // Иначе «Назад» на прежний адрес открыло бы поиск снова.
    setAt(null)
    if (from.current === null) return
    window.scrollTo(0, from.current)
    from.current = null
  }, [open])

  const show = useCallback(() => {
    from.current = window.scrollY
    // iPhone поднимает клавиатуру, только если фокус поставлен в самом тапе:
    // поле должно появиться сейчас, а не после обработчика.
    flushSync(() => setAt(key))
    field.current?.focus({ preventScroll: true })
  }, [key])

  const hide = useCallback((keyboard: boolean) => {
    flushSync(() => setAt(null))
    if (keyboard) button.current?.focus({ preventScroll: true })
  }, [])

  return { open, show, hide, button, field }
}

/** Лупа в шапке экрана — в `.screen-head__row`, справа. */
export function SearchButton({ search }: { search: SearchOver }) {
  return (
    <button
      ref={search.button}
      type="button"
      className="gear search-open"
      aria-label="Поиск"
      onClick={() => guardTap(search.show)}
    >
      <svg
        className="gear__icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="M15.5 15.5 21 21" />
      </svg>
    </button>
  )
}

/**
 * Поле с «Закрыть» и найденное под ним (`children`).
 *
 * Поле прилипает к верху, как строка «Записей» (Р-101): под вырезом и полосой
 * демо. Набрали ещё букву, пролистав вниз, — список начинается сначала, а поле
 * стоит где стояло: блок не ниже окна (`.search-over`), и странице есть куда
 * быть прокрученной, даже когда не нашлось ничего.
 *
 * В найденной карточке набрано и не записано — «Закрыть» сперва спросит (Р-127).
 */
export function SearchPanel({
  search,
  label,
  placeholder,
  value,
  onChange,
  children,
}: {
  search: SearchOver
  /** Имя поля для чтения вслух: где ищут. */
  label: string
  /** Подсказка в пустом поле — короткая: рядом «Закрыть», а телефон бывает узким. */
  placeholder: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  const demoBar = useDemoBarHeight()
  const { hold, leaveHere } = useUnsavedHere()
  const block = useRef<HTMLElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const { hide } = search

  useLayoutEffect(() => {
    if (block.current === null || bar.current === null) return
    const under = bar.current.getBoundingClientRect().top - block.current.getBoundingClientRect().top
    if (under > 0) window.scrollBy(0, -under)
  }, [value])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      // Открыт вопрос о набранном — `Escape` отвечает на него, а не закрывает поиск.
      if (document.querySelector('dialog[open]') !== null) return
      // Иначе то же нажатие закроет вопрос, который сейчас откроется.
      event.preventDefault()
      leaveHere(() => hide(true))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  return (
    <section
      ref={block}
      className="search-over"
      aria-label="Поиск"
      style={{ '--pin-top': `${demoBar}px` } as CSSProperties}
    >
      <div ref={bar} className="search-pin search-over__bar">
        <input
          ref={search.field}
          className="search"
          value={value}
          placeholder={placeholder}
          aria-label={label}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          className="btn"
          // `detail` — сколько раз нажали указателем; с клавиатуры — ноль.
          onClick={({ detail }) => guardTap(() => leaveHere(() => hide(detail === 0)))}
        >
          Закрыть
        </button>
      </div>
      <UnsavedInside value={hold}>{children}</UnsavedInside>
    </section>
  )
}
