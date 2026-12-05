// Test-only preload (node --import). Records every fetch() URL to TAPELOOP_TEST_FETCH_LOG and
// never touches the network: pi.dev endpoints get canned replies, everything else fails.
// TAPELOOP_TEST_LATEST_PI sets the version pi.dev/api/latest-version reports.
// TAPELOOP_TEST_LIVE_DIR serves the startup check's sources (ADR 0011) from files there:
// submission-stats.json, chips.html, refs-<repo>.txt and npm-<name>.json; a source without a file
// answers 404. TAPELOOP_TEST_LIVE_DELAY_MS holds each of those answers back that long;
// TAPELOOP_TEST_LIVE_HOLD names a file and holds them back until it exists, so a test decides when
// the sources answer instead of racing a delay against the launcher's start.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

function liveFile(url) {
  const dir = process.env.TAPELOOP_TEST_LIVE_DIR;
  if (!dir) return undefined;
  const { hostname, pathname } = new URL(url);
  if (hostname === "app.tinytapeout.com" && pathname === "/api/shuttles/submission-stats")
    return join(dir, "submission-stats.json");
  if (hostname === "tinytapeout.com" && pathname === "/chips/") return join(dir, "chips.html");
  const refs = /^\/[^/]+\/([^/]+)\.git\/info\/refs$/.exec(pathname);
  if (hostname === "github.com" && refs) return join(dir, `refs-${refs[1]}.txt`);
  if (hostname === "registry.npmjs.org")
    return join(dir, `npm-${decodeURIComponent(pathname.slice(1)).replace("/", "__")}.json`);
  return undefined;
}

const log = process.env.TAPELOOP_TEST_FETCH_LOG;

/** The request's header names, lowercased, from a Request and the init's headers. */
function headerNames(input, init) {
  const names = new Set();
  const add = (h) => {
    if (!h) return;
    for (const [k] of new Headers(h)) names.add(k.toLowerCase());
  };
  if (typeof input === "object" && input !== null && "headers" in input) add(input.headers);
  add(init?.headers);
  return [...names].sort();
}

async function recordingFetch(input, init) {
  const url =
    typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url);
  if (log) appendFileSync(log, `${url}\n`);
  const { pathname, hostname } = new URL(url);
  // TAPELOOP_TEST_HEADER_LOG records the header names of each request to openrouter.ai, one JSON
  // array a line, and answers it with an authentication error, so no model runs.
  const headerLog = process.env.TAPELOOP_TEST_HEADER_LOG;
  if (headerLog && hostname === "openrouter.ai") {
    appendFileSync(headerLog, `${JSON.stringify(headerNames(input, init))}\n`);
    return Response.json({ error: { message: "test: no model", code: 401 } }, { status: 401 });
  }
  if (hostname === "pi.dev" && pathname === "/api/latest-version") {
    const version = process.env.TAPELOOP_TEST_LATEST_PI ?? "0.0.0";
    return Response.json({ version });
  }
  if (hostname === "pi.dev" && pathname === "/api/report-install") {
    return new Response(null, { status: 204 });
  }
  const file = liveFile(url);
  if (file) {
    const delay = Number(process.env.TAPELOOP_TEST_LIVE_DELAY_MS ?? 0);
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    const hold = process.env.TAPELOOP_TEST_LIVE_HOLD;
    while (hold && !existsSync(hold)) await new Promise((r) => setTimeout(r, 50));
    return existsSync(file)
      ? new Response(readFileSync(file))
      : new Response("Not found", { status: 404 });
  }
  throw new TypeError(`network disabled in TapeLoop tests: ${url}`);
}

// Pi's configureHttpDispatcher calls undici.install(), which replaces globalThis.fetch. Keep the
// recorder in place by ignoring that assignment; Pi then treats the recorder as its fetch.
Object.defineProperty(globalThis, "fetch", {
  configurable: false,
  enumerable: true,
  get: () => recordingFetch,
  set: () => {},
});
