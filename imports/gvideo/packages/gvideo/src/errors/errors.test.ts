import { describe, expect, it } from 'vitest'
import { GVideoError } from './errors'

describe('gVideoError', () => {
  it('preserves stable error metadata', () => {
    const sourceError = new Error('network failed')
    const error = new GVideoError('NETWORK_ERROR', 'Video request failed', sourceError)

    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('GVideoError')
    expect(error.code).toBe('NETWORK_ERROR')
    expect(error.message).toBe('Video request failed')
    expect(error.cause).toBe(sourceError)
  })
})
