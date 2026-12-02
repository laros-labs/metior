/** A value kept and handed out again, frozen with every object and array in it, so no caller changes another call's answer. */
export type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T

export function freezeDeep<T>(value: T): Frozen<T> {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value))
    return value as Frozen<T>
  for (const inner of Object.values(value)) freezeDeep(inner)
  return Object.freeze(value) as Frozen<T>
}
