/** Letter spacing added while an animation plays. It is a runtime-only mark on a
 * layer: the text keeps the line breaks of its resting spacing, so words do not
 * jump from line to line while the letters spread. */
export const tracking = Symbol('calqoTracking');

export function trackingOf(layer: object): number | undefined {
  return (layer as { [tracking]?: number })[tracking];
}

export function withTracking<T extends object>(layer: T, value: number): T {
  return { ...layer, [tracking]: value };
}
