/**
 * The panel's side of /chip-art's worker thread (ADR 0013, Amendments, 2026-12-02). Each request
 * replaces any that has not been sent yet, so held keys never queue: at most one request is being
 * worked on and one waits, and the one that waits is always the newest. Answers come back in two
 * parts (`JobShapes`, then `JobFigures`); an answer to a request that a newer one has replaced is
 * still delivered, marked `stale`, so the caller can keep what is still true.
 *
 * Without worker threads (or when the worker cannot start) the same functions run on this thread
 * between events, with the same results.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Raster } from "./convert.js";
import {
  type ArtJob,
  type JobFigures,
  type JobShapes,
  runArtFigures,
  runArtShapes,
} from "./job.js";

export interface JobAnswer {
  shapes?: (a: JobShapes, stale: boolean) => void;
  figures?: (a: JobFigures, stale: boolean) => void;
  error?: (why: string) => void;
}

type Request = { job: Omit<ArtJob, "seq">; answer: JobAnswer };
const noop = () => {};

export class ArtWorker {
  private worker: Worker | undefined;
  private seq = 0;
  private busy:
    | { seq: number; job: Omit<ArtJob, "seq">; answer: JobAnswer; shapes?: JobShapes }
    | undefined;
  private waiting: Request | undefined;
  private rasters = new Map<string, Raster>();
  private closed = false;
  /** "worker" or "this thread", for the timing switch and the information view. */
  where: "worker" | "this thread" = "this thread";

  constructor(o: { inThread?: boolean } = {}) {
    if (o.inThread) return;
    const file = fileURLToPath(new URL("./worker.js", import.meta.url));
    if (!existsSync(file)) return;
    try {
      const w = new Worker(file);
      w.unref();
      w.on(
        "message",
        (m: JobShapes | JobFigures | { seq: number; phase: "error"; error: string }) =>
          this.answer(m),
      );
      w.on("error", () => this.fallBack());
      w.on("exit", () => {
        if (!this.closed && this.worker === w) this.fallBack();
      });
      this.worker = w;
      this.where = "worker";
    } catch {
      this.worker = undefined;
    }
  }

  /** Gives the worker a picture, once, by its hash. */
  setRaster(sha: string, raster: Raster): void {
    if (this.rasters.get(sha) === raster) return;
    this.rasters.set(sha, raster);
    while (this.rasters.size > 3) this.rasters.delete(this.rasters.keys().next().value as string);
    this.worker?.postMessage({ type: "raster", sha, raster });
  }

  /** Asks for a request's answers; replaces a request still waiting. */
  request(job: Omit<ArtJob, "seq">, answer: JobAnswer): void {
    if (this.closed) return;
    this.waiting = { job, answer };
    // Waiting only for the figures of an older request: they are stale now; send this one.
    if (this.busy?.shapes) this.busy = undefined;
    if (!this.busy) this.next();
  }

  /** True while a request is being worked on or waiting. */
  get pending(): boolean {
    return Boolean(this.busy || this.waiting);
  }

  /**
   * Stops all work. The worker thread ends and its memory goes with it; the promise settles once the
   * thread has stopped (at once without one). Callers need not wait for it.
   */
  close(): Promise<void> {
    this.closed = true;
    this.waiting = undefined;
    const w = this.worker;
    this.worker = undefined;
    return w ? w.terminate().then(noop, noop) : Promise.resolve();
  }

  private next(): void {
    const r = this.waiting;
    this.waiting = undefined;
    if (!r || this.closed) return;
    const seq = ++this.seq;
    const job: ArtJob = { ...r.job, seq };
    this.busy = { seq, job: r.job, answer: r.answer };
    if (this.worker) {
      this.worker.postMessage({ type: "job", job });
      return;
    }
    // On this thread, between events.
    setImmediate(() => {
      if (this.closed) return;
      const raster = this.rasters.get(job.model.sha);
      if (!raster) {
        this.answer({ seq, phase: "error", error: "the picture is not loaded" });
        return;
      }
      let a: JobShapes;
      try {
        a = runArtShapes(job, raster);
      } catch (e) {
        this.answer({ seq, phase: "error", error: e instanceof Error ? e.message : String(e) });
        return;
      }
      this.answer(a);
      setImmediate(() => {
        if (this.closed || this.seq !== seq) return;
        try {
          this.answer(runArtFigures(job, raster, a.shapes));
        } catch (e) {
          this.answer({ seq, phase: "error", error: e instanceof Error ? e.message : String(e) });
        }
      });
    });
  }

  private answer(m: JobShapes | JobFigures | { seq: number; phase: "error"; error: string }): void {
    if (this.closed) return;
    const b = this.busy;
    if (m.phase === "shapes") {
      if (!b || b.seq !== m.seq) return;
      const stale = this.waiting !== undefined;
      b.shapes = m;
      b.answer.shapes?.(m, stale);
      // The figures follow only when nothing newer waits; send the newer one now.
      if (this.waiting) {
        this.busy = undefined;
        this.next();
      }
      return;
    }
    if (m.phase === "figures") {
      if (b && b.seq === m.seq) {
        b.answer.figures?.(m, false);
        this.busy = undefined;
        this.next();
      }
      return;
    }
    if (b && b.seq === m.seq) {
      b.answer.error?.(m.error);
      this.busy = undefined;
      this.next();
    }
  }

  private fallBack(): void {
    const w = this.worker;
    this.worker = undefined;
    this.where = "this thread";
    void w?.terminate().catch(noop);
    // A request the worker had: run it here.
    const b = this.busy;
    this.busy = undefined;
    if (b && !this.waiting) this.waiting = { job: b.job, answer: b.answer };
    this.next();
  }
}
