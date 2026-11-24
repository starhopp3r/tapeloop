// When the wafer moves: briefly at startup and while a tool is working, never when idle, never with
// motion turned off, and at most maxFps frames a second. Listeners hear each frame while moving and
// one last frame when it stops, so the wafer settles into a still picture.
import type { WaferFrame } from "./wafer.ts";

export interface MotionOptions {
  enabled: boolean;
  maxFps: number;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

export class Motion {
  private readonly opts: Required<MotionOptions>;
  private readonly start: number;
  private until = 0;
  private working = 0;
  private timer: unknown;
  private stillT = 0;
  private readonly listeners = new Set<() => void>();

  constructor(options: MotionOptions) {
    this.opts = {
      now: () => performance.now(),
      setInterval: (fn, ms) => {
        const h = setInterval(fn, ms);
        h.unref?.();
        return h;
      },
      clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
      ...options,
    };
    this.start = this.opts.now();
  }

  get moving(): boolean {
    return this.opts.enabled && (this.working > 0 || this.opts.now() < this.until);
  }

  /** The frame to draw now. Time is quantised to the frame rate so equal frames compare equal. */
  frame(): WaferFrame {
    if (!this.moving) return { t: this.stillT, moving: false };
    const step = 1 / this.opts.maxFps;
    return { t: Math.floor((this.opts.now() - this.start) / 1000 / step) * step, moving: true };
  }

  /** Moves for a while, as at startup. */
  burst(ms: number): void {
    this.until = Math.max(this.until, this.opts.now() + ms);
    this.ensure();
  }

  /** A tool started (true) or ended (false). */
  setWorking(on: boolean): void {
    this.working = Math.max(0, this.working + (on ? 1 : -1));
    this.ensure();
  }

  onFrame(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private ensure(): void {
    if (this.timer !== undefined || !this.moving) return;
    this.timer = this.opts.setInterval(() => this.tick(), Math.round(1000 / this.opts.maxFps));
  }

  private tick(): void {
    if (!this.moving) {
      this.opts.clearInterval(this.timer);
      this.timer = undefined;
      this.stillT = (this.opts.now() - this.start) / 1000;
    }
    for (const fn of this.listeners) fn();
  }

  dispose(): void {
    if (this.timer !== undefined) this.opts.clearInterval(this.timer);
    this.timer = undefined;
    this.listeners.clear();
  }
}
