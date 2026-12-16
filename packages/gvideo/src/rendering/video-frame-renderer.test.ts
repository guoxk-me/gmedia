import { describe, expect, it } from 'vitest'
import { FakeCanvasElement } from '../test-support/fake-canvas'
import { FakeVideoElement } from '../test-support/fake-media'
import { VideoFrameRenderer } from './video-frame-renderer'

describe('VideoFrameRenderer', () => {
  it('sizes a standalone canvas once, draws later frames without clearing and returns their time', () => {
    const element = new FakeVideoElement()
    element.readyState = 2
    element.currentTime = 3
    const canvas = new FakeCanvasElement()
    const renderer = new VideoFrameRenderer(element.asVideoElement())
    expect(renderer.drawToCanvas(canvas.asCanvasElement())).toEqual({ width: 640, height: 360, currentTime: 3 })
    renderer.drawToCanvas(canvas.asCanvasElement())
    expect(canvas.resizeCount).toBe(2)
    expect(canvas.context.drawImage).toHaveBeenCalledTimes(2)
    expect(canvas.context.clearRect).not.toHaveBeenCalled()
  })

  it('composites a source crop into an offset rectangle without resetting the bitmap', () => {
    const element = new FakeVideoElement()
    element.readyState = 4
    const canvas = new FakeCanvasElement()
    const renderer = new VideoFrameRenderer(element.asVideoElement())
    renderer.drawToCanvas(canvas.asCanvasElement(), {
      sourceX: 10, sourceY: 8, sourceWidth: 80, sourceHeight: 60, x: 30, y: 0, width: 50, height: 40, clear: true,
    })
    expect(canvas.resizeCount).toBe(0)
    expect(canvas.context.drawImage).toHaveBeenCalledWith(element, 10, 8, 80, 60, 30, 0, 50, 40)
    expect(canvas.context.clearRect).toHaveBeenCalledWith(0, 0, 300, 150)
  })

  it('honors an explicit resize policy, including zero offset', () => {
    const element = new FakeVideoElement()
    element.readyState = 2
    const canvas = new FakeCanvasElement()
    const renderer = new VideoFrameRenderer(element.asVideoElement())
    renderer.drawToCanvas(canvas.asCanvasElement(), { x: 0 })
    renderer.drawToCanvas(canvas.asCanvasElement(), { resizeCanvas: false })
    expect(canvas.resizeCount).toBe(0)
    renderer.drawToCanvas(canvas.asCanvasElement(), { width: 100, height: 100, x: 0, resizeCanvas: true })
    expect([canvas.width, canvas.height]).toEqual([100, 100])
  })

  it('rejects unavailable frames, invalid crops and missing contexts', () => {
    const element = new FakeVideoElement()
    const canvas = new FakeCanvasElement()
    const renderer = new VideoFrameRenderer(element.asVideoElement())
    const error = expect.objectContaining({ code: 'RENDER_ERROR' })
    expect(() => renderer.drawToCanvas(canvas.asCanvasElement())).toThrow(error)
    element.readyState = 4
    element.videoWidth = 0
    expect(() => renderer.drawToCanvas(canvas.asCanvasElement())).toThrow(error)
    element.videoWidth = 640
    expect(() => renderer.drawToCanvas(canvas.asCanvasElement(), { sourceHeight: -1 })).toThrow(error)
    canvas.hasContext = false
    expect(() => renderer.drawToCanvas(canvas.asCanvasElement())).toThrow(error)
  })
})
