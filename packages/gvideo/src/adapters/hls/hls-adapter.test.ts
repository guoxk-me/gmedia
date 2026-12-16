import type { HlsConfig } from 'hls.js'
import Hls from 'hls.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpVideoSource } from '../../source/http-video-source'
import { FakeVideoElement } from '../../test-support/fake-media'
import { AdaptivePlaybackPreset } from '../adaptive-video-types'
import { createHlsAdapter } from './index'

const vendor = vi.hoisted(() => {
  class Client {
    readonly callbacks = new Map<string, (name: string, payload: unknown) => void>()
    readonly destroy = vi.fn()
    readonly attachMedia = vi.fn()
    readonly levels = [
      { bitrate: 500_000, width: 320, height: 180, frameRate: 24, codecs: 'avc1.42e01e' },
      { bitrate: 2_000_000, width: 1280, height: 720, frameRate: 30, codecs: 'avc1.4d401f' },
    ]
    url?: string
    manualLevel = -1
    constructor(readonly config: Partial<HlsConfig>) { instances.push(this) }
    loadSource(url: string): void { this.url = url }
    set nextLevel(level: number) { this.manualLevel = level }
    set loadLevel(level: number) { this.manualLevel = level }
    on(name: string, listener: (name: string, payload: unknown) => void): void { this.callbacks.set(name, listener) }
    dispatch(name: string, payload: unknown): void { this.callbacks.get(name)?.(name, payload) }
  }
  const instances: Client[] = []
  return { Client, instances, isSupported: vi.fn(() => true) }
})

vi.mock('hls.js', async (importOriginal) => {
  const { default: Sdk } = await importOriginal<typeof import('hls.js')>()
  return { default: Object.assign(vendor.Client, { Events: Sdk.Events, ErrorTypes: Sdk.ErrorTypes, isSupported: vendor.isSupported }) }
})

const source = () => new HttpVideoSource('https://media.example/master.m3u8')

function useBrowser(nativeSupport: CanPlayTypeResult = ''): FakeVideoElement {
  const element = new FakeVideoElement({ nativeHlsSupport: nativeSupport })
  vi.stubGlobal('document', { createElement: () => element.asVideoElement() })
  return element
}

beforeEach(() => {
  vendor.instances.length = 0
  vendor.isSupported.mockReturnValue(true)
})
afterEach(() => vi.unstubAllGlobals())

describe('HLS playback', () => {
  it('surfaces a rejected vendor cleanup and allows a disposal retry', async () => {
    const element = useBrowser()
    const engine = createHlsAdapter().createEngine()
    const loading = engine.load(source())
    await vi.waitFor(() => expect(vendor.instances).toHaveLength(1))
    const [client] = vendor.instances
    element.receiveMetadata()
    await loading
    client.destroy.mockImplementationOnce(() => { throw new Error('busy') })
    expect(() => engine.dispose()).toThrow('busy')
    expect(engine.getActiveAdaptivePlayback?.()).toBeUndefined()
    engine.dispose()
    engine.dispose()
    expect(client.destroy).toHaveBeenCalledTimes(2)
  })

  it('retains a surviving duplicate level and falls back to auto if only a copy remains', async () => {
    const element = useBrowser()
    const engine = createHlsAdapter().createEngine()
    const loading = engine.load(source())
    await vi.waitFor(() => expect(vendor.instances).toHaveLength(1))
    const [client] = vendor.instances
    const [low, high] = client.levels
    const attrs = { 'STABLE-VARIANT-ID': 'duplicate' }
    Object.assign(low, { attrs })
    Object.assign(high, { attrs })
    client.dispatch(Hls.Events.MANIFEST_PARSED, {})
    element.receiveMetadata()
    await loading
    await engine.setAdaptiveQuality?.('0')
    client.levels.splice(0, 2, { ...high }, low)
    client.dispatch(Hls.Events.LEVELS_UPDATED, { levels: client.levels })
    expect(client.manualLevel).toBe(1)
    expect(engine.getAdaptiveQualitySelection?.()).toBe('0')
    client.levels.splice(0, 2, { ...high })
    client.dispatch(Hls.Events.LEVELS_UPDATED, { levels: client.levels })
    expect(client.manualLevel).toBe(-1)
    expect(engine.getAdaptiveQualitySelection?.()).toBe('auto')
    engine.dispose()
  })

  it('accepts live latency in seconds without injecting a segment count', async () => {
    const element = useBrowser()
    const config = { liveSyncDuration: 4, liveMaxLatencyDuration: 12 }
    const engine = createHlsAdapter({ contentType: 'live', config }).createEngine()
    const loading = engine.load(source())
    await vi.waitFor(() => expect(vendor.instances).toHaveLength(1))
    element.receiveMetadata()
    await loading
    const [client] = vendor.instances
    expect(client.config).toMatchObject({ ...config, lowLatencyMode: true })
    expect(client.config.liveSyncDurationCount).toBeUndefined()
    engine.dispose()
  })

  it.each(['hls-only', 'hls-first'] as const)('skips native probe elements with a supported %s runtime', (playbackStrategy) => {
    const element = useBrowser('probably')
    const create = vi.spyOn(document, 'createElement')
    const native = vi.spyOn(element, 'canPlayType')
    const adapter = createHlsAdapter({ playbackStrategy })
    expect(adapter.isSupported()).toBe(true)
    expect(create).not.toHaveBeenCalled()
    const engine = adapter.createEngine()
    expect(create).toHaveBeenCalledOnce()
    expect(native).not.toHaveBeenCalled()
    engine.dispose()
  })

  it('checks runtime support without accessing the DOM during import', () => {
    expect(createHlsAdapter().isSupported()).toBe(false)
    expect(() => createHlsAdapter().createEngine()).toThrow(expect.objectContaining({ code: 'PROTOCOL_UNSUPPORTED' }))
    useBrowser('probably')
    vendor.isSupported.mockReturnValue(false)
    expect(createHlsAdapter({ playbackStrategy: 'hls-only' }).isSupported()).toBe(false)
    expect(createHlsAdapter({ playbackStrategy: 'hls-first' }).isSupported()).toBe(true)
    useBrowser()
    expect(createHlsAdapter({ playbackStrategy: 'native-only' }).isSupported()).toBe(false)
  })

  it('prefers native HLS and leaves native quality selection to the browser', async () => {
    const element = useBrowser('probably')
    const engine = createHlsAdapter().createEngine()
    const loaded = engine.load(source())
    await vi.waitFor(() => expect(element.src).toContain('.m3u8'))
    element.receiveMetadata()
    await loaded
    expect(vendor.instances).toHaveLength(0)
    expect(engine.getActiveAdaptivePlayback?.()).toEqual({ protocol: 'hls', implementation: 'native' })
    expect(engine.getAdaptiveVariants?.()).toEqual([])
    await engine.setAdaptiveQuality?.('auto')
    await expect(engine.setAdaptiveQuality?.('1')).rejects.toMatchObject({ code: 'PROTOCOL_UNSUPPORTED' })
    engine.dispose()
    expect(engine.getActiveAdaptivePlayback?.()).toBeUndefined()
    expect(element.src).toBe('')
  })

  it('exposes playable levels, effective switches and main segment events', async () => {
    const element = useBrowser('probably')
    const engine = createHlsAdapter({
      playbackStrategy: 'hls-first', contentType: 'live', preset: AdaptivePlaybackPreset.FastStart, config: { maxLoadingDelay: 7 },
    }).createEngine()
    const manifest = vi.fn()
    const change = vi.fn()
    const starting = vi.fn()
    const finished = vi.fn()
    engine.on('manifestloaded', manifest)
    engine.on('variantchange', change)
    engine.on('segmentloadstart', starting)
    engine.on('segmentloaded', finished)
    const loading = engine.load(source())
    await vi.waitFor(() => expect(vendor.instances).toHaveLength(1))
    const [client] = vendor.instances
    expect(client.config).toMatchObject({ maxBufferLength: 12, lowLatencyMode: true, maxLoadingDelay: 7 })
    expect(client.attachMedia).toHaveBeenCalledWith(element)
    client.dispatch(Hls.Events.MANIFEST_PARSED, {})
    expect(manifest).toHaveBeenCalledWith(expect.objectContaining({ url: client.url, variants: engine.getAdaptiveVariants?.() }))
    expect(engine.getAdaptiveVariants?.()[1]).toEqual({ id: '1', ...client.levels[1] })
    element.receiveMetadata()
    await loading
    client.dispatch(Hls.Events.LEVEL_SWITCHED, { level: 0 })
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ variantId: '0', reason: 'initial' }))
    await engine.setAdaptiveQuality?.('1')
    expect(engine.getAdaptiveQualitySelection?.()).toBe('1')
    client.dispatch(Hls.Events.LEVEL_SWITCHED, { level: 1 })
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ variantId: '1', previousVariantId: '0', reason: 'manual' }))
    await engine.setAdaptiveQuality?.('auto')
    expect(engine.getAdaptiveQualitySelection?.()).toBe('auto')
    await expect(engine.setAdaptiveQuality?.('8')).rejects.toMatchObject({ code: 'ADAPTIVE_STREAM_ERROR' })
    const frag = { url: '/segment.ts', level: 1, duration: 4, type: 'main' }
    client.dispatch(Hls.Events.FRAG_LOADING, { frag })
    client.dispatch(Hls.Events.FRAG_LOADED, { frag })
    expect(starting).toHaveBeenCalledWith(expect.objectContaining({ url: frag.url, duration: 4, variantId: '1' }))
    expect(finished).toHaveBeenCalledWith(starting.mock.calls[0][0])
    engine.dispose()
    // AI modified: queued SDK events after destroy must not reach the next media session.
    client.dispatch(Hls.Events.FRAG_LOADING, { frag })
    expect(starting).toHaveBeenCalledTimes(1)
    expect(client.destroy).toHaveBeenCalledOnce()
  })

  it('keeps the manual variant across HLS reordering and releases it when removed', async () => {
    const element = useBrowser()
    const engine = createHlsAdapter().createEngine()
    const changed = vi.fn()
    const manifest = vi.fn()
    const segment = vi.fn()
    engine.on('variantchange', changed)
    engine.on('manifestloaded', manifest)
    engine.on('segmentloaded', segment)
    const loading = engine.load(source())
    await vi.waitFor(() => expect(vendor.instances).toHaveLength(1))
    const [client] = vendor.instances
    const [low, high] = client.levels
    const attrs = { 'STABLE-VARIANT-ID': 'hd' }
    Object.assign(high, { attrs })
    client.dispatch(Hls.Events.MANIFEST_PARSED, {})
    element.receiveMetadata()
    await loading
    await engine.setAdaptiveQuality?.('1')
    const replacement = { ...high, attrs }
    client.levels.splice(0, 2, replacement, low)
    client.dispatch(Hls.Events.LEVELS_UPDATED, { levels: client.levels })
    expect(client.manualLevel).toBe(0)
    expect(engine.getAdaptiveQualitySelection?.()).toBe('1')
    expect(engine.getAdaptiveVariants?.().map(variant => variant.id)).toEqual(['1', '0'])
    expect(manifest).toHaveBeenCalledTimes(2)
    client.dispatch(Hls.Events.LEVEL_SWITCHED, { level: 0 })
    client.dispatch(Hls.Events.FRAG_LOADED, { frag: { type: 'main', level: 0 } })
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ variantId: '1', reason: 'manual' }))
    expect(segment).toHaveBeenCalledWith(expect.objectContaining({ variantId: '1' }))
    client.levels.shift()
    client.dispatch(Hls.Events.LEVELS_UPDATED, { levels: client.levels })
    expect(client.manualLevel).toBe(-1)
    expect(engine.getAdaptiveQualitySelection?.()).toBe('auto')
    await expect(engine.setAdaptiveQuality?.('1')).rejects.toMatchObject({ code: 'ADAPTIVE_STREAM_ERROR' })
    engine.dispose()
    client.dispatch(Hls.Events.LEVELS_UPDATED, { levels: client.levels })
    expect(manifest).toHaveBeenCalledTimes(3)
  })

  it('keeps HLS severity and diagnostic details stable when listeners edit the vendor cause', async () => {
    const element = useBrowser()
    const engine = createHlsAdapter().createEngine()
    const failures = vi.fn()
    const diagnostics: string[] = []
    engine.on('error', failures)
    engine.on('streamerror', ({ category, code, isFatal, cause }) => {
      diagnostics.push(`${category} ${code} ${isFatal}`)
      if (cause && typeof cause === 'object')
        Object.assign(cause, { fatal: !isFatal, details: 'changed' })
    })
    const loading = engine.load(source())
    await vi.waitFor(() => expect(vendor.instances).toHaveLength(1))
    const [client] = vendor.instances
    element.receiveMetadata()
    await loading
    client.dispatch(Hls.Events.ERROR, { details: 'audioTrackLoadTimeOut', type: 'networkError', fatal: false })
    expect(failures).not.toHaveBeenCalled()
    const fatal = { details: 'levelEmptyError', type: 'networkError', fatal: true }
    client.dispatch(Hls.Events.ERROR, fatal)
    expect(diagnostics).toEqual(['manifest audioTrackLoadTimeOut false', 'manifest levelEmptyError true'])
    expect(failures).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      code: 'MANIFEST_ERROR', message: 'HLS playback failed: levelEmptyError',
    }))
    expect(failures.mock.calls[0][0].cause).toBe(fatal)
    engine.dispose()
  })

  it('reports recoverable stream errors and rejects metadata on a fatal manifest failure', async () => {
    useBrowser()
    const engine = createHlsAdapter().createEngine()
    const stream = vi.fn()
    const failure = vi.fn()
    engine.on('streamerror', stream)
    engine.on('error', failure)
    const loading = engine.load(source())
    const rejected = expect(loading).rejects.toMatchObject({ code: 'MANIFEST_ERROR' })
    await vi.waitFor(() => expect(vendor.instances).toHaveLength(1))
    const [client] = vendor.instances
    client.dispatch(Hls.Events.ERROR, { details: 'fragLoadError', type: 'networkError', fatal: false })
    expect(stream).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'segment', isFatal: false }))
    expect(failure).not.toHaveBeenCalled()
    client.dispatch(Hls.Events.ERROR, { details: 'manifestParsingError', type: 'networkError', fatal: true })
    await rejected
    expect(failure).toHaveBeenCalledOnce()
    expect(client.destroy).toHaveBeenCalledOnce()
    expect(engine.getAdaptiveVariants?.()).toEqual([])
    engine.dispose()
  })
})
