import type { VideoEngineAdapter } from './engine/video-engine-adapter'
import { VideoEngineRouter } from './engine/video-engine-router'
import { GVideoError } from './errors/errors'
import { captureVideoFrame, type FrameCaptureOptions } from './rendering/frame-capture'
import { BlobVideoSource } from './source/blob-video-source'
import { HttpVideoSource } from './source/http-video-source'
import type { VideoSourceInput } from './source/video-source'

export interface ThumbnailOptions extends Omit<FrameCaptureOptions, 'time' | 'output'> {
  /** Use fresh adapter instances, separate from any visible player. */
  adapters?: readonly VideoEngineAdapter[]
  signal?: AbortSignal
}

/** Encode one Blob per timestamp, preserving the supplied order and duplicates. */
export async function generateThumbnails(
  source: VideoSourceInput | Blob,
  times: readonly number[],
  options: ThumbnailOptions = {},
): Promise<Blob[]> {
  const { adapters, signal, ...capture } = options
  signal?.throwIfAborted()
  if (times.length === 0) return []
  const positions = [...times]
  if (positions.some(time => !Number.isFinite(time) || time < 0)) {
    throw new RangeError('Thumbnail times must be finite and non-negative')
  }

  // AI modified: the detached engine owns all seeks without mounting a player or system controls.
  const videoSource = source instanceof Blob ? new BlobVideoSource(source)
    : typeof source === 'string' || !('open' in source) ? new HttpVideoSource(source) : source
  const engine = new VideoEngineRouter({ adapters })
  const release = () => engine.dispose()
  signal?.addEventListener('abort', release, { once: true })
  try {
    engine.setPreload('auto')
    await engine.load(videoSource)
    const element = engine.getVideoElement()
    if (!element) throw new GVideoError('RENDER_ERROR', 'The thumbnail engine does not expose a video element')
    const thumbnails: Blob[] = []
    for (const time of positions) {
      await engine.seek(time)
      signal?.throwIfAborted()
      thumbnails.push(await captureVideoFrame(element, { ...capture, output: 'blob' }, signal))
      signal?.throwIfAborted()
    }
    return thumbnails
  } catch (cause) {
    signal?.throwIfAborted()
    throw cause
  } finally {
    signal?.removeEventListener('abort', release)
    release()
  }
}
