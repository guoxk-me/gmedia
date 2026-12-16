import { vi } from 'vitest'

type CanvasDrawingContext = Pick<CanvasRenderingContext2D, 'clearRect' | 'drawImage'>

// AI modified: count bitmap resets even when a caller reassigns the existing canvas size.
export class FakeCanvasElement {
  private bitmapWidth = 300
  private bitmapHeight = 150
  readonly context: CanvasDrawingContext = { clearRect: vi.fn(), drawImage: vi.fn() }
  hasContext = true
  resizeCount = 0

  get width(): number { return this.bitmapWidth }
  set width(width: number) {
    this.bitmapWidth = width
    this.resizeCount++
  }

  get height(): number { return this.bitmapHeight }
  set height(height: number) {
    this.bitmapHeight = height
    this.resizeCount++
  }

  getContext(): CanvasDrawingContext | null {
    return this.hasContext ? this.context : null
  }

  asCanvasElement(): HTMLCanvasElement {
    return this as unknown as HTMLCanvasElement
  }
}
