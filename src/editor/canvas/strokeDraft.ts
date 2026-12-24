import type { PressureTrace } from './freehandGeometry';

/** The brush stroke being drawn. It lives outside React state so a new point
 * renders only the draft, not the whole stage. */
export class StrokeDraft {
  points: number[] | null = null;
  /** Pressure samples for the points (Apple Pencil / stylus force). */
  trace: PressureTrace = { values: [], real: false };
  private version = 0;
  private listeners = new Set<() => void>();

  start(x: number, y: number): void {
    this.trace = { values: [], real: false };
    this.points = [x, y];
    this.changed();
  }

  add(x: number, y: number): void {
    this.points?.push(x, y);
    this.changed();
  }

  clear(): void {
    if (!this.points) return;
    this.points = null;
    this.changed();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  private changed(): void {
    this.version++;
    this.listeners.forEach((listener) => listener());
  }
}
