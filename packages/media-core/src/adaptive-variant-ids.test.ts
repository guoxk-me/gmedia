import { describe, expect, it } from 'vitest'
import { DashVariantIds, HlsVariantIds } from './index'

describe('adaptive variant IDs within one source', () => {
  it.each(['level', 'index'] as const)('keeps HLS %s IDs through reordering, steering and removal', (mode) => {
    const ids = new HlsVariantIds(mode)
    const low = { id: 4 }
    const high = { id: 4, attrs: { 'STABLE-VARIANT-ID': 'high' } }
    const lowId = mode === 'level' ? '4' : '0'
    expect(ids.refresh([low, high])).toEqual([lowId, '1'])
    expect(ids.refresh([{ ...high }, low])).toEqual(['1', lowId])
    expect(ids.idAt(0)).toBe('1')
    expect(ids.indexOf('1')).toBe(0)
    ids.refresh([low, { id: 4 }])
    expect(ids.indexOf('1')).toBeUndefined()
    expect(ids.idAt(1)).not.toBe('1')
    expect(ids.idAt(2)).toBeUndefined()
  })

  it.each(['level', 'index'] as const)('protects surviving %s IDs from duplicate stable identifiers', (mode) => {
    const ids = new HlsVariantIds(mode)
    const attrs = { 'STABLE-VARIANT-ID': 'duplicate' }
    const first = { attrs }
    const second = { attrs }
    expect(ids.refresh([first, second])).toEqual(['0', '1'])
    expect(ids.refresh([second, first])).toEqual(['1', '0'])
    expect(ids.refresh([{ ...second }, first])[1]).toBe('0')
    expect(ids.indexOf('1')).toBeUndefined()
    ids.refresh([{ ...second }])
    expect(ids.indexOf('0')).toBeUndefined()
  })

  it.each(['level', 'index'] as const)('never reuses retired HLS %s aliases during long refresh sequences', (mode) => {
    const ids = new HlsVariantIds(mode)
    const original = { id: 4 }
    const first = ids.refresh([original, { id: 4 }])
    for (let cycle = 0; cycle < 10_000; cycle++)
      ids.refresh([{ id: 4 }, { id: 4 }])
    expect(ids.refresh([original, { id: 4 }])).toEqual([first[0], mode === 'level' ? '4:19999' : '1:10000'])
    expect(ids.indexOf(first[1])).toBeUndefined()
    expect(ids.indexOf(mode === 'level' ? '4:0' : '1:0')).toBeUndefined()
  })

  it('retains only potential DASH aliases across thousands of changing periods', () => {
    const ids = new DashVariantIds()
    ids.refresh([{ id: 'auto:0' }, { id: 'auto:1:0' }])
    for (let period = 0; period < 10_000; period++)
      ids.refresh([{ id: `audio-${period}` }, { id: `auto:video-${period}` }])

    // AI modified: an inactive ID is still valid for old fragment events, but must not fill either history.
    expect(ids.publicId('audio-0')).toBe('audio-0')
    expect(ids.representationId('audio-0')).toBeUndefined()
    expect(ids.representationId('auto:video-9999')).toBe('auto:video-9999')
    expect(ids).toHaveProperty('reserved.size', 3)
    expect(ids).toHaveProperty('byRepresentation.size', 2)
    expect(ids.refresh([{ id: 'auto' }])).toEqual(['auto:1'])
    expect(ids.refresh([{ id: 'auto:1' }])).toEqual(['auto:1:1'])
  })

  it('reserves auto and previous DASH aliases across manifest changes', () => {
    const ids = new DashVariantIds()
    expect(ids.refresh([{ id: 'auto' }, { id: 'auto:0' }])).toEqual(['auto:1', 'auto:0'])
    expect(ids.representationId('auto:1')).toBe('auto')
    expect(ids.representationId('auto')).toBeUndefined()
    expect(ids.refresh([{ id: 'auto:1' }])).toEqual(['auto:1:0'])
    expect(ids.representationId('auto:1')).toBeUndefined()
    expect(ids.publicId('auto')).toBe('auto:1')
    expect(ids.publicId(undefined)).toBeUndefined()
    expect(ids.publicId('normal')).toBe('normal')
    expect(ids.refresh([{ id: 'auto' }])).toEqual(['auto:1'])
    expect(new DashVariantIds().refresh([{ id: 'auto:1' }])).toEqual(['auto:1'])
  })
})
