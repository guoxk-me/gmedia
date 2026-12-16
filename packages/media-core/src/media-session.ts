const actions = [
  'play',
  'pause',
  'stop',
  'previoustrack',
  'nexttrack',
  'seekbackward',
  'seekforward',
  'seekto',
] as const satisfies readonly MediaSessionAction[]

// AI modified: each SDK bundles its own copy of this module. Share only the per-session owner order.
const registryKey = Symbol.for('@guoxk/media-core/media-session/v1')
type SystemControls = Pick<MediaSession, 'metadata' | 'playbackState' | 'setActionHandler' | 'setPositionState'>
type Registry = WeakMap<SystemControls, MediaSessionRegistration[]>

function registrationsFor(session: SystemControls): MediaSessionRegistration[] {
  const host = globalThis as typeof globalThis & { [registryKey]?: Registry }
  const registry = host[registryKey] ??= new WeakMap<SystemControls, MediaSessionRegistration[]>()
  let registrations = registry.get(session)
  if (!registrations) {
    registrations = []
    registry.set(session, registrations)
  }
  return registrations
}

export class MediaSessionRegistration {
  private readonly registrations: MediaSessionRegistration[]
  private hasClaimedOwnership = false
  private isReleasing = false

  constructor(private readonly session: SystemControls, private readonly restore: () => void) {
    this.registrations = registrationsFor(session)
  }

  isOwner(): boolean {
    return !this.isReleasing && this.registrations.at(-1) === this
  }

  register(): void {
    const current = this.registrations.at(-1)
    // AI modified: creating an idle player must not displace a playing or explicitly activated owner.
    if (current?.hasClaimedOwnership && !current.isReleasing) {
      this.registrations.unshift(this)
      return
    }
    this.registrations.push(this)
    try {
      this.restore()
    }
    catch (error) {
      this.registrations.pop()
      try {
        this.restorePrevious()
      }
      catch {
        // Preserve the original registration failure.
      }
      throw error
    }
  }

  activate(): void {
    const index = this.registrations.indexOf(this)
    if (this.isReleasing || index < 0)
      return
    const previous = this.registrations.at(-1)
    if (previous === this) {
      this.restore()
      this.hasClaimedOwnership = true
      return
    }
    this.registrations.splice(index, 1)
    this.registrations.push(this)
    try {
      this.restore()
      this.hasClaimedOwnership = true
    }
    catch (error) {
      this.registrations.pop()
      this.registrations.splice(index, 0, this)
      try {
        previous?.restore()
      }
      catch {
        // Keep the previous owner eligible for a retry.
      }
      throw error
    }
  }

  dispose(): void {
    const index = this.registrations.indexOf(this)
    if (index < 0)
      return
    this.isReleasing = true
    this.registrations.splice(index, 1)
    if (index !== this.registrations.length)
      return
    try {
      this.restorePrevious()
    }
    catch (error) {
      // AI modified: retain an inert registration so a repeated dispose can retry the browser handoff.
      this.registrations.push(this)
      throw error
    }
  }

  private restorePrevious(): void {
    for (const action of actions) {
      try {
        this.session.setActionHandler(action, null)
      }
      catch {
        // Browsers may expose only some actions.
      }
    }

    while (this.registrations.at(-1)?.isReleasing)
      this.registrations.pop()
    const previous = this.registrations.at(-1)
    if (previous) {
      previous.restore()
      return
    }

    const failures: unknown[] = []
    try {
      this.session.metadata = null
    }
    catch (error) {
      failures.push(error)
    }
    try {
      this.session.playbackState = 'none'
    }
    catch (error) {
      failures.push(error)
    }
    try {
      this.session.setPositionState?.()
    }
    catch {
      // Position clearing is optional even where the method is present.
    }
    if (failures.length)
      throw failures[0]
  }
}
