import { expect, it, vi } from 'vitest'
import { releaseResources } from './index'

it('attempts every release, preserves the first error and retries only failed work', () => {
  const first = new Error('First cleanup failed')
  const detach = vi.fn().mockImplementationOnce(() => {
    throw first
  })
  const dispose = vi.fn().mockImplementationOnce(() => {
    throw new Error('Second cleanup failed')
  })
  const clear = vi.fn()
  const releases = [detach, clear, dispose]
  expect(() => releaseResources(releases)).toThrow(first)
  expect(releases).toEqual([detach, dispose])
  releaseResources(releases)
  expect(clear).toHaveBeenCalledOnce()
  expect(releases).toEqual([])
})
