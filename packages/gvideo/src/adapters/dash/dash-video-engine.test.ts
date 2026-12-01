import type { MediaPlayerSettingClass } from 'dashjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HttpVideoSource } from '../../source/http-video-source'
import { FakeVideoElement } from '../../test-support/fake-media'
import { AdaptivePlaybackPreset } from '../adaptive-video-types'
import { DashVideoEngine, type DashAdapterOptions } from './dash-video-engine'
import { createDashAdapter } from './index'

const { createPlayer } = vi.hoisted(() => ({ createPlayer: vi.fn() }))
vi.mock('dashjs', () => ({
  MediaPlayer: Object.assign(() => ({ create: createPlayer }), {
    events: {
      STREAM_INITIALIZED: 'streamInitialized', PERIOD_SWITCH_COMPLETED: 'periodSwitchCompleted',
      QUALITY_CHANGE_RENDERED: 'qualityChangeRendered', FRAGMENT_LOADING_STARTED: 'fragmentLoadingStarted',
      FRAGMENT_LOADING_COMPLETED: 'fragmentLoadingCompleted', ERROR: 'error',
    },
    errors: { DOWNLOAD_ERROR_ID_MANIFEST_CODE: 25, TIME_SYNC_FAILED_ERROR_CODE: 16, TIMED_TEXT_ERROR_ID_PARSE_CODE: 33 },
  }),
}))

class DashSession {
  readonly initialize = vi.fn()
  readonly destroy = vi.fn()
  readonly updateSettings = vi.fn<(settings: MediaPlayerSettingClass) => void>()
  readonly setRepresentationForTypeById = vi.fn()
  readonly setXHRWithCredentialsForType = vi.fn()
  readonly getRepresentationsByType = vi.fn(() => [
    { id: 'v-low', bandwidth: 340_000, width: 640, height: 360, frameRate: 25, codecs: 'avc1' },
    { id: 'v-high', bandwidth: 1_000_000, width: 1280, height: 720, frameRate: 30, codecs: 'avc1' },
  ])
  getActiveStream() { return { getId: () => 'p0' } }
  readonly listeners = new Map<string, (event: unknown) => void>()
  on(name: string, handler: (event: unknown) => void) { this.listeners.set(name, handler) }
  emit(name: string, event: unknown) { this.listeners.get(name)?.(event) }
}

function openStream(options: DashAdapterOptions = {}) {
  const element = Object.assign(new FakeVideoElement(), { ownerDocument: { baseURI: 'https://video.test/movies/' } })
  const session = new DashSession()
  createPlayer.mockReturnValue(session)
  const engine = new DashVideoEngine(options, element.asVideoElement())
  const load = engine.load(new HttpVideoSource({ url: 'film.mpd', crossOrigin: 'use-credentials' }))
  return { element, engine, session, load }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('DASH video adapter', () => {
  it('checks browser capabilities without opening an SDK session', () => {
    const adapter = createDashAdapter()
    expect(adapter.protocol).toBe('dash')
    expect(adapter.isSupported()).toBe(false)
    expect(() => adapter.createEngine()).toThrowError(expect.objectContaining({ code: 'PROTOCOL_UNSUPPORTED' }))
    vi.stubGlobal('window', { ManagedMediaSource: class {} })
    expect(adapter.isSupported()).toBe(true)
    expect(createPlayer).not.toHaveBeenCalled()
  })

  it.each([
    [AdaptivePlaybackPreset.FastStart, 'vod' as const, 8],
    [AdaptivePlaybackPreset.Balanced, 'long-form' as const, 18],
    [AdaptivePlaybackPreset.Stable, 'live' as const, 30],
  ])('applies %s, %s and caller settings in order, fetches while paused', async (preset, contentType, startupBuffer) => {
    const overrides = { streaming: { buffer: { bufferToKeep: 50 } } }
    const { engine, session, element, load } = openStream({ preset, contentType, settings: overrides })
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    expect(session.initialize).toHaveBeenCalledWith(element, 'https://video.test/movies/film.mpd', false)
    expect(session.setXHRWithCredentialsForType).toHaveBeenCalledWith('default', true)
    const [base, content, custom] = session.updateSettings.mock.calls
    expect(base[0]).toMatchObject({ streaming: { buffer: { bufferTimeDefault: startupBuffer }, scheduling: { scheduleWhilePaused: true } } })
    if (contentType === 'long-form') expect(content[0].streaming?.buffer?.bufferTimeAtTopQualityLongForm).toBe(120)
    if (contentType === 'live') expect(content[0].streaming?.liveCatchup?.enabled).toBe(true)
    expect(custom[0]).toEqual(overrides)
    element.receiveMetadata()
    await load
    engine.dispose()
    expect(session.destroy).toHaveBeenCalledOnce()
  })

  it('reports video representations and rendered changes, preserves audio ABR, and filters segment events', async () => {
    const { engine, session, element, load } = openStream()
    const manifest = vi.fn()
    const changed = vi.fn()
    const started = vi.fn()
    const completed = vi.fn()
    engine.on('manifestloaded', manifest)
    engine.on('variantchange', changed)
    engine.on('segmentloadstart', started)
    engine.on('segmentloaded', completed)
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    session.emit('streamInitialized', { streamInfo: { id: 'p0' } })
    expect(manifest).toHaveBeenCalledWith(expect.objectContaining({ variants: [
      { id: 'v-low', bitrate: 340_000, width: 640, height: 360, frameRate: 25, codecs: 'avc1' },
      { id: 'v-high', bitrate: 1_000_000, width: 1280, height: 720, frameRate: 30, codecs: 'avc1' },
    ] }))
    await expect(engine.setAdaptiveQuality('missing')).rejects.toMatchObject({ code: 'ADAPTIVE_STREAM_ERROR' })
    await engine.setAdaptiveQuality('v-high')
    expect(session.updateSettings).toHaveBeenLastCalledWith({ streaming: { abr: { autoSwitchBitrate: { video: false } } } })
    expect(session.setRepresentationForTypeById).toHaveBeenCalledWith('video', 'v-high', true)
    const [low, high] = session.getRepresentationsByType()
    const switchEvent = { mediaType: 'video', oldRepresentation: low, newRepresentation: high }
    session.emit('qualityChangeRendered', { ...switchEvent, mediaType: 'audio' })
    session.emit('qualityChangeRendered', switchEvent)
    expect(changed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ previousVariantId: 'v-low', variantId: 'v-high', reason: 'manual' }))
    await engine.setAdaptiveQuality('auto')
    expect(session.updateSettings).toHaveBeenLastCalledWith({ streaming: { abr: { autoSwitchBitrate: { video: true } } } })
    expect(engine.getAdaptiveQualitySelection()).toBe('auto')
    const request = { url: 'video-1.m4s', duration: 2, representation: high, mediaType: 'video' }
    session.emit('fragmentLoadingStarted', { request })
    session.emit('fragmentLoadingCompleted', { request: { ...request, mediaType: 'audio' } })
    session.emit('fragmentLoadingCompleted', { request, error: new Error('download failed') })
    expect(completed).not.toHaveBeenCalled()
    session.emit('fragmentLoadingCompleted', { request })
    const segment = expect.objectContaining({ url: request.url, variantId: 'v-high', duration: 2 })
    expect(started).toHaveBeenCalledExactlyOnceWith(segment)
    expect(completed).toHaveBeenCalledExactlyOnceWith(segment)
    element.receiveMetadata()
    await load
    engine.unload()
    session.emit('qualityChangeRendered', switchEvent)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(engine.getAdaptiveVariants()).toEqual([])
    expect(engine.getActiveAdaptivePlayback()).toBeUndefined()
  })

  it('distinguishes recoverable clock errors and fatal manifest failures before metadata', async () => {
    const { engine, session, load } = openStream()
    const failure = vi.fn()
    engine.on('streamerror', failure)
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    session.emit('error', { error: { code: 16 } })
    expect(failure).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'network', isFatal: false }))
    session.emit('error', { error: { code: 25 } })
    expect(failure).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'manifest', isFatal: true }))
    await expect(load).rejects.toMatchObject({ code: 'MANIFEST_ERROR' })
    expect(session.destroy).toHaveBeenCalledOnce()
  })
})
