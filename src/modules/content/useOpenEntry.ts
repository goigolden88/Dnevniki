import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * Открыть запись на экране контента — тем же путём, каким к ней приходят
 * из ленты и с «Сейчас» (Р-56): `?open=<id>`. Экран сам развернёт блок,
 * выставит фильтры «Записей» под неё и прокрутит к карточке.
 *
 * Нужен «Похожим уже есть» (Р-101): тап по подсказке под названием ведёт
 * к той записи, а не заводит вторую.
 */
export function useOpenEntry(): (id: string) => void {
  const [, setParams] = useSearchParams()
  return useCallback((id: string) => setParams({ open: id }), [setParams])
}
