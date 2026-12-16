import { afterEach, expect, it, vi } from 'vitest'
import { onUnmounted } from 'vue'
import { useHomeMiniPlayer } from './app/composables/use-home-mini-player'

vi.mock('vue', async (importOriginal) => {
  const vue = await importOriginal<typeof import('vue')>()
  return { ...vue, onUnmounted: vi.fn() }
})

// AI modified: emulate a changing spectrum so a cached frame cannot pass as buffer reuse.
vi.mock('@guoxk/gaudio', () => ({
  AudioPlayer: class {
    private frame = 0
    on = vi.fn()
    setMediaSessionMetadata = vi.fn()
    load = vi.fn()
    play = vi.fn()
    dispose = vi.fn().mockResolvedValue(undefined)
    isPaused = () => false
    getState = () => 'playing'
    getCurrentTime = () => 0
    getDuration = () => 4
    getVolume = () => 1
    getBufferedRanges = () => []
    getAnalyzer = () => ({
      getFrequencyData: ({ target = new Uint8Array(64) } = {}) => target.fill(++this.frame),
    })
  },
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('reuses a live spectrum per player without overwriting the silent fallback', async () => {
  vi.stubGlobal('useRuntimeConfig', () => ({ app: { baseURL: '/' } }))
  const controller = useHomeMiniPlayer()
  const silence = controller.readSpectrum()
  await controller.togglePlayback()
  const first = controller.readSpectrum()
  expect(first).not.toBe(silence)
  expect(first[0]).toBe(1)
  expect(controller.readSpectrum()).toBe(first)
  expect(first[0]).toBe(2)
  const secondPlayer = useHomeMiniPlayer()
  await secondPlayer.togglePlayback()
  expect(secondPlayer.readSpectrum()).not.toBe(first)
  expect(first[0]).toBe(2)
  for (const [unmount] of vi.mocked(onUnmounted).mock.calls)
    unmount()
  expect(controller.readSpectrum()).toBe(silence)
  expect(silence).toEqual(new Uint8Array(64))
})
