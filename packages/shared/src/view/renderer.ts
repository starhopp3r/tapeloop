/**
 * The layout renderer behind /view-chip (ADR 0012): KLayout's own Python module, the same drawing
 * engine as the KLayout application, run as one process for as long as the panel is open.
 *
 * The process reads one JSON request per line on stdin and answers one JSON line on stdout. It ends
 * when its stdin closes, so it also ends when TapeLoop ends in any way, a crash or SIGKILL included:
 * the pipe closes with the parent. `stop()` closes it and sends SIGTERM as well.
 *
 * Every picture is KLayout's `save_image_with_options` of exactly the region asked for, at exactly
 * the pixel size asked for, with the PDK's layer properties file, one sample per pixel (no
 * oversampling) and no grid. The background is black.
 */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { homedir } from "node:os";
import { homeMounts } from "../eda/mounts.js";
import type { Box } from "./geometry.js";

/** The server, run as `python -I -c RENDER_SERVER`. */
export const RENDER_SERVER = String.raw`
import json, os, sys, time

def reply(o):
    sys.stdout.write(json.dumps(o) + "\n")
    sys.stdout.flush()

try:
    import klayout.db as db
    import klayout.lay as lay
except Exception as e:
    reply({"id": 0, "ok": False, "error": "cannot import KLayout's Python module: %s" % e})
    sys.exit(2)
reply({"id": 0, "ok": True, "klayout": db.__version__})

view = None
leaves = []
shown = []

def colour(c):
    return "#%06x" % (c & 0xFFFFFF)

def open_layout(req):
    global view, leaves, shown
    v = lay.LayoutView(bool(req.get("editable", False)))
    v.set_config("background-color", "#000000")
    v.set_config("grid-visible", "false")
    v.set_config("bitmap-oversampling", "1")
    if req.get("blank"):
        # No layout yet (/chip-art before a harden): an empty top cell of the tile's size.
        v.create_layout(True)
        bl = v.active_cellview().layout()
        bl.dbu = 0.001
        bt = bl.create_cell(req.get("top") or "tile")
        x0, y0, x1, y1 = req["blank"]
        bL, bD = req.get("blankLayer", [1001, 0])
        bt.shapes(bl.layer(bL, bD)).insert(db.DBox(x0, y0, x1, y1))
        v.active_cellview().cell = bt
    else:
        v.load_layout(req["gds"], True)
    v.load_layer_props(req["lyp"], -1, True)
    v.max_hier()
    cv = v.active_cellview()
    ly = cv.layout()
    tops = ly.top_cells()
    top = cv.cell
    bb = top.dbbox()
    view = v
    overlay["cell"] = None
    overlay["file"] = None
    overlay["marks"] = False
    leaves = []
    it = v.begin_layers()
    while not it.at_end():
        if not it.current().has_children():
            leaves.append(it.dup())
        it.next()
    shown = [n.current().visible for n in leaves]
    layers = []
    for i, n in enumerate(leaves):
        node = n.current()
        layers.append({
            "index": i,
            "name": node.name,
            "source": node.source,
            "layer": node.source_layer,
            "datatype": node.source_datatype,
            "fill": colour(node.fill_color),
            "frame": colour(node.frame_color),
            "dither": node.dither_pattern,
            "visible": node.visible,
            "used": not node.bbox().empty(),
        })
    return {
        "top": top.name,
        "tops": [c.name for c in tops],
        "dbu": ly.dbu,
        "bbox": [bb.left, bb.bottom, bb.right, bb.top],
        "layers": layers,
    }

overlay = {"cell": None, "file": None, "marks": False}

def mark_layer(v, layer, name, color, dither):
    lp = lay.LayerPropertiesNode()
    lp.source = "%d/0@1" % layer
    lp.name = name
    lp.fill_color = color
    lp.frame_color = color
    lp.dither_pattern = dither
    lp.width = 1
    v.insert_layer(v.end_layers(), lp)

def set_overlay(req):
    # /chip-art (ADR 0013): the art's squares on the art layer, in a cell placed in the top cell,
    # drawn with the PDK's own colours; the stripes' corridors and the tile's outline on markers.
    cv = view.active_cellview()
    ly = cv.layout()
    top = cv.cell
    if overlay["cell"] is None:
        c = ly.create_cell("tapeloop_art_overlay")
        top.insert(db.CellInstArray(c.cell_index(), db.Trans()))
        overlay["cell"] = c
    c = overlay["cell"]
    c.clear()
    if overlay["file"] is not None:
        ly.delete_cell(overlay["file"])
        overlay["file"] = None
    L, D = req.get("layer", [0, 0])
    li = ly.layer(L, D)
    for x0, y0, x1, y1 in req.get("rects", []):
        c.shapes(li).insert(db.DBox(x0, y0, x1, y1))
    if req.get("gds"):
        other = db.Layout()
        other.read(req["gds"])
        src = other.cell(req["cell"])
        f = ly.create_cell("tapeloop_art_file")
        f.copy_tree(src)
        x, y = req.get("at", [0, 0])
        c.insert(db.DCellInstArray(f.cell_index(), db.DTrans(db.DVector(x, y))))
        overlay["file"] = f.cell_index()
    if not overlay["marks"]:
        mark_layer(view, 1000, "TapeLoop: power stripes' corridors", 0xffd34d, 2)
        mark_layer(view, 1001, "TapeLoop: the tile", 0x9aa0a6, 1)
        mark_layer(view, 1002, "TapeLoop: free space", 0x4dd0e1, 1)
        overlay["marks"] = True
    for layer, key in ((1000, "corridors"), (1001, "outline"), (1002, "room")):
        mi = ly.layer(layer, 0)
        for x0, y0, x1, y1 in req.get(key, []):
            c.shapes(mi).insert(db.DBox(x0, y0, x1, y1))
    view.max_hier()
    return {"shapes": c.shapes(li).size()}

def render(req):
    hidden = set(req.get("hidden", []))
    for i, n in enumerate(leaves):
        want = shown[i] and i not in hidden
        if n.current().visible != want:
            n.current().visible = want
    l, b, r, t = req["box"]
    out = req["out"]
    tmp = "%s.%d.part" % (out, os.getpid())
    t0 = time.time()
    view.save_image_with_options(tmp, int(req["width"]), int(req["height"]), 0, 1, 0, db.DBox(l, b, r, t), False)
    os.replace(tmp, out)
    return {"ms": round((time.time() - t0) * 1000)}

for line in sys.stdin:
    try:
        req = json.loads(line)
    except Exception as e:
        reply({"id": -1, "ok": False, "error": "bad request: %s" % e})
        continue
    rid = req.get("id", -1)
    try:
        if req.get("op") == "open":
            reply(dict(id=rid, ok=True, **open_layout(req)))
        elif req.get("op") == "overlay":
            if view is None:
                raise RuntimeError("no layout is open")
            reply(dict(id=rid, ok=True, **set_overlay(req)))
        elif req.get("op") == "render":
            if view is None:
                raise RuntimeError("no layout is open")
            reply(dict(id=rid, ok=True, **render(req)))
        else:
            raise RuntimeError("unknown op %r" % req.get("op"))
    except Exception as e:
        reply({"id": rid, "ok": False, "error": str(e)})
`;

/** One layer of the PDK's layer properties, as KLayout draws it. */
export interface LayerInfo {
  index: number;
  name: string;
  /** KLayout's source: "met1.drawing 68/20@1". */
  source: string;
  layer: number;
  datatype: number;
  /** Fill and frame colours, "#rrggbb". */
  fill: string;
  frame: string;
  /** KLayout's stipple pattern index. */
  dither: number;
  /** Shown by default (the layer properties file's own setting). */
  visible: boolean;
  /** The layout has shapes on it. */
  used: boolean;
}

export interface OpenedLayout {
  top: string;
  tops: string[];
  dbu: number;
  /** The top cell's bounding box in micrometres. */
  die: Box;
  layers: LayerInfo[];
}

export interface RenderRequest {
  box: Box;
  width: number;
  height: number;
  /** Indices of LayerInfo to hide. */
  hidden: readonly number[];
  /** Absolute path of the PNG to write. */
  out: string;
}

/** What /chip-art draws over the layout; boxes are [left, bottom, right, top] in µm. */
export interface ArtOverlay {
  layer: [number, number];
  rects?: [number, number, number, number][];
  /** A written art GDS and its cell, placed with its lower-left corner at `at`. */
  gds?: string;
  cell?: string;
  at?: [number, number];
  corridors?: [number, number, number, number][];
  outline?: [number, number, number, number][];
  room?: [number, number, number, number][];
}

/** How the server is started: a program and its arguments. */
export interface RenderLaunch {
  command: string;
  args: string[];
  /** Where it runs, for the panel: "local" (the managed environment) or the image. */
  where: "local" | { image: string };
}

/** The server in TapeLoop's managed environment (ADR 0012). */
export function localLaunch(python: string): RenderLaunch {
  return { command: python, args: ["-I", "-c", RENDER_SERVER], where: "local" };
}

/**
 * The server in a container image that has KLayout's Python module (the LibreLane image), as the
 * user, with the home directory mounted at the same path (projects, the PDK roots and the cache keep
 * their paths) and the project too when it is outside home. `-i` keeps stdin open: the server, and
 * with it the container (`--rm`), ends when TapeLoop closes it or exits.
 */
export function containerLaunch(
  image: string,
  root: string,
  home: string = homedir(),
): RenderLaunch {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  const mounts = homeMounts(home, [root]);
  return {
    command: "docker",
    args: [
      "run",
      "--rm",
      "-i",
      ...(uid === undefined || gid === undefined ? [] : ["--user", `${uid}:${gid}`]),
      ...mounts,
      "-w",
      root,
      "-e",
      "HOME=/tmp",
      image,
      "python3",
      "-I",
      "-c",
      RENDER_SERVER,
    ],
    where: { image },
  };
}

export interface RenderServerOptions {
  launch: RenderLaunch;
  /** Required: the project's directory (TapeLoop never uses the process's working directory). */
  cwd: string;
  env: Record<string, string | undefined>;
  /** Milliseconds a request may take. */
  timeoutMs?: number;
  /** Replaces spawn, for tests. */
  spawn?: typeof spawn;
}

type Pending = {
  resolve: (v: Record<string, unknown>) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
};

/** Every server a process started, so the last one is stopped even when a panel never closes. */
const live = new Set<RenderServer>();
let exitHooked = false;
function hookExit(): void {
  if (exitHooked) return;
  exitHooked = true;
  process.on("exit", () => {
    for (const s of live) s.stop();
  });
}

export class RenderServer {
  private child: ChildProcessWithoutNullStreams | undefined;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private buffer = "";
  private stderr = "";
  private ready: Promise<string>;
  private stopped = false;
  /** KLayout's version, once the server has started. */
  klayout: string | undefined;

  private readonly options: RenderServerOptions;

  constructor(options: RenderServerOptions) {
    this.options = options;
    hookExit();
    const run = options.spawn ?? spawn;
    this.ready = new Promise((resolve, reject) => {
      const child = run(options.launch.command, options.launch.args, {
        cwd: options.cwd,
        env: options.env,
        stdio: ["pipe", "pipe", "pipe"],
      }) as ChildProcessWithoutNullStreams;
      this.child = child;
      live.add(this);
      const hello = { resolve, reject };
      this.pending.set(0, {
        resolve: (v) => {
          this.klayout = String(v.klayout ?? "");
          hello.resolve(this.klayout);
        },
        reject: hello.reject,
        timer: setTimeout(() => this.fail(new Error("KLayout did not start in time")), 60_000),
      });
      child.stdin.on("error", (e) => {
        if (!this.stopped) this.fail(e);
      });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (d: string) => this.onData(d));
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d: string) => {
        this.stderr = (this.stderr + d).slice(-4000);
      });
      child.on("error", (e) => this.fail(e));
      child.on("close", (code) => {
        live.delete(this);
        this.child = undefined;
        if (!this.stopped)
          this.fail(
            new Error(
              `the renderer stopped (exit ${code ?? "?"})${this.stderr ? `: ${this.stderr.trim().split("\n").at(-1)}` : ""}`,
            ),
          );
      });
    });
    // A failed start is reported by the first request.
    this.ready.catch(() => {});
  }

  /** Resolves with KLayout's version once the module has loaded. */
  started(): Promise<string> {
    return this.ready;
  }

  get running(): boolean {
    return this.child !== undefined && !this.stopped;
  }

  /** The process id, for tests. */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  /**
   * Opens a layout. `editable` lets /chip-art draw its overlay into it; `blank` opens an empty top
   * cell of that box instead of a file (the tile before a harden).
   */
  async open(
    gds: string,
    lyp: string,
    options: { editable?: boolean; blank?: Box; blankLayer?: [number, number]; top?: string } = {},
  ): Promise<OpenedLayout> {
    const r = await this.request({
      op: "open",
      gds,
      lyp,
      ...(options.editable ? { editable: true } : {}),
      ...(options.blank
        ? {
            blank: [
              options.blank.left,
              options.blank.bottom,
              options.blank.right,
              options.blank.top,
            ],
          }
        : {}),
      ...(options.blankLayer ? { blankLayer: options.blankLayer } : {}),
      ...(options.top ? { top: options.top } : {}),
    });
    const [left, bottom, right, top] = r.bbox as number[];
    return {
      top: String(r.top),
      tops: (r.tops as string[]) ?? [],
      dbu: Number(r.dbu),
      die: { left: left ?? 0, bottom: bottom ?? 0, right: right ?? 0, top: top ?? 0 },
      layers: r.layers as LayerInfo[],
    };
  }

  /**
   * /chip-art's overlay (ADR 0013): the art's rectangles (µm) on the art layer, or a written GDS
   * placed at a point, plus marker boxes for the stripes' corridors, the tile and the free space.
   * Each call replaces the last.
   */
  async overlay(req: ArtOverlay): Promise<{ shapes: number }> {
    const r = await this.request({ op: "overlay", ...req });
    return { shapes: Number(r.shapes ?? 0) };
  }

  async render(req: RenderRequest): Promise<{ ms: number }> {
    const { box } = req;
    const r = await this.request({
      op: "render",
      box: [box.left, box.bottom, box.right, box.top],
      width: req.width,
      height: req.height,
      hidden: req.hidden,
      out: req.out,
    });
    return { ms: Number(r.ms) };
  }

  /** Ends the process: closes its input (it exits on end of input) and sends SIGTERM. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    live.delete(this);
    const child = this.child;
    this.child = undefined;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("the renderer was stopped"));
    }
    this.pending.clear();
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      // Already closed.
    }
    try {
      child.kill("SIGTERM");
    } catch {
      // Already gone.
    }
  }

  private async request(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.ready;
    const child = this.child;
    if (!child || this.stopped) throw new Error("the renderer is not running");
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("the renderer did not answer in time"));
      }, this.options.timeoutMs ?? 120_000);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, ...body })}\n`);
    });
  }

  private onData(d: string): void {
    this.buffer += d;
    let nl = this.buffer.indexOf("\n");
    while (nl !== -1) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      nl = this.buffer.indexOf("\n");
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const id = Number(msg.id);
      const p = this.pending.get(id);
      if (!p) continue;
      this.pending.delete(id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg);
      else p.reject(new Error(String(msg.error ?? "the renderer failed")));
    }
  }

  private fail(e: Error): void {
    live.delete(this);
    const child = this.child;
    this.child = undefined;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
    if (child) {
      try {
        child.stdin?.end();
      } catch {
        // Already closed.
      }
      try {
        child.kill("SIGTERM");
      } catch {
        // Already gone.
      }
    }
  }
}
