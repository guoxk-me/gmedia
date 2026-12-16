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
