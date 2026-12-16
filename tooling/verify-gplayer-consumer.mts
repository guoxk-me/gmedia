import type { AudioPlaylistTrack, AudioSourceInput } from '@guoxk/gaudio'
import type { PlaybackTarget, PlayerSnapshot } from '@guoxk/gplayer'
import type { VideoPlaylistTrack, VideoSourceInput } from '@guoxk/gvideo'
import { AudioPlayer, GAudioError } from '@guoxk/gaudio'
import { PlayerController } from '@guoxk/gplayer'
import { GVideoError, VideoPlayer } from '@guoxk/gvideo'

// AI modified: compile the installed declarations and run the same consumer without a DOM.
export async function verifyPlayback() {
  const audio = new AudioPlayer()
  const video = new VideoPlayer()
  const music = new PlayerController(audio satisfies PlaybackTarget<AudioSourceInput, AudioPlaylistTrack>)
  const movie = new PlayerController(video satisfies PlaybackTarget<VideoSourceInput, VideoPlaylistTrack>)
  music.setPlaylist([{ source: '/song', audioTracks: [{ id: 'original', source: '/original' }] }])
  movie.setPlaylist([{ source: '/movie', fallbackSources: ['/backup'] }])

  // AI modified: exercise both packed SDKs through the same controller without installing media-core.
  for (const [controls, PlaybackError, expectedSource] of [[music, GAudioError, '/original'], [movie, GVideoError, '/movie']] as const) {
    const selected = controls.getSnapshot()
    if (selected.sourceUrl !== expectedSource || selected.playlistIndex !== 0)
      throw new Error('Controller did not follow the selected playlist source')
    const updates: PlayerSnapshot[] = []
    const unsubscribe = controls.subscribe(snapshot => updates.push(snapshot))
    controls.setLoop(true)
    controls.setLoop(true)
    controls.refresh()
    if (updates.length !== 2 || updates[0] !== selected || updates[1] !== controls.getSnapshot() || !updates[1].isLooping)
      throw new Error('Expected one synchronous update for a changed playback setting')
    unsubscribe()
    controls.setPlaylist([])
    if (updates.at(-1) === controls.getSnapshot() || updates.length !== 2)
      throw new Error('Detached subscriber received a playlist update')
    const snapshots: PlayerSnapshot[] = []
    controls.subscribe(snapshot => snapshots.push(snapshot))
    const failure: unknown = await controls.load().catch((error: unknown) => error)
    if (!(failure instanceof PlaybackError) || failure.code !== 'SOURCE_UNAVAILABLE')
      throw new Error('Missing original player error')
    if (controls.getPlaybackDiagnostics()?.lastErrorCode !== failure.code)
      throw new Error('Missing playback diagnostics from the installed SDK')
    const last = controls.getSnapshot()
    if (snapshots.length !== 2 || last !== snapshots.at(-1) || last.error !== failure || !Object.isFrozen(last))
      throw new Error('Expected one immutable error snapshot after the initial snapshot')
    controls.setSource('/replaced')
    const replacement = controls.getSnapshot()
    if (replacement.error || replacement.sourceUrl !== '/replaced' || replacement.state !== 'idle')
      throw new Error('Replacement retained the previous playback failure')
    controls.dispose()
    if (controls.getSnapshot() !== replacement)
      throw new Error('Detached controller lost its snapshot')
  }
  audio.setSource('/still-owned')
  video.setSource('/still-owned')
  await audio.dispose()
  video.dispose()
}
