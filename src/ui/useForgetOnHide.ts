/**
 * Приложение свернули — то же, что уйти с экрана: что экран помнил до
 * ухода — закрытое, оценённое, отмеченное здесь, — забывается (Р-104).
 *
 * Лежит в `ui`, потому что нужна и контенту, и циклам; про модули не знает.
 */

import { useEffect } from 'react'

/** `forget` не меняется между отрисовками. */
export function useForgetOnHide(forget: () => void): void {
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') forget()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [forget])
}
