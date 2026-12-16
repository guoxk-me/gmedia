import type {
  AudioEngine,
  AudioEngineLoadOptions,
  AudioPlayerOptions,
  AudioSourceDescription,
} from '@guoxk/gaudio'
import type { DashAdapterOptions, DashSettingsChanges } from '@guoxk/gaudio/dash'
import type { HlsAdapterOptions } from '@guoxk/gaudio/hls'
import { AudioPlayer, BlobAudioSource, MediaElementAudioEngine } from '@guoxk/gaudio'
import { createDashAdapter } from '@guoxk/gaudio/dash'
import { createHlsAdapter } from '@guoxk/gaudio/hls'
import { LiteAudioPlayer } from '@guoxk/gaudio/lite'

const source: AudioSourceDescription = {
  protocol: 'media',
  url: 'https://example.com/audio.mp3',
}
const hlsOptions: HlsAdapterOptions = {
  playbackStrategy: 'native-first',
}
// AI modified: compile the sparse nested settings accepted by the public DASH adapter contract.
const dashSettings: DashSettingsChanges = {
  streaming: {
    abr: {
      throughput: {
        bandwidthSafetyFactor: 0.8,
      },
    },
  },
}
const dashOptions: DashAdapterOptions = {
  contentType: 'vod',
  settings: dashSettings,
}
const dashAdapter = createDashAdapter(dashOptions)
dashAdapter.updateSettings(dashSettings)
const playerOptions: AudioPlayerOptions = {
  adapters: [
    createHlsAdapter(hlsOptions),
    dashAdapter,
  ],
  source,
  crossOrigin: 'use-credentials',
}

// AI modified: a packed declaration must leave consumer-owned private names available to subclasses.
class ConsumerMediaElementAudioEngine extends MediaElementAudioEngine {
  private isDisposed = false

  private assertUsable(): boolean {
    return !this.isDisposed
  }

  isConsumerUsable(): boolean {
    return this.assertUsable()
  }
}

void ConsumerMediaElementAudioEngine

const blobSource = new BlobAudioSource(new Blob())
if (false) {
  // @ts-expect-error BlobAudioSource owns its object URL for its full lifecycle.
  blobSource.url = 'blob:https://example.com/consumer-owned'
}

// AI modified: compile the asynchronous public disposal contract from a real external TypeScript consumer.
const disposal: Promise<void> = new AudioPlayer(playerOptions).dispose()
void disposal

// AI modified: packed declarations preserve optional browser capabilities and the per-load CORS contract.
const browserCapabilities: Pick<AudioEngine, | 'fastSeek'
  | 'setPreload'
  | 'getPreload'
  | 'setAutoplay'
  | 'getAutoplay'
  | 'getSeekableRanges'
  | 'getPlayedRanges'
  | 'canPlayType'> = {}
const engineLoadOptions: AudioEngineLoadOptions = { crossOrigin: 'anonymous' }
void browserCapabilities
if (false) {
  void new MediaElementAudioEngine().load(blobSource, engineLoadOptions)
  // AI modified: the lite entry accepts URLs and preserves the full native source contract.
  const lite = new LiteAudioPlayer()
  const loading: Promise<void> = lite.load(source.url, engineLoadOptions)
  void loading
  void lite.load(blobSource)
  void lite.dispose()
  // AI modified: an allocated result can become the next read's target in either module format.
  const analyzer = lite.createAnalyzer()
  const frequency = analyzer.getFrequencyData({ binCount: 64 })
  const waveform = analyzer.getWaveformData({ sampleCount: 128 })
  analyzer.getFrequencyData({ target: frequency })
  analyzer.getWaveformData({ target: waveform })
}
