import { describe, expect, it } from 'vitest'
import { createTapGuard, TAP_PAUSE_MS } from './tapGuard.ts'

/** Защита на подставных часах: `tap(мс)` — сработал ли тап в этот момент. */
function setup() {
  let clock = 0
  const guard = createTapGuard(() => clock)
  return (at: number): boolean => {
    clock = at
    let ran = false
    guard(() => {
      ran = true
    })
    return ran
  }
}

describe('защита от второго тапа — Р-104', () => {
  it('пауза — полсекунды', () => {
    expect(TAP_PAUSE_MS).toBe(500)
  })

  it('первый тап проходит сразу', () => {
    expect(setup()(0)).toBe(true)
  })

  it('через 499 мс не проходит, через 500 — проходит', () => {
    const early = setup()
    early(1000)
    expect(early(1499)).toBe(false)

    const later = setup()
    later(1000)
    expect(later(1500)).toBe(true)
  })

  it('проигнорированный тап отсчёт не продлевает', () => {
    const tap = setup()
    tap(1000)
    expect(tap(1400)).toBe(false)
    expect(tap(1500)).toBe(true)
  })

  it('каждый сработавший тап начинает отсчёт заново', () => {
    const tap = setup()
    tap(1000)
    tap(1500)
    expect(tap(1999)).toBe(false)
    expect(tap(2000)).toBe(true)
  })
})
