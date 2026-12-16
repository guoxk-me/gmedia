import { EventListeners } from '@guoxk/media-core'

type EventHandler<Payload> = (payload: Payload) => void

type ErrorReportingGlobal = typeof globalThis & {
  reportError?: (error: unknown) => void
}

/**
 * A small strongly typed event emitter keyed by an event-to-payload map.
 *
 * Use this concrete utility directly or through composition. Subclassing is not a supported
 * compatibility contract.
 *
 * @typeParam Events Object whose keys are event names and values are their payload types.
 */
export class EventEmitter<Events extends object> {
  // AI modified: retain the public emitter API while sharing subscription management.
  private readonly handlers = new EventListeners<Events>({
    mode: 'snapshot',
    reportError: error => this.reportListenerError(error),
  })

  /**
   * Registers an event listener.
   *
   * @typeParam EventName Event key whose payload type is delivered to the handler.
   * @param eventName Event to observe.
   * @param handler Listener invoked with the event payload.
   * @returns A function that removes this listener.
   */
  on<EventName extends keyof Events>(eventName: EventName, handler: EventHandler<Events[EventName]>): () => void {
    return this.handlers.on(eventName, handler)
  }

  /**
   * Registers a listener that is removed after the next matching event.
   *
   * @typeParam EventName Event key whose payload type is delivered to the handler.
   * @param eventName Event to observe once.
   * @param handler Listener invoked with the next event payload.
   * @returns A function that removes this listener before it runs.
   */
  once<EventName extends keyof Events>(eventName: EventName, handler: EventHandler<Events[EventName]>): () => void {
    return this.handlers.once(eventName, handler)
  }

  /**
   * Removes a previously registered event listener.
   *
   * @typeParam EventName Event key associated with the typed handler.
   * @param eventName Event associated with the listener.
   * @param handler Listener reference originally passed to {@link on}.
   */
  off<EventName extends keyof Events>(eventName: EventName, handler: EventHandler<Events[EventName]>): void {
    this.handlers.off(eventName, handler)
  }

  /**
   * Synchronously notifies listeners for an event.
   *
   * A listener exception does not escape this call or stop sibling listeners. It is passed to
   * `globalThis.reportError` when available; otherwise it is rethrown from a queued microtask.
   * If the reporter also throws, the queued failure is an `AggregateError` containing both errors.
   *
   * @typeParam EventName Event key whose declared payload type is published.
   * @param eventName Event to publish.
   * @param payload Payload delivered to every current listener.
   */
  emit<EventName extends keyof Events>(eventName: EventName, payload: Events[EventName]): void {
    this.handlers.emit(eventName, payload)
  }

  /**
   * Removes registered listeners.
   *
   * @typeParam EventName Optional event key whose listeners should be removed.
   * @param eventName Optional event name. When omitted, every listener is removed.
   */
  clear<EventName extends keyof Events>(eventName?: EventName): void {
    this.handlers.clear(eventName)
  }

  private reportListenerError(error: unknown): void {
    const errorReporter = (globalThis as ErrorReportingGlobal).reportError
    if (errorReporter) {
      try {
        errorReporter(error)
        return
      }
      catch (reportingError) {
        // AI modified: a broken host reporter cannot interrupt the remaining event listeners.
        queueMicrotask(() => {
          throw new AggregateError([error, reportingError], 'Event listener and error reporter failed')
        })
        return
      }
    }

    queueMicrotask(() => {
      throw error
    })
  }
}
