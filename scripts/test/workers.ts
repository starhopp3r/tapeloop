// How many test files Vitest runs at once (owner's decision, 2026-12-06).
//
// On the owner's fanless 8-core laptop Vitest's default (one fewer than the cores, 7) ran seven
// heavy test files beside Docker and anything else running, and tests timed out under the load
// (2026-12-05: under 16 spinning threads the full run's load had a median of 49 with the default
// and 28 with 4 workers, for 10% more time). Local runs therefore use at most 4.
//
// CI keeps Vitest's own default: a private repository's runner has 2 CPUs, so Vitest runs one file
// at a time there and a cap changes nothing. `TAPELOOP_TEST_WORKERS` changes it anywhere: a whole
// number, or a percentage of the cores as Vitest reads one ("50%"). Vitest's `--maxWorkers` on the
// command line still wins.

export const LOCAL_WORKER_CAP = 4;

/** The `maxWorkers` for vitest.config.ts, or undefined to keep Vitest's default. */
export function testWorkers(env: NodeJS.ProcessEnv, cores: number): number | string | undefined {
  const set = env.TAPELOOP_TEST_WORKERS?.trim();
  if (set) {
    if (/^\d{1,3}%$/.test(set) && Number.parseInt(set, 10) > 0) return set;
    if (/^\d+$/.test(set) && Number(set) > 0) return Number(set);
    throw new Error(
      `TAPELOOP_TEST_WORKERS must be a whole number above 0 or a percentage such as 50%, not "${set}".`,
    );
  }
  if (env.CI) return undefined;
  // Vitest's own default for a run is one fewer than the cores; never more than that.
  return Math.max(1, Math.min(LOCAL_WORKER_CAP, cores - 1));
}
