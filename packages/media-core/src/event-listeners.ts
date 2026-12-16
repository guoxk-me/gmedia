type EventHandler<Payload> = (payload: Payload) => void

// AI modified: keep one stable dispatch order until the listener set changes.
type ListenerGroup<Payload> = EventHandler<Payload> | {
  handlers: Set<EventHandler<Payload>>
  snapshot?: readonly EventHandler<Payload>[]
}

type DispatchPolicy = { mode: 'live' } | {
  mode: 'snapshot'
  reportError: (error: unknown) => void
}

export class EventListeners<Events extends object> {
  private readonly handlers = new Map<keyof Events, ListenerGroup<Events[keyof Events]>>()

  constructor(private readonly dispatch: DispatchPolicy) {}

  on<EventName extends keyof Events>(eventName: EventName, handler: EventHandler<Events[EventName]>): () => void {
    const listeners = this.handlers.get(eventName)
    const listener = handler as EventHandler<Events[keyof Events]>
    // AI modified: live dispatch needs a Set from the first registration so additions during emit are visible.
    if (!listeners) {
      this.handlers.set(eventName, this.dispatch.mode === 'live' ? { handlers: new Set([listener]) } : listener)
    }
    else if (typeof listeners === 'function') {
      if (listeners !== listener)
        this.handlers.set(eventName, { handlers: new Set([listeners, listener]) })
    }
    else {
      listeners.handlers.add(listener)
      listeners.snapshot = undefined
    }

    return () => {
      this.off(eventName, handler)
    }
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
    if (typeof listeners === 'function') {
      if (listeners === handler)
        this.handlers.delete(eventName)
    }
    else if (listeners?.handlers.delete(handler as EventHandler<Events[keyof Events]>)) {
      listeners.snapshot = undefined
      if (this.dispatch.mode === 'snapshot' && listeners.handlers.size === 0)
        this.handlers.delete(eventName)
    }
  }

  emit<EventName extends keyof Events>(eventName: EventName, payload: Events[EventName]): void {
    const listeners = this.handlers.get(eventName)

    if (!listeners) {
      return
    }

    if (typeof listeners === 'function') {
      this.notify(listeners, payload)
      return
    }

    // AI modified: snapshot dispatch isolates mutations until the next (possibly nested) emit.
    const handlers = this.dispatch.mode === 'live'
      ? listeners.handlers
      : (listeners.snapshot ??= [...listeners.handlers])
    for (const handler of handlers)
      this.notify(handler, payload)
  }

  private notify(handler: EventHandler<Events[keyof Events]>, payload: Events[keyof Events]): void {
    if (this.dispatch.mode === 'live') {
      handler(payload)
      return
    }
    try {
      handler(payload)
    }
    catch (error) {
      this.dispatch.reportError(error)
    }
  }

  clear<EventName extends keyof Events>(eventName?: EventName): void {
    // AI modified: falsy event keys such as 0 and '' still identify a specific event.
    if (eventName !== undefined) {
      this.handlers.delete(eventName)
      return
    }

    this.handlers.clear()
  }
}
