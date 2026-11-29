/**
 * What `tapeloop doctor` and /doctor say about deep research (ADR 0014): whether a Firecrawl key is
 * set (never the key), Firecrawl's balance when it gives one, and whether the document parser image
 * is built, with the command that builds it.
 */

import { homedir } from "node:os";
import type { DoctorCheck } from "../eda/doctor.js";
import type { ResearchPin } from "../pins.js";
import type { BoundRunner } from "../project/run.js";
import { Firecrawl } from "./firecrawl.js";
import { type ParserImage, parserBuildCommand, writeParserContext } from "./parser.js";
import {
  keyFileExposure,
  keyFilePath,
  keyFingerprint,
  plausibleKey,
  type ResolvedKey,
  tapeloopSettingsPath,
} from "./settings.js";

export interface ResearchDoctorDeps {
  run: BoundRunner;
  key: ResolvedKey | undefined;
  pin: ResearchPin;
  image: ParserImage;
  /** The home directory whose ~/.tapeloop holds the key file. */
  home?: string;
  fetchFn?: typeof fetch;
}

export async function researchChecks(d: ResearchDoctorDeps): Promise<DoctorCheck[]> {
  const out: DoctorCheck[] = [];
  const home = d.home ?? homedir();
  if (!d.key) {
    out.push({
      id: "research-key",
      name: "Web research key",
      status: "warn",
      detail:
        "not set: deep research uses the free sources only (Tiny Tapeout's projects, GitHub, arXiv) and plain page reads. `tapeloop web-key` sets a Firecrawl key with hidden input.",
    });
  } else {
    const where =
      d.key.source === "env"
        ? "FIRECRAWL_API_KEY"
        : d.key.source === "file"
          ? keyFilePath(home)
          : tapeloopSettingsPath(home);
    // A key still in tapeloop.json means the launcher's move to the key file did not happen.
    const problem =
      d.key.source === "file"
        ? keyFileExposure(home)
        : d.key.source === "settings"
          ? `it is still in TapeLoop's settings file: the launcher moves it to ${keyFilePath(home)} when it starts, and did not; \`tapeloop web-key\` sets it there`
          : undefined;
    out.push({
      id: "research-key",
      name: "Web research key",
      status: !plausibleKey(d.key.key) ? "fail" : problem ? "warn" : "ok",
      detail: !plausibleKey(d.key.key)
        ? `set in ${where}, but it does not look like a Firecrawl key (fc-…); \`tapeloop web-key\` sets it again`
        : problem
          ? `set in ${where} (${keyFingerprint(d.key.key)}), but ${problem}`
          : `set in ${where} (${keyFingerprint(d.key.key)})`,
    });
    if (plausibleKey(d.key.key)) {
      try {
        const fc = new Firecrawl({
          key: d.key.key,
          baseUrl: d.pin.firecrawl.baseUrl,
          ...(d.fetchFn ? { fetchFn: d.fetchFn } : {}),
        });
        const u = await fc.credits();
        out.push({
          id: "research-credits",
          name: "Firecrawl credits",
          status: u.remaining > 0 ? "ok" : "warn",
          detail: `${u.remaining} left this period${u.plan ? ` of ${u.plan}` : ""}${u.periodEnd ? `, until ${u.periodEnd.slice(0, 10)}` : ""}${u.remaining > 0 ? "" : ": research carries on with the free sources and documents"}`,
        });
      } catch (err) {
        out.push({
          id: "research-credits",
          name: "Firecrawl credits",
          status: "warn",
          detail: `Firecrawl did not say: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  }
  const info = await d.run("docker", ["info", "--format", "{{.ServerVersion}}"], {
    timeoutMs: 20_000,
  });
  if (info.code !== 0) {
    out.push({
      id: "research-parser",
      name: "Document parser",
      status: "warn",
      detail: "Docker is not running: documents (datasheets) are reported as not read until it is.",
    });
    return out;
  }
  const r = await d.run("docker", ["image", "inspect", d.image.tag, "--format", "{{.Size}}"], {
    timeoutMs: 20_000,
  });
  if (r.code === 0) {
    const mb = Math.round(Number(r.stdout.trim()) / 1e6);
    out.push({
      id: "research-parser",
      name: "Document parser",
      status: "ok",
      detail: `${d.image.tag} built (LiteParse ${d.pin.parser.liteparse.version}, LibreOffice ${d.pin.parser.libreoffice}${Number.isFinite(mb) ? `, ${mb} MB` : ""}); remove with: docker image rm ${d.image.tag}`,
    });
  } else {
    out.push({
      id: "research-parser",
      name: "Document parser",
      status: "warn",
      detail: `not built: documents are reported as not read. The image is about ${d.pin.parser.imageSize}; TapeLoop offers it the first time a document needs parsing.`,
      fix: {
        summary: `Build the document parser image (about ${d.pin.parser.imageSize}: LiteParse, LibreOffice, Tesseract's English data)`,
        commands: [{ argv: parserBuildCommand(d.image), cwd: d.image.dir }],
        prepare: () => {
          writeParserContext(d.image);
        },
      },
    });
  }
  return out;
}
