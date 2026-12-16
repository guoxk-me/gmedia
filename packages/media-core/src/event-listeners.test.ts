import { describe, expect, it, vi } from 'vitest'
import { LiveEventListeners, SnapshotEventListeners } from './index'

describe('shared event subscriptions', () => {
  it.each(['live', 'snapshot'])(
    'keeps a replacement subscription when stale cleanup runs in %s mode',
    (mode) => {
      const events = mode === 'live' ? new LiveEventListeners<{ seek: number }>() : new SnapshotEventListeners<{ seek: number }>(vi.fn())
      const onSeek = vi.fn()
      for (const remove of ['unsubscribe', 'off', 'clear', 'all']) {
        const stale = events.on('seek', onSeek)
        const duplicate = events.on('seek', onSeek)
        if (remove === 'unsubscribe')
          stale()
        if (remove === 'off')
          events.off('seek', onSeek)
        if (remove === 'clear')
          events.clear('seek')
        if (remove === 'all')
          events.clear()
        const current = events.on('seek', onSeek)
        stale()
        duplicate()
        events.emit('seek', 1)
        current()
        events.emit('seek', 2)
      }
      expect(onSeek.mock.calls).toEqual([[1], [1], [1], [1]])
    },
  )

  it('keeps live iteration when the last listener is replaced during a nested emit', () => {
    const events = new LiveEventListeners<{ seek: number }>()
    const onSeek = vi.fn()
    events.once('seek', () => {
      events.emit('seek', 2)
      events.on('seek', onSeek)
    })
    events.emit('seek', 1)
    expect(onSeek.mock.calls).toEqual([[1]])
  })

  it.each(['live', 'snapshot'])(
    'deduplicates handlers and supports nested dispatch in %s mode',
    (mode) => {
      const listeners = mode === 'live' ? new LiveEventListeners<{ seek: number }>() : new SnapshotEventListeners<{ seek: number }>(vi.fn())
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
    const listeners = new SnapshotEventListeners<{ play: number }>(reportError)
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
    const listeners = new SnapshotEventListeners<{ 0: number, end: number }>(vi.fn())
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
