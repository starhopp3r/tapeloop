// Test-only preload (node --import). Records every fetch() URL to TAPELOOP_TEST_FETCH_LOG and
// never touches the network: pi.dev endpoints get canned replies, everything else fails.
// TAPELOOP_TEST_LATEST_PI sets the version pi.dev/api/latest-version reports.
import { appendFileSync } from "node:fs";

const log = process.env.TAPELOOP_TEST_FETCH_LOG;

async function recordingFetch(input) {
  const url =
    typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url);
  if (log) appendFileSync(log, `${url}\n`);
  const { pathname, hostname } = new URL(url);
  if (hostname === "pi.dev" && pathname === "/api/latest-version") {
    const version = process.env.TAPELOOP_TEST_LATEST_PI ?? "0.0.0";
    return Response.json({ version });
  }
  if (hostname === "pi.dev" && pathname === "/api/report-install") {
    return new Response(null, { status: 204 });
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
