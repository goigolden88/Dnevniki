import { useCallback, useEffect, useRef } from 'react'
import { askToLeave } from '../../shared/ui/leave.ts'

/**
 * Правка прямо в списке: тап по соседней строке закрывает её, не меняя
 * адреса, и ядро об этом не узнает — спрашивает сам список (Р-125).
 *
 * Спрашивать надо, только когда набрана закрываемая правка: `askToLeave`
 * смотрит на все формы экрана и спросил бы и из-за соседней. Поэтому форма
 * говорит о себе наверх — `onDirty`, а список уводит с неё через `leaveRow`.
 */
export function useRowEdit() {
  const dirty = useRef(false)
  return {
    onDirty: useCallback((now: boolean) => {
      dirty.current = now
    }, []),
    leaveRow: (go: () => void) => (dirty.current ? askToLeave(go) : go()),
  }
}

/** Со стороны формы: сказать списку, набрано ли в ней, и «нет» — когда закрылась. */
export function useTellRow(dirty: boolean, onDirty?: (dirty: boolean) => void): void {
  useEffect(() => {
    onDirty?.(dirty)
    return () => onDirty?.(false)
  }, [dirty, onDirty])
}
