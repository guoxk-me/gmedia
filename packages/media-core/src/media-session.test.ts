import { describe, expect, it, vi } from 'vitest'
import { MediaSessionRegistration } from './index'

function createSession() {
  return {
    metadata: null,
    playbackState: 'none' as const,
    setActionHandler: vi.fn(),
    setPositionState: vi.fn(),
  }
}

describe('system media ownership', () => {
  it('keeps separate browser sessions independent and restores owners in activation order', () => {
    const session = createSession()
    const first = new MediaSessionRegistration(session, vi.fn())
    const second = new MediaSessionRegistration(session, vi.fn())
    const third = new MediaSessionRegistration(session, vi.fn())
    const other = new MediaSessionRegistration(createSession(), vi.fn())
    first.register()
    second.register()
    first.activate()
    third.register()
    other.register()
    expect(first.isOwner()).toBe(true)
    expect(other.isOwner()).toBe(true)
    third.activate()
    expect(first.isOwner()).toBe(false)
    third.dispose()
    expect(first.isOwner()).toBe(true)
    first.dispose()
    expect(second.isOwner()).toBe(true)
    second.dispose()
    expect(other.isOwner()).toBe(true)
    other.dispose()
  })

  it('rolls back failed registration and activation without losing the previous owner', () => {
    const session = createSession()
    const restore = vi.fn()
    const first = new MediaSessionRegistration(session, restore)
    first.register()
    const failure = new Error('presentation rejected')
    const second = new MediaSessionRegistration(session, () => {
      throw failure
    })
    expect(() => second.register()).toThrow(failure)
    expect(first.isOwner()).toBe(true)
    first.activate()
    second.register()
    expect(() => second.activate()).toThrow(failure)
    expect(restore).toHaveBeenCalledTimes(4)
    expect(first.isOwner()).toBe(true)
    second.dispose()
    first.dispose()
  })

  it('skips failed releases if another owner takes over before a retry', () => {
    const session = createSession()
    const restore = vi.fn()
    const first = new MediaSessionRegistration(session, restore)
    const second = new MediaSessionRegistration(session, vi.fn())
    first.register()
    second.register()
    restore.mockImplementationOnce(() => {
      throw new Error('temporary failure')
    })
    expect(() => second.dispose()).toThrow('temporary failure')
    expect(second.isOwner()).toBe(false)
    const third = new MediaSessionRegistration(session, vi.fn())
    third.register()
    third.dispose()
    expect(first.isOwner()).toBe(true)
    second.dispose()
    expect(first.isOwner()).toBe(true)
    first.dispose()
  })
})
