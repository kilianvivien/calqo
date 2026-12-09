import type { TFunction } from 'i18next';

/** Plain translator signature used by non-React helpers that build keys at runtime. */
export type Translate = (key: string, opts?: Record<string, unknown>) => string;

/**
 * Narrow a typed i18next `t` to {@link Translate}. i18next 27's `TFunction`
 * only accepts statically known keys, so dynamic keys need this escape hatch.
 * Returns the same function, keeping memo dependencies stable.
 */
export function asTranslate<Ns extends string>(t: TFunction<Ns>): Translate {
  return t as unknown as Translate;
}
