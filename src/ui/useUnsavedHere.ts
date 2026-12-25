import { useCallback, useContext, useRef } from 'react'
import { askToLeave } from '../shared/ui/leave.ts'
import { UnsavedInside } from '../shared/ui/useUnsaved.ts'

/**
 * Набрано ли что-то внутри этого блока — для того, что закрывает его, не
 * меняя адреса: карточки, которую сворачивает тап по названию (Р-127).
 *
 * `askToLeave` ядра смотрит на все формы экрана и спросил бы и из-за соседней
 * карточки. Поэтому блок считает свои сам, как `Fold` ядра: формы внутри
 * `<UnsavedInside value={hold}>` говорят ему то же `useUnsaved`, а он передаёт
 * наружу — свернуть могут и внешний блок.
 */
export function useUnsavedHere() {
  const outer = useContext(UnsavedInside)
  const count = useRef(0)

  const hold = useCallback(() => {
    count.current += 1
    const free = outer?.()
    return () => {
      count.current -= 1
      free?.()
    }
  }, [outer])

  return {
    hold,
    /** Сделать `go`, спросив, если набранное внутри от этого пропадёт. */
    leaveHere: (go: () => void) => (count.current > 0 ? askToLeave(go) : go()),
  }
}
