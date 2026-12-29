import type { Limits, SpawnOptions } from '../types.js'
export class Resources {
  readonly limits: Readonly<Limits>
  #jobs = new Map<number, { group: number; pages: number; bytes: number }>()
  #pages = 0
  #bytes = 0
  constructor({
    processes = 16,
    pages = 4096,
    output = 1048576,
    perGroup = processes,
  }: Partial<Limits> = {}) {
    for (const [n, max] of [
      [processes, 16],
      [pages, 16384],
      [output, 1048576],
      [perGroup, processes],
    ])
      if (!Number.isInteger(n) || n < 1 || n > max) throw Error('EINVAL')
    this.limits = Object.freeze({ processes, pages, output, perGroup })
  }
  groupFull(group?: number) {
    if (group === undefined || this.limits.perGroup === this.limits.processes)
      return false
    let active = 0
    for (const job of this.#jobs.values())
      if (job.group === group && ++active >= this.limits.perGroup) return true
    return false
  }
  fits({ group, maxPages = 256, limit = 65536 }: SpawnOptions = {}) {
    const cap = this.limits
    if (
      !Number.isInteger(maxPages) ||
      maxPages < 1 ||
      maxPages > 1024 ||
      !Number.isInteger(limit) ||
      limit < 0 ||
      limit > 65536
    )
      throw Error('EINVAL')
    if (maxPages > cap.pages || limit > cap.output) throw Error('EDQUOT')
    return (
      this.#jobs.size < cap.processes &&
      !this.groupFull(group) &&
      this.#pages + maxPages <= cap.pages &&
      this.#bytes + limit <= cap.output
    )
  }
  add(pid: number, group: number, pages: number, bytes: number) {
    this.#jobs.set(pid, { group, pages, bytes })
    this.#pages += pages
    this.#bytes += bytes
  }
  remove(pid: number) {
    const { pages, bytes } = this.#jobs.get(pid)!
    this.#jobs.delete(pid)
    this.#pages -= pages
    this.#bytes -= bytes
  }
  members(group: number) {
    return [...this.#jobs]
      .filter(([, job]) => job.group === group)
      .map(([pid]) => pid)
  }
  usage() {
    return { pages: this.#pages, output: this.#bytes, limits: this.limits }
  }
}
