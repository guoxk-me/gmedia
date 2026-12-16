import { describe, expect, it, vi } from 'vitest'
import { createEngineOperationGate, observeEngineOperation, PlaybackObservers } from './engine-operation-gate'

describe('engine operation gate', () => {
  it('settles only once even if the engine fails after cancellation', async () => {
    const gate = createEngineOperationGate<number>()
    const failure = new Error('superseded')
    observeEngineOperation(() => Promise.reject(new Error('late vendor failure')), gate)
    expect(gate.reject(failure)).toBe(true)
    expect(gate.resolve(42)).toBe(false)
    await expect(gate.completion).rejects.toBe(failure)
  })

  it('preserves the engine response when it completes first', async () => {
    const gate = createEngineOperationGate<number>()
    observeEngineOperation(async () => 42, gate)
    await expect(gate.completion).resolves.toBe(42)
    expect(gate.reject(new Error('too late'))).toBe(false)
  })

  it('rejects the public operation when starting the engine operation throws', async () => {
    const operationGate = createEngineOperationGate<void>()
    const startError = new Error('Engine operation failed before returning a promise')

    // AI modified: synchronous extension failures must terminate the same gate used for async failures.
    observeEngineOperation(() => {
      throw startError
    }, operationGate)

    await expect(operationGate.completion).rejects.toBe(startError)
  })
})

describe('playback observers', () => {
  it('isolates concurrent calls even if engines return the same promise', async () => {
    const first = new PlaybackObservers()
    const second = new PlaybackObservers()
    const shared = createEngineOperationGate()
    const released = vi.fn()
    const started = vi.fn()
    const failed = vi.fn()
    first.observe(() => shared.completion, released, failed)
    second.observe(() => shared.completion, started, failed)
    second.observe(() => shared.completion, started, failed)
    first.clear()
    shared.resolve()
    await shared.completion
    expect(released).not.toHaveBeenCalled()
    expect(started).toHaveBeenCalledTimes(2)
    expect(failed).not.toHaveBeenCalled()
  })

  it('ignores late failures and synchronous errors after reentrant disposal', async () => {
    const observers = new PlaybackObservers()
    const started = vi.fn()
    const failed = vi.fn()
    const failure = new Error('Engine disposed')
    observers.observe(() => Promise.reject(failure), started, failed)
    observers.observe(() => {
      observers.clear()
      throw failure
    }, started, failed)
    await Promise.resolve()
    expect(started).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })

  it('forwards a synchronous failure before returning to the caller', () => {
    const observers = new PlaybackObservers()
    const failure = new Error('Cannot play')
    const failed = vi.fn()
    observers.observe(() => {
      throw failure
    }, vi.fn(), failed)
    expect(failed).toHaveBeenCalledExactlyOnceWith(failure)
  })
})
