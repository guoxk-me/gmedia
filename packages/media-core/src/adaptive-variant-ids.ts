interface HlsLevel {
  readonly id?: number
  readonly attrs?: { readonly 'STABLE-VARIANT-ID'?: string }
}

/** One HLS source. Runtime level indexes can change after filtering or content steering. */
export class HlsVariantIds {
  private readonly byLevel = new WeakMap<HlsLevel, string>()
  private byStableId = new Map<string, string>()
  private readonly nextSuffix = new Map<string, number>()
  private readonly indexes = new Map<string, number>()
  private ids: string[] = []

  // AI modified: preserve the initial IDs already exposed by the audio and video adapters.
  constructor(private readonly initialId: 'level' | 'index') {}

  refresh(levels: readonly HlsLevel[]): readonly string[] {
    // AI modified: a duplicate tag cannot identify a replacement. Only reuse unambiguous tags across refreshes.
    const retained = new Set<string>()
    const stableIds = new Set<string>()
    const duplicates = new Set<string>()
    for (const level of levels) {
      const knownId = this.byLevel.get(level)
      if (knownId !== undefined)
        retained.add(knownId)
      const tag = level.attrs?.['STABLE-VARIANT-ID']
      if (!tag)
        continue
      if (stableIds.has(tag))
        duplicates.add(tag)
      stableIds.add(tag)
    }
    const previous = this.byStableId
    this.byStableId = new Map()
    this.indexes.clear()
    this.ids = levels.map((level, index) => {
      const stableId = level.attrs?.['STABLE-VARIANT-ID']
      const uniqueTag = stableId && !duplicates.has(stableId) ? stableId : undefined
      const previousId = uniqueTag ? previous.get(uniqueTag) : undefined
      let id = this.byLevel.get(level) ?? (previousId && !retained.has(previousId) ? previousId : undefined)
      if (id === undefined || this.indexes.has(id)) {
        const preferred = String(this.initialId === 'level' ? level.id ?? index : index)
        // AI modified: HLS bases are numeric. One cursor per base reserves every prior suffix
        // without retaining or scanning all identifiers issued during a long live stream.
        const suffix = this.nextSuffix.get(preferred)
        id = suffix === undefined ? preferred : String(index)
        if (suffix !== undefined && this.nextSuffix.has(id)) {
          id = `${preferred}:${suffix}`
          this.nextSuffix.set(preferred, suffix + 1)
        }
        else {
          this.nextSuffix.set(id, 0)
        }
      }
      this.byLevel.set(level, id)
      if (uniqueTag)
        this.byStableId.set(uniqueTag, id)
      this.indexes.set(id, index)
      return id
    })
    return this.ids
  }

  idAt(index: number): string | undefined {
    return this.ids[index]
  }

  indexOf(id: string): number | undefined {
    return this.indexes.get(id)
  }
}

/** One DASH source. A representation can itself be named "auto" or use a generated suffix. */
export class DashVariantIds {
  private readonly byRepresentation = new Map<string, string>()
  private readonly reserved = new Set<string>(['auto'])
  private readonly active = new Map<string, string>()

  refresh(representations: readonly { readonly id: string }[]): readonly string[] {
    // AI modified: reserve incoming IDs before picking aliases, independent of manifest order.
    const incoming = new Set(representations.map(representation => representation.id))
    this.active.clear()
    return representations.map(({ id }) => {
      let publicId = this.byRepresentation.get(id)
      if (publicId === undefined) {
        publicId = id
        let suffix = 0
        while (this.reserved.has(publicId) || (publicId !== id && incoming.has(publicId)))
          publicId = `${id}:${suffix++}`
        // AI modified: only "auto" and its numeric suffix chains can collide with generated aliases.
        // Ordinary representation IDs identify themselves, even for late fragments of retired periods.
        if (/^auto(?::\d+)*$/.test(id)) {
          this.byRepresentation.set(id, publicId)
          this.reserved.add(publicId)
        }
      }
      this.active.set(publicId, id)
      return publicId
    })
  }

  publicId(representationId: string | undefined): string | undefined {
    if (representationId === undefined)
      return undefined
    // Previous representations still identify earlier switches after a period change.
    return this.byRepresentation.get(representationId) ?? (this.reserved.has(representationId) ? undefined : representationId)
  }

  // AI modified: dash.js may supply either a representation object or its ID on a fragment.
  segmentId(request: { representation?: { id: string }, representationId?: string }): string | undefined {
    return this.publicId(request.representation?.id ?? request.representationId)
  }

  representationId(publicId: string): string | undefined {
    return this.active.get(publicId)
  }
}
