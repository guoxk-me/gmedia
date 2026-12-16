import { describe, expect, it, vi } from 'vitest'
import { EventListeners } from './index'

describe('shared event subscriptions', () => {
  it.each([{ mode: 'live' }, { mode: 'snapshot', reportError: vi.fn() }] as const)(
    'deduplicates handlers and supports nested dispatch in $mode mode',
    (dispatch) => {
      const listeners = new EventListeners<{ seek: number }>(dispatch)
      const onSeek = vi.fn((position: number) => {
        if (position === 1)
          listeners.emit('seek', 2)
      })
      const onNextSeek = vi.fn()
      const unsubscribe = listeners.on('seek', onSeek)
      listeners.on('seek', onSeek)
      listeners.once('seek', onNextSeek)

      listeners.emit('seek', 1)
      unsubscribe()
      listeners.emit('seek', 3)
      expect(onSeek.mock.calls).toEqual([[1], [2]])
      // AI modified: the nested dispatch consumes the once handler before the outer one reaches it.
      expect(onNextSeek.mock.calls).toEqual([[2]])
    },
  )

  it('reports failures without interrupting the current snapshot', () => {
    const reportError = vi.fn()
    const listeners = new EventListeners<{ play: number }>({ mode: 'snapshot', reportError })
    const failure = new Error('unavailable')
    const onPlay = vi.fn()
    listeners.on('play', () => {
      listeners.off('play', onPlay)
      throw failure
    })
    listeners.on('play', onPlay)

    listeners.emit('play', 1)
    listeners.emit('play', 2)
    expect(reportError).toHaveBeenCalledWith(failure)
    expect(onPlay.mock.calls).toEqual([[1]])
  })

  it('clears specific keys and all keys without calling stale listeners', () => {
    const listeners = new EventListeners<{ 0: number, end: number }>({ mode: 'snapshot', reportError: vi.fn() })
    const record = vi.fn()
    const unsubscribe = listeners.on(0, record)
    unsubscribe()
    listeners.emit(0, 1)
    listeners.on(0, record)
    listeners.on('end', record)
    listeners.clear(0)
    listeners.emit(0, 2)
    listeners.emit('end', 3)
    listeners.clear()
    listeners.emit('end', 4)
    expect(record.mock.calls).toEqual([[3]])
  })
})
