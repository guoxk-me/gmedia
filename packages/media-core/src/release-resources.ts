// AI modified: one failed vendor cleanup must not block the others. Retain only failures for retry.
export function releaseResources(releases: Array<() => void>): void {
  const failures: unknown[] = []
  const retry: Array<() => void> = []
  for (const release of releases.splice(0)) {
    try {
      release()
    }
    catch (error) {
      retry.push(release)
      failures.push(error)
    }
  }
  releases.push(...retry)
  if (failures.length)
    throw failures[0]
}
