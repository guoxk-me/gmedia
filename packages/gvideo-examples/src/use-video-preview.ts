import type { PlaybackState, VideoMetadata } from '@guoxk/gvideo'
import type { ShallowRef } from 'vue'
import { BlobVideoSource, GVideoError, VideoPlayer } from '@guoxk/gvideo'
import { computed, onBeforeUnmount, shallowRef } from 'vue'

export function useVideoPreview(canvas: Readonly<ShallowRef<HTMLCanvasElement | null>>) {
  let player: VideoPlayer | undefined
  const playbackState = shallowRef<PlaybackState>('idle')
  const metadata = shallowRef<VideoMetadata>()
  const filename = shallowRef('')
  const frameTime = shallowRef(0)
  const isMuted = shallowRef(true)
  const hasFrame = shallowRef(false)
  const failureMessage = shallowRef('')
  const isPlaying = computed(() => playbackState.value === 'playing' || playbackState.value === 'buffering')
  const canSeek = computed(() => hasFrame.value && Number.isFinite(metadata.value?.duration))

  function showFailure(error: unknown): void {
    if (error instanceof GVideoError) {
      // AI modified: dragging the slider supersedes earlier seeks during normal use.
      if (error.code === 'SEEK_ABORTED' || error.code === 'LOAD_ABORTED')
        return
      failureMessage.value = `${error.code} · ${error.message}`
    }
    else {
      failureMessage.value = error instanceof Error ? error.message : '无法读取视频'
    }
  }

  function drawFrame(): void {
    if (!canvas.value || !player || player.isSeeking() || player.getReadyState() < 2)
      return

    try {
      const frame = player.drawToCanvas(canvas.value)
      frameTime.value = frame.currentTime
      hasFrame.value = true
    }
    catch (error) {
      showFailure(error)
    }
  }

  function releasePreview(): void {
    player?.dispose()
    player = undefined
  }

  async function openFile(file: File): Promise<void> {
    releasePreview()
    metadata.value = undefined
    frameTime.value = 0
    hasFrame.value = false
    failureMessage.value = ''
    filename.value = file.name
    playbackState.value = 'idle'
    isMuted.value = true
    if (canvas.value)
      canvas.value.getContext('2d')?.clearRect(0, 0, canvas.value.width, canvas.value.height)

    // AI modified: each selection owns its source and ignores completed work from the previous file.
    const selectedPlayer = new VideoPlayer({ source: new BlobVideoSource(file), preload: 'auto' })
    player = selectedPlayer
    selectedPlayer.on('statechange', (state) => { playbackState.value = state })
    selectedPlayer.on('loadedmetadata', () => { metadata.value = selectedPlayer.getMetadata() })
    selectedPlayer.on('loadeddata', drawFrame)
    selectedPlayer.on('seeked', drawFrame)
    selectedPlayer.on('ended', drawFrame)
    selectedPlayer.on('error', showFailure)
    try {
      await selectedPlayer.load()
      // AI modified: draw presented frames, including the first one, until this file is released.
      if (selectedPlayer === player)
        selectedPlayer.observeFrames(drawFrame)
    }
    catch (error) {
      if (selectedPlayer === player)
        showFailure(error)
    }
  }

  async function togglePlayback(): Promise<void> {
    const activePlayer = player
    if (!activePlayer)
      return

    try {
      if (isPlaying.value)
        activePlayer.pause()
      else
        await activePlayer.play()
    }
    catch (error) {
      if (activePlayer === player)
        showFailure(error)
    }
  }

  async function seekFrame(event: Event): Promise<void> {
    const activePlayer = player
    if (!(event.currentTarget instanceof HTMLInputElement) || !activePlayer)
      return

    frameTime.value = event.currentTarget.valueAsNumber
    try {
      await activePlayer.seek(frameTime.value)
      if (activePlayer === player)
        drawFrame()
    }
    catch (error) {
      if (activePlayer === player)
        showFailure(error)
    }
  }

  function toggleMuted(): void {
    if (player) {
      player.setMuted(!player.isMuted())
      isMuted.value = player.isMuted()
    }
  }

  onBeforeUnmount(releasePreview)
  return { playbackState, metadata, filename, frameTime, isMuted, hasFrame, failureMessage, isPlaying, canSeek, openFile, drawFrame, togglePlayback, seekFrame, toggleMuted }
}
