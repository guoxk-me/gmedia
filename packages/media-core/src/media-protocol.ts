type MediaProtocol = 'media' | 'hls' | 'dash'

// AI modified: native checks can allocate a media element. Only probe the fallback if it can win.
export function chooseHlsPlayback(
  strategy: 'native-first' | 'hls-first' | 'native-only' | 'hls-only',
  support: { hasNativeHlsSupport: () => boolean, hasHlsRuntimeSupport: () => boolean },
): 'native' | 'hls.js' | undefined {
  if ((strategy === 'native-first' || strategy === 'native-only') && support.hasNativeHlsSupport())
    return 'native'
  if (strategy !== 'native-only' && support.hasHlsRuntimeSupport())
    return 'hls.js'
  if (strategy === 'hls-first' && support.hasNativeHlsSupport())
    return 'native'
}

interface MediaSourceHints {
  readonly protocol?: MediaProtocol
  readonly mimeType?: string
  readonly url?: string
}

interface ProtocolRules {
  hlsMimeTypes: readonly string[]
  acceptsM3u: boolean
  invalidUrl: 'throw' | 'media'
}

export function createProtocolResolver(rules: ProtocolRules) {
  const hlsMimeTypes = new Set(rules.hlsMimeTypes)

  function forMimeType(mimeType: string | undefined): MediaProtocol | undefined {
    const mimeTypeKey = mimeType?.split(';', 1)[0]?.trim().toLowerCase()
    if (mimeTypeKey && hlsMimeTypes.has(mimeTypeKey))
      return 'hls'
    if (mimeTypeKey === 'application/dash+xml')
      return 'dash'
    return undefined
  }

  function resolve(source: MediaSourceHints): MediaProtocol {
    const protocol = source.protocol || forMimeType(source.mimeType)
    if (protocol)
      return protocol
    if (!source.url)
      return 'media'

    // AI modified: inspect only the path, without fetching the manifest or reading signed query parameters.
    let pathname: string
    try {
      pathname = new URL(source.url, 'https://media.invalid').pathname.toLowerCase()
    }
    catch (error) {
      if (rules.invalidUrl === 'throw')
        throw error
      return 'media'
    }
    if (pathname.endsWith('.m3u8') || (rules.acceptsM3u && pathname.endsWith('.m3u')))
      return 'hls'
    if (pathname.endsWith('.mpd'))
      return 'dash'
    return 'media'
  }

  return { forMimeType, resolve }
}
