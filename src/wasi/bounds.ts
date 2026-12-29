// Preview1 reports EFAULT to the guest. Preserve traps and the proc_exit sentinel.
export function checked<
  T extends Record<string, (...args: never[]) => unknown>,
>(api: T): T {
  for (const name of Object.keys(api) as (keyof T)[]) {
    const call = api[name]
    api[name] = ((...args: never[]) => {
      try {
        return call(...args)
      } catch (error) {
        if (error instanceof RangeError) return 21
        throw error
      }
    }) as T[keyof T]
  }
  return api
}
