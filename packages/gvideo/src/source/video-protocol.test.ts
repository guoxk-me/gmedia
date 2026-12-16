import { describe, expect, it } from 'vitest'
import { resolveVideoProtocol } from './video-protocol'
import { HttpVideoSource } from './http-video-source'

describe('resolveVideoProtocol', () => {
  it('prefers an explicit protocol over MIME and URL hints', () => {
    const source = new HttpVideoSource({
      url: '/stream.m3u8',
      protocol: 'dash',
      mimeType: 'application/vnd.apple.mpegurl',
    })

    expect(resolveVideoProtocol(source)).toBe('dash')
  })

  it.each([
    'application/vnd.apple.mpegurl',
    'application/x-mpegURL',
  ])('recognizes HLS MIME type %s case-insensitively', (mimeType) => {
    const source = new HttpVideoSource({
      url: '/stream?id=1',
      mimeType,
    })

    expect(resolveVideoProtocol(source)).toBe('hls')
  })

  it('recognizes the DASH MIME type', () => {
    const source = new HttpVideoSource({
      url: '/stream?id=1',
      mimeType: 'application/dash+xml',
    })

    expect(resolveVideoProtocol(source)).toBe('dash')
  })

  it.each([
    ['/video/episode.m3u8?token=abc#start', 'hls'],
    ['/video/episode.MPD?token=abc#start', 'dash'],
  ] as const)('uses the URL pathname extension for %s', (url, protocol) => {
    expect(resolveVideoProtocol(new HttpVideoSource(url))).toBe(protocol)
  })

  it('uses the media engine for unknown URLs', () => {
    expect(resolveVideoProtocol(new HttpVideoSource('/video/episode.mp4'))).toBe('media')
  })

  it('leaves malformed URLs and audio-only playlist hints to native playback', () => {
    expect(resolveVideoProtocol(new HttpVideoSource('https://['))).toBe('media')
    expect(resolveVideoProtocol(new HttpVideoSource({ url: '/playlist.m3u', mimeType: 'audio/mpegurl' }))).toBe('media')
  })
})
