import type { AdaptiveVariant, AdaptiveVideoProtocol, PlaybackState } from '@guoxk/gvideo'
import type { ShallowRef } from 'vue'
import { VideoPlayer } from '@guoxk/gvideo'
import { onBeforeUnmount, shallowRef } from 'vue'

export function useAdaptivePreview(host: Readonly<ShallowRef<HTMLDivElement | null>>) {
  let player: VideoPlayer | undefined
  let selection = 0
  const state = shallowRef<PlaybackState>('idle')
  const implementation = shallowRef('')
  const variants = shallowRef<readonly AdaptiveVariant[]>([])
  const quality = shallowRef('auto')
  const currentVariant = shallowRef('')
  const loadedSegments = shallowRef(0)
  const failure = shallowRef('')

  function release(): void {
    selection++
    player?.dispose()
    player = undefined
    host.value?.replaceChildren()
  }

  async function loadStream(protocol: AdaptiveVideoProtocol): Promise<void> {
    release()
    const request = selection
    state.value = 'loading'
    quality.value = 'auto'
    currentVariant.value = ''
    loadedSegments.value = 0
    variants.value = []
    failure.value = ''
    implementation.value = ''
    try {
      // AI modified: load a vendor SDK only after the visitor selects its protocol.
      const adapter = protocol === 'hls'
        ? (await import('@guoxk/gvideo/hls')).createHlsAdapter({ playbackStrategy: 'hls-first' })
        : (await import('@guoxk/gvideo/dash')).createDashAdapter()
      if (request !== selection) return
      const filename = protocol === 'hls' ? 'sample.m3u8' : 'sample.mpd'
      const preview = new VideoPlayer({
        source: { protocol, url: `${import.meta.env.BASE_URL}streams/${filename}` },
        adapters: [adapter],
      })
      player = preview
      preview.on('statechange', playback => { state.value = playback })
      preview.on('adaptivechange', playback => { implementation.value = playback.implementation })
      preview.on('manifestloaded', manifest => {
        variants.value = manifest.variants
        quality.value = preview.getAdaptiveQualitySelection()
      })
      preview.on('variantchange', change => { currentVariant.value = change.variantId ?? '' })
      preview.on('segmentloaded', () => { loadedSegments.value++ })
      preview.on('error', error => { failure.value = error.message })
      await preview.load()
      if (request !== selection) return
      const element = preview.getVideoElement()
      if (element && host.value) {
        element.controls = true
        host.value.replaceChildren(element)
      }
    } catch (error) {
      if (request !== selection) return
      state.value = 'error'
      failure.value = error instanceof Error ? error.message : String(error)
    }
  }

  async function selectQuality(event: Event): Promise<void> {
    const preview = player
    if (!preview || !(event.currentTarget instanceof HTMLSelectElement)) return
    const select = event.currentTarget
    try {
      await preview.setAdaptiveQuality(select.value)
      if (preview === player) quality.value = preview.getAdaptiveQualitySelection()
    } catch (error) {
      if (preview !== player) return
      select.value = preview.getAdaptiveQualitySelection()
      failure.value = error instanceof Error ? error.message : String(error)
    }
  }

  onBeforeUnmount(release)
  return { state, implementation, variants, quality, currentVariant, loadedSegments, failure, loadStream, selectQuality }
}
