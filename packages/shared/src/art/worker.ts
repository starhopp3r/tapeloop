/**
 * The worker thread behind /chip-art (ADR 0013, Amendments, 2026-12-02): it keeps the pictures it
 * was given by their hash and answers each request with `runArtShapes`, then, unless a newer request
 * has arrived in the meantime, `runArtFigures`. The panel's thread only writes to the terminal.
 */
import { parentPort } from "node:worker_threads";
import type { Raster } from "./convert.js";
import { type ArtJob, runArtFigures, runArtShapes } from "./job.js";

export type WorkerMessage =
  | { type: "raster"; sha: string; raster: Raster }
  | { type: "job"; job: ArtJob };

const port = parentPort;
if (port) {
  const rasters = new Map<string, Raster>();
  let latest = 0;
  port.on("message", (msg: WorkerMessage) => {
    if (msg.type === "raster") {
      rasters.delete(msg.sha);
      rasters.set(msg.sha, msg.raster);
      while (rasters.size > 3) rasters.delete(rasters.keys().next().value as string);
      return;
    }
    const job = msg.job;
    latest = Math.max(latest, job.seq);
    const raster = rasters.get(job.model.sha);
    if (!raster) {
      port.postMessage({ seq: job.seq, phase: "error", error: "the picture is not loaded" });
      return;
    }
    try {
      const a = runArtShapes(job, raster);
      const buffers = [
        ...Object.values(a.images).map((i) => i.png.buffer),
        ...(a.previews ?? []).map((p) => p.image.png.buffer),
      ] as ArrayBuffer[];
      port.postMessage(a, buffers);
      // The figures only for the newest request: one that arrived since makes them stale.
      setImmediate(() => {
        if (latest !== job.seq) return;
        try {
          port.postMessage(runArtFigures(job, raster, a.shapes));
        } catch (e) {
          port.postMessage({ seq: job.seq, phase: "error", error: String(e) });
        }
      });
    } catch (e) {
      port.postMessage({
        seq: job.seq,
        phase: "error",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  });
}
