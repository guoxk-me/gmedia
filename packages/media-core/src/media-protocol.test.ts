import { describe, expect, it } from 'vitest'
import { createProtocolResolver } from './index'

describe('media protocol selection', () => {
  const protocols = createProtocolResolver({
    hlsMimeTypes: ['application/vnd.apple.mpegurl'],
    acceptsM3u: false,
    invalidUrl: 'throw',
  })

  it('uses protocol and MIME hints before inspecting even a malformed URL', () => {
    const source = { mimeType: ' Application/Dash+XML ; codecs="avc1"', url: 'https://[' }
    expect(protocols.resolve({ ...source, protocol: 'media' })).toBe('media')
    expect(protocols.resolve(source)).toBe('dash')
  })

  it('inspects only the pathname when MIME does not identify a manifest', () => {
    expect(protocols.resolve({ url: '/LIVE.M3U8?token=.mpd', mimeType: 'video/mp4' })).toBe('hls')
    expect(protocols.resolve({ url: '/video.mp4#part.m3u8' })).toBe('media')
    expect(protocols.resolve({})).toBe('media')
  })

  it('keeps resolver policies independent', () => {
    const fallback = createProtocolResolver({
      hlsMimeTypes: ['audio/mpegurl'],
      acceptsM3u: true,
      invalidUrl: 'media',
    })
    expect(fallback.resolve({ url: '/stream.m3u' })).toBe('hls')
    expect(fallback.resolve({ url: 'https://[' })).toBe('media')
    expect(fallback.forMimeType('audio/mpegurl')).toBe('hls')
    expect(protocols.forMimeType('audio/mpegurl')).toBeUndefined()
    expect(protocols.resolve({ url: '/stream.m3u' })).toBe('media')
    expect(protocols.resolve({ url: '/stream.mpd' })).toBe('dash')
    expect(() => protocols.resolve({ url: 'https://[' })).toThrow(TypeError)
  })
})
