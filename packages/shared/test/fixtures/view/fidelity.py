"""Checks for /view-chip's fidelity integration test (ADR 0012), run with the renderer's own
environment: `python -I fidelity.py <command> ...`. Each command prints one JSON object.

- colours <lyp> <workdir>: a made-up layout with one 10 µm square per layer of the PDK's layer
  properties file; each square rendered on its own and its pixels compared with the file, read here
  independently of KLayout (XML): every pixel inside a square is the file's fill colour where the
  file's stipple pattern is set and the background where it is not, at one alignment of the
  pattern. Built-in patterns (I<n>) are KLayout's own table, the only definition they have; custom
  ones (C<n>, the n-th custom pattern by <order>) are read from the file.
- render <gds> <lyp> <l,b,r,t> <w> <h> <out> [<hidden sources, comma-separated>]: the region
  rendered by a plain KLayout view with the settings the server uses, written by this script, not
  by the server, for comparison.
- same <a.png> <b.png>: whether two pictures are pixel-identical.
- extent <png>: the bounding box of the pixels that are not background.
- size <png>: a PNG's size from its header.
- nmi <klayout.png> <ci.png> <"dx,dy;dx,dy;...">: CI's gds_render.png (a palette PNG) against
  KLayout's render of the same region at the same size: normalised mutual information, which
  ignores what colour each layer is, at each offset in pixels.
"""

import json
import math
import struct
import sys
import xml.etree.ElementTree as ET
import zlib

import klayout.db as db
import klayout.lay as lay

BACKGROUND = 0x000000


def view_for(gds, lyp):
    v = lay.LayoutView()
    v.set_config("background-color", "#000000")
    v.set_config("grid-visible", "false")
    v.set_config("bitmap-oversampling", "1")
    v.load_layout(gds, True)
    v.load_layer_props(lyp, -1, True)
    v.max_hier()
    return v


def lyp_entries(lyp):
    root = ET.parse(lyp).getroot()
    # A layer's C<n> is the n-th custom pattern by <order> (sky130A counts orders from 1, IHP
    # from 0; the n-th in order is the same pattern in both).
    found = []
    for c in root.iter("custom-dither-pattern"):
        lines = [(ln.text or "").strip() for ln in c.find("pattern").iter("line")]
        found.append((int(c.findtext("order")), lines))
    custom = {i: lines for i, (_, lines) in enumerate(sorted(found, key=lambda o: o[0]))}
    out = []
    for p in root.iter("properties"):
        source = (p.findtext("source") or "").strip()
        # "68/20@1", "1/0", or a name first: "pass_mk 2/222@1".
        head = source.split("@")[0].split()[-1] if source else ""
        parts = head.split("/")
        if len(parts) != 2 or not all(x.isdigit() for x in parts):
            continue
        out.append(
            {
                "name": p.findtext("name") or "",
                "source": source,
                "layer": int(parts[0]),
                "datatype": int(parts[1]),
                "fill": int((p.findtext("fill-color") or "#000000").lstrip("#"), 16),
                "frame": int((p.findtext("frame-color") or "#000000").lstrip("#"), 16),
                "dither": (p.findtext("dither-pattern") or "").strip(),
                "visible": (p.findtext("visible") or "true").strip() == "true",
                "width": int((p.findtext("width") or "1").strip() or "1"),
                "valid": (p.findtext("valid") or "true").strip() == "true",
            }
        )
    return out, custom


def pixels(path):
    b = lay.PixelBuffer.read_png(path)
    return b.width(), b.height(), [[b.pixel(x, y) & 0xFFFFFF for x in range(b.width())] for y in range(b.height())]


def colours(lyp, workdir):
    entries, custom = lyp_entries(lyp)
    seen = set()
    # A file may list one layer twice (gf180mcu: IND_MK 151/5); KLayout draws every entry.
    fills = {}
    for e in entries:
        if e["visible"] and e["valid"]:
            fills.setdefault((e["layer"], e["datatype"]), set()).add(e["fill"])
    ly = db.Layout()
    ly.dbu = 0.001
    top = ly.create_cell("COLOURS")
    squares = []
    for e in entries:
        key = (e["layer"], e["datatype"])
        if key in seen or not e["visible"] or not e["valid"]:
            continue
        seen.add(key)
        i = len(squares)
        x0, y0 = (i % 25) * 20.0, (i // 25) * 20.0
        li = ly.layer(e["layer"], e["datatype"])
        top.shapes(li).insert(db.DBox(x0, y0, x0 + 10, y0 + 10))
        squares.append((e, x0, y0))
    gds = workdir + "/colours.gds"
    ly.write(gds)
    v = view_for(gds, lyp)
    results = []
    size = 120
    for idx, (e, x0, y0) in enumerate(squares):
        out = "%s/sq-%d.png" % (workdir, idx)
        # 12 µm across 120 px: 10 px a micrometre, the square from pixel 10 to 110.
        v.save_image_with_options(out, size, size, 0, 1, 0, db.DBox(x0 - 1, y0 - 1, x0 + 11, y0 + 11), False)
        w, h, px = pixels(out)
        inner = [row[14:106] for row in px[14:106]]
        colours_seen = set(c for row in inner for c in row)
        problem = None
        listed = fills[(e["layer"], e["datatype"])]
        allowed = listed | {BACKGROUND}
        if not colours_seen <= allowed:
            extra = sorted(colours_seen - allowed)[:4]
            problem = "colours %s are not the file's fill %06x or the background" % (
                ",".join("%06x" % c for c in extra),
                e["fill"],
            )
        elif len(listed) > 1 or e["fill"] == BACKGROUND:
            # Several entries draw over each other, or the fill is the background's colour: the
            # colours are checked, a single pattern cannot be.
            pass
        else:
            d = e["dither"]
            if d.startswith("C"):
                pat = custom.get(int(d[1:]))
            elif d.startswith("I"):
                pat = [ln for ln in v.get_stipple(int(d[1:])).split("\n") if ln]
            else:
                pat = None
            if pat is None:
                problem = "unknown pattern %r" % d
            else:
                ph, pw = len(pat), len(pat[0])
                want = [[pat[y][x] == "*" for x in range(pw)] for y in range(ph)]
                got = [[c == e["fill"] for c in row] for row in inner]
                found = False
                for oy in range(ph):
                    for ox in range(pw):
                        if all(
                            got[y][x] == want[(y + oy) % ph][(x + ox) % pw]
                            for y in range(len(got))
                            for x in range(len(got[0]))
                        ):
                            found = True
                            break
                    if found:
                        break
                if not found:
                    problem = "the pixels do not follow the file's pattern %s at any alignment" % d
        # The frame: the square's left edge holds only the frame colour, the fill and the background,
        # and some frame colour unless the file gives the frame no width (a line style can dash it).
        edge = [px[y][10] for y in range(12, 108)]
        others = set(edge) - {e["frame"], BACKGROUND} - listed
        if problem is None and others:
            problem = "the edge has %s, not the file's frame colour %06x" % (
                ",".join("%06x" % c for c in sorted(others)[:3]),
                e["frame"],
            )
        if problem is None and e["width"] > 0 and e["frame"] not in edge and e["frame"] != e["fill"]:
            problem = "the edge has none of the file's frame colour %06x" % e["frame"]
        results.append(
            {
                "name": e["name"],
                "source": e["source"],
                "fill": "#%06x" % e["fill"],
                "dither": e["dither"],
                "entries": len(listed),
                "ok": problem is None,
                "problem": problem,
            }
        )
    return {"gds": gds, "layers": results}


def render(gds, lyp, box, w, h, out, hidden=""):
    v = view_for(gds, lyp)
    hide = set(s for s in hidden.split(",") if s)
    it = v.begin_layers()
    while not it.at_end():
        n = it.current()
        if not n.has_children() and "%d/%d" % (n.source_layer, n.source_datatype) in hide:
            n.visible = False
        it.next()
    l, b, r, t = [float(x) for x in box.split(",")]
    v.save_image_with_options(out, int(w), int(h), 0, 1, 0, db.DBox(l, b, r, t), False)
    return {"out": out}


def same(a, b):
    wa, ha, pa = pixels(a)
    wb, hb, pb = pixels(b)
    if (wa, ha) != (wb, hb):
        return {"same": False, "why": "sizes %dx%d and %dx%d" % (wa, ha, wb, hb)}
    diff = sum(1 for y in range(ha) for x in range(wa) if pa[y][x] != pb[y][x])
    return {"same": diff == 0, "differing": diff, "pixels": wa * ha}


def extent(path):
    w, h, px = pixels(path)
    xs = [x for y in range(h) for x in range(w) if px[y][x] != BACKGROUND]
    ys = [y for y in range(h) for x in range(w) if px[y][x] != BACKGROUND]
    return {"left": min(xs), "right": max(xs), "top": min(ys), "bottom": max(ys), "width": w, "height": h}


def size(path):
    """A PNG's size from its header (any colour type)."""
    w, h = struct.unpack(">II", open(path, "rb").read()[16:24])
    return {"width": w, "height": h}


def read_png_any(path):
    """A PNG of 8-bit greyscale, RGB, palette or RGBA, as rows of 0xRRGGBB (stdlib only)."""
    data = open(path, "rb").read()
    pos = 8
    idat = b""
    palette = None
    while pos < len(data):
        n, kind = struct.unpack(">I4s", data[pos : pos + 8])
        body = data[pos + 8 : pos + 8 + n]
        if kind == b"IHDR":
            w, h, depth, ctype = struct.unpack(">IIBB", body[:10])
        elif kind == b"PLTE":
            palette = [body[i : i + 3] for i in range(0, len(body), 3)]
        elif kind == b"IDAT":
            idat += body
        pos += 12 + n
    if depth != 8:
        raise ValueError("bit depth %d" % depth)
    bpp = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ctype]
    raw = zlib.decompress(idat)
    stride = w * bpp
    rows = []
    prev = bytearray(stride)
    i = 0
    for _ in range(h):
        f = raw[i]
        line = bytearray(raw[i + 1 : i + 1 + stride])
        i += 1 + stride
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0
            b = prev[x]
            c = prev[x - bpp] if x >= bpp else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        prev = line
        if ctype == 3:
            rows.append([int.from_bytes(palette[line[x]], "big") for x in range(w)])
        elif ctype == 0:
            rows.append([line[x] * 0x010101 for x in range(w)])
        elif ctype == 4:
            rows.append([line[2 * x] * 0x010101 for x in range(w)])
        else:
            rows.append([int.from_bytes(line[x * bpp : x * bpp + 3], "big") for x in range(w)])
    return w, h, rows


def nmi(kl_path, ci_path, offsets):
    """Scores at each "dx,dy" of `offsets` (semicolon-separated)."""
    pairs = [tuple(int(v) for v in o.split(",")) for o in offsets.split(";")]
    shift = max(max(abs(dx), abs(dy)) for dx, dy in pairs)
    wk, hk, a = read_png_any(kl_path)
    wc, hc, c = read_png_any(ci_path)
    w, h = min(wk, wc), min(hk, hc)

    def codes(rows):
        table = {}
        return [[table.setdefault(v, len(table)) for v in row[:w]] for row in rows[:h]], len(table)

    A, _ = codes(a)
    C, _ = codes(c)
    m = shift + 2

    def score(dx, dy):
        joint = {}
        ca = {}
        cc = {}
        n = 0
        for y in range(m, h - m):
            ra = A[y + dy]
            rc = C[y]
            for x in range(m, w - m):
                p = (ra[x + dx], rc[x])
                joint[p] = joint.get(p, 0) + 1
                ca[p[0]] = ca.get(p[0], 0) + 1
                cc[p[1]] = cc.get(p[1], 0) + 1
                n += 1
        mi = sum(v / n * math.log((v / n) / ((ca[k[0]] / n) * (cc[k[1]] / n))) for k, v in joint.items())
        ha = -sum(v / n * math.log(v / n) for v in ca.values())
        hc_ = -sum(v / n * math.log(v / n) for v in cc.values())
        return mi / min(ha, hc_) if min(ha, hc_) > 0 else 0.0

    grid = {"%d,%d" % (dx, dy): round(score(dx, dy), 4) for dx, dy in pairs}
    return {"klayout": [wk, hk], "ci": [wc, hc], "scores": grid}


def main():
    cmd, args = sys.argv[1], sys.argv[2:]
    fn = {"colours": colours, "render": render, "same": same, "extent": extent, "size": size, "nmi": nmi}[cmd]
    print(json.dumps(fn(*args)))


main()
