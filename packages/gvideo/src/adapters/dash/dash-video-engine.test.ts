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
      STREAM_INITIALIZED: 'streamInitialized', STREAM_UPDATED: 'streamUpdated', PERIOD_SWITCH_COMPLETED: 'periodSwitchCompleted',
      QUALITY_CHANGE_RENDERED: 'qualityChangeRendered', FRAGMENT_LOADING_STARTED: 'fragmentLoadingStarted',
      FRAGMENT_LOADING_COMPLETED: 'fragmentLoadingCompleted', ERROR: 'error',
    },
    errors: {
      DOWNLOAD_ERROR_ID_MANIFEST_CODE: 25, DOWNLOAD_ERROR_ID_XLINK_CODE: 29, TIME_SYNC_FAILED_ERROR_CODE: 16, TIMED_TEXT_ERROR_ID_PARSE_CODE: 33,
      XLINK_LOADER_LOADING_FAILURE_ERROR_CODE: 12, FRAGMENT_LOADER_NULL_REQUEST_ERROR_CODE: 18,
    },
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
  activePeriod = 'p0'
  getActiveStream() { return { getId: () => this.activePeriod } }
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
  it('preserves a fatal manifest error and retries the rejected vendor cleanup', async () => {
    const { engine, session, load } = openStream()
    const failure = vi.fn()
    engine.on('error', failure)
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    session.destroy.mockImplementationOnce(() => { throw new Error('busy') })
    const rejected = expect(load).rejects.toMatchObject({ code: 'MANIFEST_ERROR' })
    session.emit('error', { error: { code: 25 } })
    await rejected
    expect(failure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'MANIFEST_ERROR' }))
    expect(engine.getActiveAdaptivePlayback()).toBeUndefined()
    engine.dispose()
    engine.dispose()
    expect(session.destroy).toHaveBeenCalledTimes(2)
  })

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

  it('keeps reserved DASH IDs selectable across periods and isolates manifest snapshots', async () => {
    const { engine, session, element, load } = openStream()
    const changed = vi.fn()
    const segment = vi.fn()
    engine.on('variantchange', changed)
    engine.on('segmentloaded', segment)
    engine.on('manifestloaded', event => { event.variants[0].id = 'mutated' })
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    const [low, high] = session.getRepresentationsByType()
    const reserved = { ...low, id: 'auto' }
    const other = { ...high, id: 'auto:0' }
    session.getRepresentationsByType.mockReturnValue([reserved, other])
    session.emit('streamInitialized', { streamInfo: { id: 'p0' } })
    element.receiveMetadata()
    await load
    const variants = engine.getAdaptiveVariants()
    expect(variants.map(variant => variant.id)).toEqual(['auto:1', 'auto:0'])
    variants[0].id = 'external'
    await engine.setAdaptiveQuality('auto:1')
    expect(session.setRepresentationForTypeById).toHaveBeenCalledWith('video', 'auto', true)
    session.emit('qualityChangeRendered', { mediaType: 'video', oldRepresentation: other, newRepresentation: reserved })
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ variantId: 'auto:1', previousVariantId: 'auto:0', reason: 'manual' }))
    session.emit('fragmentLoadingCompleted', { request: { mediaType: 'video', representation: reserved } })
    expect(segment).toHaveBeenCalledWith(expect.objectContaining({ variantId: 'auto:1' }))
    session.getRepresentationsByType.mockReturnValue([{ ...other, id: 'auto:1' }, reserved])
    session.activePeriod = 'p1'
    session.emit('periodSwitchCompleted', { fromStreamInfo: { id: 'p0' }, toStreamInfo: { id: 'p1' } })
    expect(engine.getAdaptiveVariants().map(variant => variant.id)).toEqual(['auto:1:0', 'auto:1'])
    expect(engine.getAdaptiveQualitySelection()).toBe('auto:1')
    session.getRepresentationsByType.mockReturnValue([other])
    session.activePeriod = 'p2'
    session.emit('periodSwitchCompleted', { fromStreamInfo: { id: 'p1' }, toStreamInfo: { id: 'p2' } })
    expect(engine.getAdaptiveQualitySelection()).toBe('auto')
    expect(session.updateSettings).toHaveBeenLastCalledWith({ streaming: { abr: { autoSwitchBitrate: { video: true } } } })
    await expect(engine.setAdaptiveQuality('auto:1')).rejects.toMatchObject({ code: 'ADAPTIVE_STREAM_ERROR' })
    engine.dispose()
  })

  it('follows a preloaded DASH Period when dash.js only supplies the destination', async () => {
    const { engine, session, element, load } = openStream({ contentType: 'live' })
    const manifest = vi.fn()
    const rendered = vi.fn()
    engine.on('manifestloaded', manifest)
    engine.on('variantchange', rendered)
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    session.emit('streamInitialized', { streamInfo: { id: 'p0' } })
    element.receiveMetadata()
    await load
    await engine.setAdaptiveQuality('v-high')
    const [low, high] = session.getRepresentationsByType()
    session.emit('streamInitialized', { streamInfo: { id: 'p1' } })
    expect(manifest).toHaveBeenCalledOnce()
    session.activePeriod = 'p1'
    session.getRepresentationsByType.mockReturnValue([low])
    session.emit('periodSwitchCompleted', { toStreamInfo: { id: 'p1' } })
    expect(engine.getAdaptiveVariants()).toMatchObject([{ id: 'v-low' }])
    expect(engine.getAdaptiveQualitySelection()).toBe('auto')
    session.emit('periodSwitchCompleted', { toStreamInfo: { id: 'p1' } })
    session.emit('qualityChangeRendered', { mediaType: 'video', streamId: 'p0', newRepresentation: high })
    expect(manifest).toHaveBeenCalledTimes(2)
    expect(rendered).not.toHaveBeenCalled()
    engine.dispose()
  })

  it('applies live updates only to the active period and releases a missing manual choice', async () => {
    const { engine, session, element, load } = openStream()
    const manifest = vi.fn()
    engine.on('manifestloaded', manifest)
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    const refresh = { streamInfo: { id: 'p0' } }
    session.emit('streamUpdated', refresh)
    expect(manifest).not.toHaveBeenCalled()
    session.emit('streamInitialized', refresh)
    element.receiveMetadata()
    await load
    await engine.setAdaptiveQuality('v-low')
    const [low, high] = session.getRepresentationsByType()
    session.getRepresentationsByType.mockReturnValue([high, low])
    session.emit('streamUpdated', refresh)
    expect(engine.getAdaptiveQualitySelection()).toBe('v-low')
    expect(engine.getAdaptiveVariants()[0].id).toBe('v-high')
    session.getRepresentationsByType.mockReturnValue([high])
    session.emit('streamUpdated', { streamInfo: { id: 'inactive' } })
    expect(engine.getAdaptiveQualitySelection()).toBe('v-low')
    session.emit('streamUpdated', refresh)
    expect(engine.getAdaptiveQualitySelection()).toBe('auto')
    expect(manifest).toHaveBeenCalledTimes(3)
    engine.dispose()
    session.emit('streamUpdated', refresh)
    expect(manifest).toHaveBeenCalledTimes(3)
  })

  it('preserves the selection error when dash.js also fails to restore ABR settings', async () => {
    const { engine, session, element, load } = openStream()
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    session.emit('streamInitialized', { streamInfo: { id: 'p0' } })
    element.receiveMetadata()
    await load
    const failure = new Error('selection rejected')
    session.setRepresentationForTypeById.mockImplementationOnce(() => {
      session.updateSettings.mockImplementationOnce(() => { throw new Error('rollback failed') })
      throw failure
    })
    await expect(engine.setAdaptiveQuality('v-low')).rejects.toMatchObject({ code: 'ADAPTIVE_STREAM_ERROR', cause: failure })
    expect(engine.getAdaptiveQualitySelection()).toBe('auto')
    engine.dispose()
  })

  it.each([
    [12, 'manifest', 'MANIFEST_ERROR'],
    [18, 'segment', 'SEGMENT_ERROR'],
    [999, 'media', 'ADAPTIVE_STREAM_ERROR'],
  ] as const)('reports DASH code %i consistently before settling a failed load', async (code, category, failure) => {
    const { engine, session, load } = openStream()
    const order: string[] = []
    const cause = { error: { code } }
    engine.on('streamerror', event => order.push(`${event.category} ${event.code} ${event.isFatal}`))
    engine.on('error', error => order.push(error.code))
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    session.emit('error', cause)
    await expect(load).rejects.toMatchObject({ code: failure, cause })
    expect(order).toEqual([`${category} ${code} true`, failure])
    engine.dispose()
  })

  it.each([
    ['loading', 29, 'manifest'],
    ['playing', 29, 'manifest'],
    ['loading', 33, 'media'],
    ['playing', 33, 'media'],
    ['playing', 'cc', 'media'],
  ] as const)('keeps DASH %s usable after recoverable code %s', async (phase, code, category) => {
    const { engine, session, element, load } = openStream()
    const diagnostics = vi.fn()
    const errors = vi.fn()
    engine.on('streamerror', diagnostics)
    engine.on('error', errors)
    await vi.waitFor(() => expect(session.initialize).toHaveBeenCalled())
    if (phase === 'playing') {
      element.src = 'blob:dash'
      element.receiveMetadata()
      await load
      await engine.play()
    }
    const cause = code === 'cc'
      ? { error: 'cc', event: { id: 'cc', message: 'Invalid caption', cc: '' } }
      : { error: { code } }
    session.emit('error', cause)
    if (phase === 'loading') element.receiveMetadata()
    await load
    expect(diagnostics).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ category, code: String(code), cause, isFatal: false }))
    expect(errors).not.toHaveBeenCalled()
    expect(session.destroy).not.toHaveBeenCalled()
    engine.dispose()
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
