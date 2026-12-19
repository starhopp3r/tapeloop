// Opening a layout in a KLayout (or OpenROAD) window on the user's screen: tt_view's path, also
// /view-chip's alternative for terminals that cannot show images (ADR 0012).
//
// A local KLayout gets the PDK's layer properties file. Without one, on Linux with DISPLAY set,
// tt_tool.py --open-in-klayout / --open-in-openroad run LibreLane's container, which gets a display
// only there (librelane/container.py, gui_args). The window is started detached and outlives the
// call; its output goes to `log`.
import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { defaultRunner, type Runner } from "@tapeloop/shared";

export interface OpenWindowOptions {
  root: string;
  /** Absolute path of the layout. */
  gds: string;
  /** The PDK's KLayout layer properties file, when known. */
  lyp?: string | undefined;
  /** The tool environment (PATH, PDK_ROOT, PDK). */
  env: Record<string, string | undefined>;
  /** The managed environment's python, for tt_tool.py. */
  python: string;
  pdk: string;
  /** tt_tool.py's container path applies to the digital templates only. */
  digital: boolean;
  /** Absolute path of the log the window's output goes to. */
  log: string;
  viewer?: "klayout" | "openroad";
  run?: Runner;
  platform?: string;
  display?: string | undefined;
  launch?: (command: string, args: string[]) => void;
}

export type OpenWindowResult =
  | { opened: true; command: string; how: "local" | "container" }
  | { opened: false; why: string };

/** Starts the viewer; says how, or why it cannot. */
export async function openLayoutWindow(o: OpenWindowOptions): Promise<OpenWindowResult> {
  const viewer = o.viewer ?? "klayout";
  const run = o.run ?? defaultRunner;
  const launch =
    o.launch ??
    ((command: string, args: string[]) => {
      const fd = openSync(o.log, "a");
      try {
        const child = spawn(command, args, {
          cwd: o.root,
          env: o.env,
          detached: true,
          stdio: ["ignore", fd, fd],
        });
        child.on("error", () => undefined);
        child.unref();
      } finally {
        closeSync(fd);
      }
    });
  const show = (command: string, args: string[]) => [command, ...args].join(" ");
  if (viewer === "klayout") {
    const local = (await run("klayout", ["-v"], { cwd: o.root, timeoutMs: 10_000 })).code !== 127;
    if (local) {
      const args = [...(o.lyp ? ["-l", o.lyp] : []), o.gds];
      launch("klayout", args);
      return { opened: true, command: show("klayout", args), how: "local" };
    }
  }
  const platform = o.platform ?? process.platform;
  const display = "display" in o ? o.display : process.env.DISPLAY;
  if (o.digital && platform === "linux" && display) {
    const flag = viewer === "klayout" ? "--open-in-klayout" : "--open-in-openroad";
    const args = [join(o.root, "tt", "tt_tool.py"), "--pdk", o.pdk, flag];
    launch(o.python, args);
    return { opened: true, command: show(o.python, args), how: "container" };
  }
  return {
    opened: false,
    why:
      viewer === "klayout"
        ? `KLayout is not installed locally${o.digital ? ", and LibreLane's container gets a display only on Linux with DISPLAY set (librelane/container.py, gui_args)" : ""}.`
        : "The OpenROAD GUI runs in LibreLane's container, which gets a display only on Linux with DISPLAY set (librelane/container.py, gui_args).",
  };
}
