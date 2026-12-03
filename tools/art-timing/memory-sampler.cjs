// Preloaded into the TapeLoop process (NODE_OPTIONS=--require): every second, one JSON line with the
// main thread's memory split and each live worker thread's heap. MEM_SAMPLES names the file. When
// <MEM_SAMPLES>.gc appears, the next sample first runs full garbage collections (and removes it), so
// memory merely not yet collected can be told from memory still held; when <MEM_SAMPLES>.snap appears,
// it writes a heap snapshot to <MEM_SAMPLES>.heapsnapshot.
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
  const gcFile = `${out}.gc`;
  let gc;
  const timer = setInterval(async () => {
    let collected = false;
    if (fs.existsSync(gcFile)) {
      fs.rmSync(gcFile, { force: true });
      if (!gc) {
        require("node:v8").setFlagsFromString("--expose-gc");
        gc = require("node:vm").runInNewContext("gc");
      }
      // Twice, a moment apart: an ArrayBuffer's memory is released by the sweep after the one that
      // found it unreachable.
      gc();
      await new Promise((r) => setTimeout(r, 200));
      gc();
      collected = true;
    }
    // <MEM_SAMPLES>.snap: a heap snapshot beside it (after the collection, when both are asked for).
    if (fs.existsSync(`${out}.snap`) && !fs.existsSync(gcFile)) {
      fs.rmSync(`${out}.snap`, { force: true });
      require("node:v8").writeHeapSnapshot(`${out}.heapsnapshot`);
    }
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
      `${JSON.stringify({ t: Math.round((Date.now() - t0) / 1000), ...(collected ? { gc: true } : {}), threads: workers.size, rss: mb(m.rss), heapUsed: mb(m.heapUsed), heapTotal: mb(m.heapTotal), external: mb(m.external), arrayBuffers: mb(m.arrayBuffers), mainExt: mb(v.external_memory ?? 0), mainMalloc: mb(v.malloced_memory), workers: ws })}\n`,
    );
  }, 1000);
  timer.unref();
}
