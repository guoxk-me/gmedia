export interface EngineOperationGate<OperationValue = void> {
  readonly completion: Promise<OperationValue>
  resolve: (operationValue: OperationValue) => boolean
  reject: (error: unknown) => boolean
}

// AI modified: engine promises remain observed while lifecycle events can settle their public operation independently.
export function createEngineOperationGate<OperationValue = void>(): EngineOperationGate<OperationValue> {
  // AI modified: a retained engine promise must release the settled public promise and its error stack.
  let pending: { resolve: (operationValue: OperationValue) => void, reject: (error: unknown) => void } | undefined
  const completion = new Promise<OperationValue>((resolve, reject) => {
    pending = { resolve, reject }
  })

  return {
    completion,
    resolve: (operationValue): boolean => {
      if (!pending)
        return false
      const { resolve } = pending
      pending = undefined
      resolve(operationValue)
      return true
    },
    reject: (error): boolean => {
      if (!pending)
        return false
      const { reject } = pending
      pending = undefined
      reject(error)
      return true
    },
  }
}

export function observeEngineOperation<OperationValue>(
  startOperation: () => Promise<OperationValue>,
  operationGate: EngineOperationGate<OperationValue>,
): void {
  let engineOperation: Promise<OperationValue>
  try {
    engineOperation = startOperation()
  }
  catch (error) {
    operationGate.reject(error)
    return
  }

  // Passing the callbacks directly avoids retaining the gate's completion through a closure.
  void Promise.resolve(engineOperation).then(operationGate.resolve, operationGate.reject)
}

// AI modified: an engine may retain its promise indefinitely. Keep player callbacks behind a
// per-call key so disposal can detach all of them, including plays already paused or superseded.
export class PlaybackObservers {
  private callbacks = new WeakMap<object, { started: () => void, failed: (error: unknown) => void }>()

  observe(play: () => Promise<void>, started: () => void, failed: (error: unknown) => void): void {
    const key = {}
    this.callbacks.set(key, { started, failed })
    try {
      void this.wait(key, play())
    }
    catch (error) {
      this.callbacks.get(key)?.failed(error)
    }
  }

  clear(): void {
    this.callbacks = new WeakMap()
  }

  private async wait(key: object, playback: Promise<void>): Promise<void> {
    try {
      await playback
      this.callbacks.get(key)?.started()
    }
    catch (error) {
      this.callbacks.get(key)?.failed(error)
    }
  }
}
