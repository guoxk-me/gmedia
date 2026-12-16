import { describe, expect, it } from 'vitest'
import { EventEmitter } from './event-emitter'

interface TestEvents {
  statechange: 'idle' | 'playing'
  ended: undefined
}

describe('eventEmitter', () => {
  it('emits payloads to active handlers', () => {
    const emitter = new EventEmitter<TestEvents>()
    const states: string[] = []

    emitter.on('statechange', (state) => {
      states.push(state)
    })

    emitter.emit('statechange', 'playing')

    expect(states).toEqual(['playing'])
  })

  it('unsubscribes handlers', () => {
    const emitter = new EventEmitter<TestEvents>()
    let callCount = 0

    const unsubscribe = emitter.on('ended', () => {
      callCount += 1
    })

    unsubscribe()
    emitter.emit('ended', undefined)

    expect(callCount).toBe(0)
  })

  it('emits once handlers only for the next matching event', () => {
    const emitter = new EventEmitter<TestEvents>()
    const states: string[] = []

    emitter.once('statechange', state => states.push(state))
    emitter.emit('statechange', 'playing')
    emitter.emit('statechange', 'idle')

    expect(states).toEqual(['playing'])
  })

  it('clears handlers for one event without removing other events', () => {
    const emitter = new EventEmitter<TestEvents>()
    const states: string[] = []
    let endCount = 0

    emitter.on('statechange', state => states.push(state))
    emitter.on('ended', () => {
      endCount += 1
    })

    emitter.clear('statechange')
    emitter.emit('statechange', 'playing')
    emitter.emit('ended', undefined)

    expect(states).toEqual([])
    expect(endCount).toBe(1)
  })
  it('removes each once listener before invoking it during nested emits', () => {
    const emitter = new EventEmitter<TestEvents>()
    let calls = 0
    emitter.once('ended', () => {
      calls += 1
      emitter.emit('ended', undefined)
    })
    emitter.emit('ended', undefined)
    expect(calls).toBe(1)
  })

  it('visits listeners added during dispatch and skips removed listeners', () => {
    const emitter = new EventEmitter<TestEvents>()
    const calls: string[] = []
    const removed = () => calls.push('removed')
    emitter.once('ended', () => {
      emitter.off('ended', removed)
      emitter.on('ended', () => calls.push('added'))
    })
    emitter.on('ended', removed)

    emitter.emit('ended', undefined)
    expect(calls).toEqual(['added'])
  })

  it('propagates listener exceptions synchronously before notifying siblings', () => {
    const emitter = new EventEmitter<TestEvents>()
    const failure = new Error('listener failed')
    let hasRun = false
    emitter.on('ended', () => { throw failure })
    emitter.on('ended', () => { hasRun = true })

    expect(() => emitter.emit('ended', undefined)).toThrow(failure)
    expect(hasRun).toBe(false)
  })
})
