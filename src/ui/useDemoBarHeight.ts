import { useEffect, useState } from 'react'

/**
 * Высота липкой полосы демо (Я-44 ядра), 0 — её нет. Отступ `--pin-top` тому,
 * что прилипает к верху экрана под ней (`.search-pin`).
 *
 * Полосу рисует ядро, и высота у неё не постоянная: на узком экране надпись
 * с кнопкой переносится, а под ними может встать строка ошибки. Число в CSS
 * разошлось бы с ней на первом же переносе — поэтому замер.
 */
export function useDemoBarHeight(): number {
  const [height, setHeight] = useState(0)

  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.demo-bar')
    if (bar === null) return
    const measure = () => setHeight(bar.offsetHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(bar)
    return () => watch.disconnect()
  }, [])

  return height
}
