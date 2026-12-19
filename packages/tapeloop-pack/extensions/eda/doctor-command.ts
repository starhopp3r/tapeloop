// /doctor: the same checks as `tapeloop doctor`, inside a session. Each failed item's fix is shown
// with its exact commands and runs only after the user confirms it. Fixes that need a terminal
// (sudo) are shown for the user to run with `!`. `/doctor --check-pins` compares the pins with
// upstream.
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  checkPins,
  childEnv,
  ciToolsCheck,
  createRunDir,
  defaultRunner,
  doctorChecks,
  formatDoctor,
  formatFixCommand,
  formatPinFindings,
  liveNow,
  loadPins,
  loadTemplates,
  ocrLanguages,
  parserImage,
  type Runner,
  readResearchSettings,
  researchChecks,
  researchDirs,
  resolveKey,
  runIn,
  runStep,
  type StepRunner,
  tapeloopSettingsPath,
  templateLive,
} from "@tapeloop/shared";
import type { ProjectModel } from "../core/project.ts";
import { confirmDialog } from "../ui/dialogs.ts";

export interface DoctorCommandDeps {
  model: ProjectModel;
  run?: Runner;
  exec?: StepRunner;
  fetchText?: (url: string) => Promise<string>;
  /** The home directory whose ~/.tapeloop the checks read; default the user's. Replaced in tests. */
  home?: string;
}

async function say(
  ctx: ExtensionCommandContext,
  message: string,
  level: "info" | "warning" | "error" = "info",
) {
  if (ctx.hasUI) {
    ctx.ui.notify(message, level);
    return;
  }
  // Print and JSON modes keep stdout for Pi; extension output goes to stderr (see core/index.ts).
  await new Promise<void>((resolve) => process.stderr.write(`${message}\n`, () => resolve()));
}

export async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "tapeloop" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export async function handleDoctor(
  args: string,
  ctx: ExtensionCommandContext,
  deps: DoctorCommandDeps,
): Promise<void> {
  const run = deps.run ?? defaultRunner;
  if (args.split(/\s+/).includes("--check-pins")) {
    const pins = loadPins();
    const findings = await checkPins(loadTemplates(), {
      fetchText: deps.fetchText ?? fetchText,
      run: runIn(run, ctx.cwd),
      analog: pins.analog,
      simulation: pins.simulation,
      viewer: pins.viewer,
      precheck: pins.precheck,
      art: pins.art,
      research: pins.research,
    });
    const warn = findings.some((f) => f.status === "warn");
    await say(ctx, formatPinFindings(findings).join("\n"), warn ? "warning" : "info");
    return;
  }
  // Deep research (ADR 0014): the key (never shown), the balance and the parser image.
  const research = async () => {
    const pins = loadPins();
    const settingsPath = tapeloopSettingsPath(deps.home);
    return researchChecks({
      run: runIn(run, ctx.cwd),
      key: resolveKey(process.env, deps.home),
      pin: pins.research,
      image: parserImage(
        pins.research.parser,
        ocrLanguages(readResearchSettings(settingsPath).ocrLanguage),
        researchDirs(deps.home).parser,
      ),
      ...(deps.home ? { home: deps.home } : {}),
    });
  };
  const identity = deps.model.status(ctx.cwd).identity;
  if (!identity.template) {
    await say(
      ctx,
      [
        `No TapeLoop project here, so there are no chip tools to check. ${identity.notes.join(" ")}`,
        ...formatDoctor(await research()),
      ].join("\n"),
      "warning",
    );
    return;
  }
  let checks = [
    ...(await doctorChecks(identity.root, identity.template, {
      run,
      ...(deps.home ? { home: deps.home } : {}),
    })),
    ...(await research()),
  ];
  const failed = checks.filter((c) => c.status === "fail");
  // What CI runs, from the session's live information (ADR 0011): no request of its own.
  const now = liveNow();
  const ci = ciToolsCheck(
    identity.template,
    templateLive(identity.template, now),
    now,
    identity.shuttle,
  );
  await say(
    ctx,
    [
      `Doctor for ${identity.template.id} (${identity.template.pin.pdk}):`,
      ...(ci ? formatDoctor([ci]) : []),
      ...formatDoctor(checks, identity.root),
    ].join("\n"),
    failed.length ? "warning" : "info",
  );
  if (!ctx.hasUI) return;
  const exec = deps.exec ?? runStep;
  const handled = new Set<string>();
  // Fixes build on each other (the environment, then LibreLane, then the PDK it names), so checks
  // run again after every fix and the next fixable item is offered.
  for (;;) {
    const c = checks.find(
      (x) => x.fix && (x.status === "fail" || x.status === "warn") && !handled.has(x.id),
    );
    if (!c?.fix) break;
    handled.add(c.id);
    const commands = c.fix.commands
      .map((x) => `$ ${formatFixCommand(x, identity.root)}`)
      .join("\n");
    if (c.fix.interactive) {
      await say(
        ctx,
        `${c.name}: this fix needs a terminal. Run it yourself, for example with ! in the prompt:\n${commands}`,
        "warning",
      );
      continue;
    }
    const preview = c.fix.preview ? `${c.fix.preview.join("\n")}\n\n` : "";
    const ok = await confirmDialog(
      ctx,
      `Fix ${c.name}? ${c.fix.summary}`,
      `${preview}TapeLoop will run:\n\n${commands}`,
    );
    if (!ok) continue;
    c.fix.prepare?.();
    const runDir = createRunDir(identity.root, "doctor");
    let n = 0;
    let failure: string | undefined;
    for (const cmd of c.fix.commands) {
      n++;
      const [command, ...cargs] = cmd.argv as [string, ...string[]];
      ctx.ui.setStatus("tapeloop-doctor", `${c.name}: ${formatFixCommand(cmd, identity.root)}`);
      const res = await exec(
        {
          label: c.fix.summary,
          command,
          args: cargs,
          cwd: cmd.cwd ?? identity.root,
          env: childEnv(process.env),
          log: `${runDir.dir}/${String(n).padStart(2, "0")}-${c.id}.log`,
        },
        { onLine: (l) => ctx.ui.setStatus("tapeloop-doctor", `${c.name}: ${l.slice(0, 100)}`) },
      );
      if (res.code !== 0) {
        failure = `${formatFixCommand(cmd, identity.root)} exited with ${res.code}; log in ${runDir.rel}${c.fix.onFailure ? `. ${c.fix.onFailure}` : ""}`;
        break;
      }
    }
    ctx.ui.setStatus("tapeloop-doctor", undefined);
    await say(
      ctx,
      failure ? `${c.name}: fix failed: ${failure}` : `${c.name}: fixed`,
      failure ? "error" : "info",
    );
    if (failure) break;
    checks = [
      ...(await doctorChecks(identity.root, identity.template, {
        run,
        ...(deps.home ? { home: deps.home } : {}),
      })),
      ...(await research()),
    ];
  }
}

export function registerDoctor(pi: ExtensionAPI, deps: DoctorCommandDeps): void {
  pi.registerCommand("doctor", {
    description:
      "Check the chip tool environment for this project and offer fixes (--check-pins: compare pins with upstream)",
    handler: async (args, ctx) => handleDoctor(args, ctx, deps),
  });
}
