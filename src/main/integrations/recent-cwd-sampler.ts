const DEFAULT_MAX_CWDS = 32

export class RecentCwdSampler {
  private cwds: string[] = []

  constructor(private readonly maxCwds = DEFAULT_MAX_CWDS) {
    if (!Number.isSafeInteger(maxCwds) || maxCwds < 1) {
      throw new RangeError('maxCwds must be a positive safe integer')
    }
  }

  replaceFromRecencyOrder(cwds: Iterable<string>): void {
    const next: string[] = []
    const seen = new Set<string>()

    for (const cwd of cwds) {
      if (cwd.length === 0 || cwd.length > 4_096 || seen.has(cwd)) continue
      seen.add(cwd)
      next.push(cwd)
      if (next.length === this.maxCwds) break
    }

    this.cwds = next
  }

  prioritize(cwd: string): void {
    if (cwd.length === 0 || cwd.length > 4_096) return
    this.cwds = [cwd, ...this.cwds.filter((candidate) => candidate !== cwd)].slice(
      0,
      this.maxCwds,
    )
  }

  list(): string[] {
    return [...this.cwds]
  }
}
