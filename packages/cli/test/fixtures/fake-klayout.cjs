// A stand-in for the managed environments' python, for /view-chip's and /chip-art's PTY tests:
// with KLayout's module it answers TapeLoop's version checks and speaks the render server's
// protocol (open, a blank tile, the art's overlay, render), writing a real PNG of the size asked
// for; as the picture reader it answers Pillow's version check and "decodes" any file into a
// 32 × 24 ring. Each request is logged to FAKE_KLAYOUT_LOG.
const { appendFileSync, writeFileSync, renameSync } = require("node:fs");
const { createInterface } = require("node:readline");
const zlib = require("node:zlib");

const log = (line) => {
  if (process.env.FAKE_KLAYOUT_LOG) appendFileSync(process.env.FAKE_KLAYOUT_LOG, `${line}\n`);
};
const args = process.argv.slice(2);
const code = args[args.indexOf("-c") + 1] ?? "";

function png(width, height, rgb) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

if (code.includes("for line in sys.stdin")) {
  const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  log(`start ${process.pid} ${process.cwd()}`);
  say({ id: 0, ok: true, klayout: "0.30.8" });
  const layers = [
    {
      index: 0,
      name: "met1.drawing - 68/20",
      source: "68/20@1",
      layer: 68,
      datatype: 20,
      fill: "#0000ff",
      frame: "#0000ff",
      dither: 5,
      visible: true,
      used: true,
    },
    {
      index: 1,
      name: "li1.drawing - 67/20",
      source: "67/20@1",
      layer: 67,
      datatype: 20,
      fill: "#ffe6bf",
      frame: "#ffe6bf",
      dither: 9,
      visible: true,
      used: true,
    },
  ];
  createInterface({ input: process.stdin })
    .on("line", (line) => {
      const r = JSON.parse(line);
      if (r.op === "overlay") {
        log(
          `overlay rects=${(r.rects || []).length} corridors=${(r.corridors || []).length} gds=${r.gds || ""}`,
        );
        say({ id: r.id, ok: true, shapes: (r.rects || []).length });
      } else if (r.op === "open") {
        log(
          `open ${r.gds} ${r.lyp}${r.blank ? ` blank=${r.blank.join(",")}` : ""}${r.editable ? " editable" : ""}`,
        );
        // The top cell is the layout file's own name, as a harden or an export names it.
        const top =
          String(r.gds || "")
            .split("/")
            .pop()
            .replace(/\.gds$/, "") || "tt_um_octocat_adder";
        say({
          id: r.id,
          ok: true,
          top,
          tops: [top],
          dbu: 0.001,
          bbox: r.blank || [0, 0, 161, 111.52],
          layers,
        });
      } else if (r.op === "render") {
        log(
          `render ${r.width}x${r.height} ${r.box.map((n) => n.toFixed(3)).join(",")} hidden=${r.hidden.join(",")}`,
        );
        const shade = Math.floor((r.box[0] * 7 + r.box[1] * 13) % 200) + 40;
        writeFileSync(`${r.out}.part`, png(r.width, r.height, [shade, 255 - shade, 128]));
        renameSync(`${r.out}.part`, r.out);
        say({ id: r.id, ok: true, ms: 3 });
      } else say({ id: r.id, ok: false, error: "unknown op" });
    })
    .on("close", () => {
      log("exit");
      process.exit(0);
    });
} else if (code.includes("from PIL import Image")) {
  // The picture reader: argv src, out, max side. A 32 × 24 ring, dark on light.
  const [src, out] = args.slice(args.indexOf("-c") + 2);
  log(`decode ${src}`);
  const w = 32;
  const h = 24;
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h / 2);
      const v = (d > h / 3 && d < h / 2.2) || d < 2 ? 0 : 255;
      rgba.set([v, v, v, 255], (y * w + x) * 4);
    }
  writeFileSync(`${out}.rgba`, rgba);
  writeFileSync(
    `${out}.json`,
    JSON.stringify({ width: w, height: h, format: "PNG", original: [w, h], reduced: 1 }),
  );
  process.stdout.write("ok\n");
} else if (code.includes("import sys, PIL")) {
  process.stdout.write("3.12\n13.0.0\n");
} else if (code.includes("klayout.db")) {
  process.stdout.write("0.30.8\n");
} else if (code.includes("version_info")) {
  process.stdout.write("3.12\n");
} else {
  process.stderr.write(`fake python: unexpected ${args.join(" ")}\n`);
  process.exit(1);
}
