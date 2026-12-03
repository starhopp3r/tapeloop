// Preloaded into the TapeLoop process (NODE_OPTIONS=--require): every second, one JSON line with the
// main thread's memory split and each live worker thread's heap. MEM_SAMPLES names the file.
const fs = require("node:fs");
const wt = require("node:worker_threads");
const { syncBuiltinESMExports } = require("node:module");
const out = process.env.MEM_SAMPLES;
if (out && wt.isMainThread) {
  const workers = new Set();
  const Orig = wt.Worker;
  class Tracked extends Orig {
    constructor(...a) {
      super(...a);
      workers.add(this);
      this.once("exit", () => workers.delete(this));
    }
  }
  wt.Worker = Tracked;
  syncBuiltinESMExports();
  const t0 = Date.now();
  const mb = (b) => Math.round(b / 1048576);
  const timer = setInterval(async () => {
    const m = process.memoryUsage();
    const v = require("node:v8").getHeapStatistics();
    const ws = [];
    for (const w of workers) {
      try {
        const h = await w.getHeapStatistics();
        ws.push({
          used: mb(h.used_heap_size),
          total: mb(h.total_heap_size),
          ext: mb(h.external_memory ?? 0),
          malloc: mb(h.malloced_memory),
          peakMalloc: mb(h.peak_malloced_memory),
        });
      } catch {}
    }
    fs.appendFileSync(
      out,
      `${JSON.stringify({ t: Math.round((Date.now() - t0) / 1000), rss: mb(m.rss), heapUsed: mb(m.heapUsed), heapTotal: mb(m.heapTotal), external: mb(m.external), arrayBuffers: mb(m.arrayBuffers), mainExt: mb(v.external_memory ?? 0), mainMalloc: mb(v.malloced_memory), workers: ws })}\n`,
    );
  }, 1000);
  timer.unref();
}
