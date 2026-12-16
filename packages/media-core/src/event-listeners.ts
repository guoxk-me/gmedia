type EventHandler<Payload> = (payload: Payload) => void

// AI modified: retained cleanup handles must forget the subscriber and owner after release.
export function createSubscription(detach: (() => void) | undefined) {
  return {
    unsubscribe() {
      const release = detach
      detach = undefined
      release?.()
    },
    invalidate() {
      detach = undefined
    },
  }
}

interface ListenerGroup<Payload> {
  handlers: Map<EventHandler<Payload>, ReturnType<typeof createSubscription>>
  snapshot?: readonly EventHandler<Payload>[]
  liveDepth: number
}

// AI modified: let each SDK bundle just its own dispatch policy while sharing subscription ownership.
abstract class EventListeners<Events extends object> {
  protected readonly handlers = new Map<keyof Events, ListenerGroup<Events[keyof Events]>>()

  on<EventName extends keyof Events>(eventName: EventName, handler: EventHandler<Events[EventName]>): () => void {
    let listeners = this.handlers.get(eventName)
    if (!listeners) {
      listeners = { handlers: new Map(), liveDepth: 0 }
      this.handlers.set(eventName, listeners)
    }
    const listener = handler as EventHandler<Events[keyof Events]>
    const current = listeners.handlers.get(listener)
    if (current)
      return current.unsubscribe

    const subscription = createSubscription(() => this.off(eventName, handler))
    listeners.handlers.set(listener, subscription)
    listeners.snapshot = undefined
    return subscription.unsubscribe
  }

  once<EventName extends keyof Events>(eventName: EventName, handler: EventHandler<Events[EventName]>): () => void {
    let hasRun = false
    const removeListener = this.on(eventName, (payload) => {
      // AI modified: guard stale outer snapshots as well as re-entrant emits started inside this listener.
      if (hasRun) {
        return
      }
      hasRun = true
      removeListener()
      handler(payload)
    })

    return removeListener
  }

  off<EventName extends keyof Events>(eventName: EventName, handler: EventHandler<Events[EventName]>): void {
    const listeners = this.handlers.get(eventName)
    const listener = handler as EventHandler<Events[keyof Events]>
    const subscription = listeners?.handlers.get(listener)
    if (!listeners || !subscription)
      return

    // AI modified: stale handles must never remove a later registration of the same function.
    subscription.invalidate()
    listeners.handlers.delete(listener)
    listeners.snapshot = undefined
    if (!listeners.liveDepth && !listeners.handlers.size)
      this.handlers.delete(eventName)
  }

  clear<EventName extends keyof Events>(eventName?: EventName): void {
    if (eventName === undefined) {
      for (const name of this.handlers.keys())
        this.clear(name)
      return
    }

    const listeners = this.handlers.get(eventName)
    if (!listeners)
      return
    for (const subscription of listeners.handlers.values())
      subscription.invalidate()
    this.handlers.delete(eventName)
  }
}

export class LiveEventListeners<Events extends object> extends EventListeners<Events> {
  emit<EventName extends keyof Events>(eventName: EventName, payload: Events[EventName]): void {
    const listeners = this.handlers.get(eventName)

    if (!listeners)
      return

    // AI modified: additions must remain visible even if a nested emit temporarily empties the group.
    listeners.liveDepth++
    try {
      for (const handler of listeners.handlers.keys())
        handler(payload)
    }
    finally {
      listeners.liveDepth--
      if (!listeners.liveDepth && !listeners.handlers.size && this.handlers.get(eventName) === listeners)
        this.handlers.delete(eventName)
    }
  }
}

export class SnapshotEventListeners<Events extends object> extends EventListeners<Events> {
  constructor(private readonly reportError: (error: unknown) => void) {
    super()
  }

  emit<EventName extends keyof Events>(eventName: EventName, payload: Events[EventName]): void {
    const listeners = this.handlers.get(eventName)

    if (!listeners)
      return

    // AI modified: snapshot dispatch isolates mutations until the next (possibly nested) emit.
    const handlers = listeners.snapshot ??= [...listeners.handlers.keys()]
    for (const handler of handlers) {
      try {
        handler(payload)
      }
      catch (error) {
        this.reportError(error)
      }
    }
  }
}
