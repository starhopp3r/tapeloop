# 0012. Show the layout in the terminal as KLayout draws it, with the PDK's colours

- Status: Accepted (2026-11-27; the owner's decisions below; the prototype checked by the owner in Ghostty)
- Date: 2026-11-27

## Context

The owner asked for `/view-chip`: a panel that shows the project's GDS as a picture inside the terminal, faithful to the file. Faithful was defined as:

- every pixel comes from rendering the GDS with the PDK's own layer colours and patterns, on all four templates;
- the same micrometres per pixel across and down;
- zooming re-renders the region from the geometry and never enlarges a picture;
- a test proves it, including against the layout render CI publishes for the same commit.

Facts this rests on, read on 2026-11-27.

### Pi's TUI and images (Pi 1.6.1, `node_modules/@earendil-works/pi-tui`)

1. **Protocols.** pi-tui's `Image` component and `renderImage` speak Kitty's graphics protocol and iTerm2's inline images (`dist/terminal-image.js`).
2. **Detection is by name.** `detectCapabilitiesFromEnvironment` looks at environment variables only (`TERM_PROGRAM`, `KITTY_WINDOW_ID`, `GHOSTTY_RESOURCES_DIR`, `WEZTERM_PANE`, `ITERM_SESSION_ID` and others). It never shows images under tmux or screen. `PI_IMAGE_PROTOCOL` overrides it.
3. **Cell size.** pi-tui asks for the cell size (`CSI 16 t`, `dist/tui.js`, `queryCellSize`) only when it has already decided that images work. Without an answer it keeps a 9×18 default, which callers cannot tell apart from a real answer (`getCellDimensions`).
4. **Sizing.** With Kitty's protocol an image is placed on `c` columns by `r` rows and scaled to them. It is shown at its own resolution only when it is exactly `c × cell width` by `r × cell height` pixels.
5. **Fullscreen and iTerm2.** In fullscreen mode, Pi's default, the alternate-screen renderer turns iTerm2 images into text placeholders, because that protocol cannot delete or crop a placement (`dist/tui-alt-screen.js`, README "Alternate-screen image compatibility").
6. **Overlays.** Pi draws images only in the conversation, never in an overlay. Overlay compositing passes image lines through paths nothing exercises (`compositeTuiLine`, `hideImagesUnderOverlay`).

### Kitty's protocol

Read at kitty `a82dac6a`, `docs/graphics-protocol.rst`:

7. **Detection.** A terminal supports the protocol if it answers the query action (`a=q`, a 1×1 test image) before it answers a device-attributes request (`CSI c`). A feature query (`e=T,U=1`) asks about Unicode placeholders.
8. **Unicode placeholders.** An image transmitted once with a virtual placement is drawn by ordinary text:
   - one U+10EEEE per cell;
   - the image id in the foreground colour;
   - the row and column as combining diacritics, from a list derived from UnicodeData.txt 6.0.0.
   A cell may leave its diacritics out and continue the run to its left. Ghostty implements that continuation (`src/terminal/kitty/graphics_unicode.zig` at `19da8d4c`).
   The diacritic list in `packages/shared/src/view/kitty.ts` was derived here from Unicode's own file with the protocol's command, and is identical to kitty's `gen/rowcolumn-diacritics.txt`. No kitty file (GPL-3.0) was copied.

### The renderers

9. **`tt_render`** is tt-support-tools' `--create-png` (`render_utils.py` at `7d2d2ef`). It is not faithful in any of the senses above:
   - gdstk's `write_svg` with no `shape_style`, so gdstk's own colours, not the PDK's;
   - text removed;
   - on IHP and GF, the standard cells' polygons shuffled by layer (`scramble_cells`);
   - the lowest ("buried") layers dropped when rsvg-convert finds the SVG too complex;
   - colours reduced by pngquant to a palette;
   - always the whole chip, at 10 px/µm.
   CI publishes this picture as the `gds_render` artifact.
10. **KLayout's Python module** (`klayout` on PyPI) has KLayout's own drawing engine (`klayout.lay.LayoutView`) and needs no display:
    - `save_image_with_options` draws a given region at a given pixel size.
    - Every template's PDK ships a KLayout layer properties file in TapeLoop's managed PDK roots: sky130A (both roots), gf180mcuD and ihp-sg13cmos5l.
    - 0.30.8 is the KLayout CI's precheck runs (ADR 0004, fact 10) and has wheels for macOS and Linux on arm64 and x86_64; 0.29.12, tt-support-tools' pin, has no Linux arm64 wheel.
    - 0.29.12 and 0.30.8 drew the same picture pixel for pixel.
11. **The LibreLane images** carry KLayout and its Python module: 0.30.7 in `3.0.14`, 0.30.12 in `3.1.0.dev4`. Starting a container adds 0.35 to 0.86 s.
12. **KLayout's pixel conventions,** measured:
    - It snaps a region to whole pixels: a region moved by half a pixel draws the same picture.
    - It draws a shape's outline on the pixels at both edges, so a 10 µm square at 10 px/µm spans 101 pixels.
    - Vertically it is one pixel off the exact arithmetic.
    - It fits a region whose shape differs from the picture's inside it, keeping its proportions.
13. **Times on the development machine** (macOS, arm64) are in the table below.

| | KLayout module | `tt_render` |
|---|---|---|
| 1-tile sky, whole chip, 1200×800 | 0.17 s per process, 0.06 s drawing | 0.9 s |
| 8×2 proxy (real tiles arrayed), 1200×800 | 0.13 s | 10.1 s (12880×2231 px) |
| Dense 8×4 proxy, 2400×1600 | 0.28 s | — |
| The same, flattened to 409 MB | 1.3 s | — |
| A zoomed region | 0.03–0.07 s drawing | not possible |
| First run after installing the module | 8.6 s, once | — |

- **Through the panel's renderer** (one process kept running, 1080×560 px, a 10×20 cell grid of 108×28):

  | | First view (start, open, draw) | Each zoom step |
  |---|---|---|
  | 1-tile sky (the CI fixture) | 0.17 s | 0.03–0.06 s |
  | 8×2 proxy | 0.23 s | 0.06–0.21 s |
  | Dense 8×4 proxy | 0.28 s | 0.08–0.30 s |

  In the LibreLane image, starting adds 0.35 s; a render takes the same time.
- A cached view is read back without drawing.
- A picture is 50 to 380 KB.
- No 8-tile harden existed to measure; the proxies are real hardened tiles copied into a grid, keeping a harden's hierarchy.

14. **A broken environment.** `python3.12 -m venv` run through uv's link in `~/.local/bin` makes an environment whose `home` is the link's directory. Its Python cannot find its standard library ("No module named 'encodings'"). The owner hit this on the prototype's first run.

## Options

- **Renderer:** tt-support-tools' `--create-png`; a local KLayout application (its version varies); KLayout's Python module in a managed environment; KLayout in a container.
- **Picture transport:** pi-tui's `Image` component in an overlay (untested there, fact 6); Kitty Unicode placeholders, written by TapeLoop; iTerm2's protocol (not in fullscreen, fact 5).
- **Detection:** Pi's name-based detection (fact 2); asking the terminal (fact 7).

## Decision

The owner's decisions of 2026-11-27, after the investigation above:

1. **The renderer is KLayout's Python module, pinned** (`viewer.klayout` = 0.30.8 in `data/versions.json`).
   - It lives in a TapeLoop-managed environment, `~/.tapeloop/toolchain/venvs/klayout-<version>`, made with uv when uv is installed (as doctor makes TapeLoop's other environments), otherwise with a local Python 3.11 or 3.12 named by its real path. This is the arrangement already accepted for tt-support-tools' requirements (ADR 0004), not an exception to it.
   - The commands are shown in a dialog before they run.
   - An environment whose Python cannot start (fact 14) is removed and made again, with the `rm -rf` in the same dialog.
   - **Fallback.** When the environment cannot be made (the install failed, the machine is offline, or print and JSON modes cannot ask), the renderer runs in a pinned LibreLane image, but only one Docker already has, checked to hold the module. TapeLoop never pulls one to draw a picture.
   - When neither is available, it says what is missing and the commands that would fix it.
2. **One renderer process while the panel is open.**
   - It starts in the project's directory and reads one JSON request per line on stdin (`packages/shared/src/view/renderer.ts`).
   - It ends when its stdin closes, so it ends with TapeLoop however TapeLoop ends, a crash or SIGKILL included. Closing the panel also sends SIGTERM.
   - In the image it runs as `docker run --rm -i`, so the container goes with it.
3. **Every picture is KLayout's drawing of exactly the region asked for, at exactly the drawing area's pixel size.**
   - The PDK's layer file, one sample per pixel, no grid, a black background.
   - The region's edges lie on whole pixels from the die's corner (fact 12).
   - Zoom steps are √2; a pan is a quarter of the picture in whole pixels; the view keeps its centre on a resize.
4. **Kitty protocol only, found by asking, drawn as Unicode placeholders.**
   - On opening, the panel sends the query, the feature query, `CSI 16 t`, `CSI 14 t` and `CSI c`.
   - A terminal that answers the query with OK, and does not refuse placeholders, gets the picture. Any other terminal gets a message saying why and naming the terminals seen working, plus two alternatives:
     - save the whole chip as a PNG and open it in the system's image viewer;
     - open the layout in KLayout through `tt_view`'s path (`extensions/eda/klayout-window.ts`).
   - Terminal names are never consulted.
   - The picture is text, so it composites, clips and disappears like text. Only the first cell of each row carries diacritics. Closing deletes every image the panel sent.
5. **The panel** uses the shared frame (`panel()`, `card()`):
   - **Spacing.** One blank row above and below the drawing area (`PANEL_PAD_Y`), and two columns between it and each border (`PANEL_PAD_X`), in the panel's own background.
   - **Size.** Fixed while it is open; a resize makes it again. Below 32×16 it says what size it needs.
   - **Text under the picture:**
     - a scale bar in eighths of a cell, so a round length is drawn to within a sixteenth of a cell;
     - micrometres per pixel, the centre and the die size;
     - the file and the harden or export it came from;
     - whether the layout is current or stale;
     - the keys, and the mouse where it reaches the panel.
   - **Estimated cell size.** When the terminal did not report it, a row of its own says so (the owner's decision 6).
   - **Layer list** (`l`): each used layer's colour and name; hiding one renders again without it.
   - **Information view** (`i`, F1): says what the picture is, and why CI's picture looks different (the owner's decision 2).
   - **Save** (`s`): copies the view on screen to `.tapeloop/views/saved/`.
6. **Which layout.**
   - **Digital:** `runs/wokwi/final/gds/<top>.gds`, attributed to the latest local harden when the file was written during that run, and stale when the project model says that result is stale (ADR 0003).
   - **Analog:** `gds/<top>.gds`, stale when a Magic file changed after the export.
   - Without a layout it says how to get one and opens nothing. It never needs the project to be ready.
7. **Other modes.** Print, JSON and RPC render the whole chip, 2048 pixels on its long side, to `.tapeloop/views/<top>.png` and give the path.
8. **Cache and records.**
   - Pictures are cached in `.tapeloop/views/cache/` (git-ignored), named by a hash of everything that decides their pixels: the layout's content, the layer file's content, the renderer's version, the region, the size and the hidden layers.
   - The cache holds at most 200 MB; the pictures used longest ago go first.
   - Nothing records stage evidence or changes a project file.
9. **`tt_render` stays as it is,** because it makes CI's picture. Its description now says it is CI's picture in gdstk's colours, not a faithful view. `/view-chip`'s saved images use KLayout.

## What faithful means here, and what it cannot cover

- **Colour against CI.** CI's picture cannot be matched for colour (fact 9). The CI comparison proves size and geometry. Colour is proven separately against each PDK's layer file.
- **Edges.** Edges agree with CI's picture to within one pixel, not exactly. KLayout draws an outline on both edge pixels; rsvg fills up to an edge without it; and CI's image height rounds 1115.2 pixels up to 1116 (fact 12). The comparison's best alignment lies within one pixel of zero and is 1.4 times better than any unrelated offset.
- **Shapes smaller than a pixel** are drawn as KLayout draws them. The scale line says what a pixel covers; zooming in renders them from the geometry.
- **Estimated cell size.** When the terminal does not report its cell size, the picture is rendered for an estimate and the terminal fits it to the drawing area. It is never stretched (the protocol keeps proportions), but a rendered pixel may not be one screen pixel. The panel says so.
- **Unchecked terminals.** Whether a terminal reports its cell size in device pixels on a high-density display has not been checked outside Ghostty. If one reported logical pixels, it would enlarge the picture.

## Consequences

- **Tests:**
  - **Unit tests:** the geometry and scale bars, the probe and its replies, the placeholder text, the cache, the environment and its repair, provenance, the renderer process, and the panel's rows at many sizes. These include the drawing area being exactly one row from the title border and from the scale line, at seven terminal sizes and in both themes.
  - **PTY tests with a stand-in renderer** (`packages/cli/test/fixtures/fake-klayout.cjs`):
    - the panel opens and keeps its rectangle through zoom, pan, the layer list and the information view;
    - the gap rows never hold a picture;
    - it follows a resize;
    - it closes with every image deleted, no placeholder on screen, no renderer left and no project file changed;
    - a terminal without the protocol gets the message and the alternatives, never a picture;
    - no layout means a message and nothing opened;
    - print and JSON modes write the file.
  - **The opt-in fidelity test** (`packages/shared/test/integration/view-fidelity.test.ts`; `pdk`, with `github` for CI):
    - every layer of each PDK's layer file is drawn in its colour, stipple and frame: sky130A 276 layers (both roots), gf180mcuD 100, ihp-sg13cmos5l 123;
    - the panel's renderer is pixel-identical to a plain KLayout render for four regions and zoom levels, and with a layer hidden;
    - squares stay square;
    - the CI fixture's own layout, the template's example design, matches CI's `gds_render.png` for the same commit in size and geometry.
  - **The live check** `view-chip-smoke.test.ts` runs the panel on a real project with the real renderer when `VIEW_CHIP_SMOKE_PROJECT` is set.
- **Checked by hand.** The owner confirmed the prototype in Ghostty: the panel shows the chip, zooms, pans and closes. The full panel still needs the owner's check (`docs/terminal-checklist.md`, "/view-chip").
- **To maintain:**
  - the KLayout pin, which is not yet in `doctor --check-pins` or the weekly report (a follow-up: compare it with CI precheck's KLayout);
  - the placeholder diacritic list, which is fixed by the protocol.
- **Doctor.** Doctor now makes every managed environment with a Python's real path when uv is not installed (fact 14).
- **Supersedes** ADR 0006's "Inline images: not built".

## Amendments

### 2026-11-27: the panel always fits the terminal; less text in it

Decided by the owner after using the panel in Ghostty: changing the terminal's zoom (its font size) left the panel too large and off to one side, its right and bottom edges cut off.

**Why it happened.** Pi 1.6.1 calls an overlay's options function only once, when the overlay opens (`dist/modes/interactive/interactive-mode.js`, `resolveOptions`), although `docs/extensions.md` says it is re-evaluated. pi-tui then keeps the object and reads its fields on every frame (`dist/tui.js`, `resolveOverlayLayout`). The panel's width and maximum height were therefore its opening ones, while its rows were drawn for the new size; pi-tui cut the rows to the old width and centred the old box. The cell's pixel size was also only asked once, when the panel opened.

**Decision.**
- **Every panel is sized by one host** (`extensions/ui/panel-host.ts`, ADR 0006, Amendments, 2026-11-27): the box comes from the screen's current columns and rows on every frame, and the overlay's width and maximum height are getters that read the screen when pi-tui reads them. Below its minimum the panel shows the host's "needs more room" panel, wholly on screen.
- **On every change of size or cell size** the panel lays out again at once. The current picture is placed again for the new drawing area (the same pixels, a new placement of the new cells), so a picture stays visible and never extends beyond the area. Once the size has been still for 250 ms (`SETTLE_MS`), the panel asks the cell size again (`CSI 16 t`, and `CSI 14 t` for the text area) and renders the sharp picture at the drawing area's exact new pixel size.
- **In-band resize reports.** While the panel is open it turns on mode 2048, so a terminal that has it (Ghostty, `src/terminal/size_report.zig` at `19da8d4c`) reports `CSI 48 ; rows ; columns ; height px ; width px t` on every resize, a font size change included; the cell size is taken from it at once. It is turned off when the panel closes and at exit.
- **The view survives.** The view's scale is now absolute (micrometres per pixel, `View.scale`), with its centre on that scale's pixel grid, so after a resize the same part of the chip is centred at the same zoom; a view fitted to the whole chip is fitted again.
- **Less text in the panel.** The scale bar, the "1 px =" figure, the file and harden line and "The design has not changed since this harden." are gone; the rows go to the drawing area, with one blank row above and below it. The bottom holds only the key hints. A layout that is stale gets one line in the warning colour, shortened to a whole phrase when narrow. The die size is in the title beside the PDK when it fits there; otherwise the PDK alone. The information view (`i`) gives the file, the harden or export, the die size, what one pixel covers at the current zoom and the cell size used.
- **Kept, an exception the owner's request did not mention:** when the terminal did not report its cell size, "Cell size estimated" still has a row of its own (the owner's earlier decision 6), shortened to a whole phrase when narrow.

**Tests.** `packages/tapeloop-pack/test/chip-view.test.ts` (the layout in many boxes; a resize lays out at once, places the same picture on the new area and renders once settled at the new pixel size, keeping centre and zoom; quick resizes render once; a fitted view fits again; an in-band report sets the cell size), `packages/cli/test/launcher/view-chip.test.ts` (in a pseudo-terminal: a series of sizes and cell sizes, some in quick succession, with every frame checked for the panel wholly on screen and the picture inside its area, the picture sent at the new pixel size once settled, the same centre and zoom, the room message when too small, and mode 2048 off at the end), and the pi-upgrade-gate checks of the two Pi facts above.

**Not checked by eye.** How a font size change looks in Ghostty; the test terminal cannot show pictures (`docs/terminal-checklist.md`, "/view-chip").

### 2026-11-27: the KLayout pin in the pins check and the weekly report

`doctor --check-pins` and the weekly upstream report compare `viewer.klayout` with the newest release on PyPI (`https://pypi.org/pypi/klayout/json`). A newer release is a finding under "Needs a codebase change", with the note that the fidelity test must be run again (with the PDKs installed) before the pin moves.

### 2026-11-27: the fidelity test is a manual step before publishing

The release workflow's runner has no PDKs, so the fidelity test is skipped there. `RELEASE.md` (Each release, step 2) gives the command to run it locally before publishing, and the release workflow prints a notice saying so.

### 2026-11-27: the renderer and panel serve /chip-art (ADR 0013)

The render server opens a blank tile (a box on the boundary layer, for a project not yet hardened) and editable layouts, and takes an `overlay`: the art's rectangles on the art layer, the power corridors (dotted), the tile and the free space, drawn in the same render as the layout. `chip-view.ts` takes hooks (extra rows and keys, a key handler, a preparation step and whether pictures are drawn) so `/chip-art` reuses its drawing, probe, placeholders and no-graphics fallback, and holds one lock so only one picture panel is open. While a key is held, `/chip-art` draws the art's squares in TapeLoop onto the last sharp picture, and asks for KLayout's picture 150 ms after the keys stop; only the newest frame is sent.

### 2026-11-30: the layout is the PDK's, the art overlay is not; one frame per change; saving what is on screen; the time to the screen

Decided by the owner after the chip-art diagnosis (`docs/plans/chip-art-diagnosis.md`), which found the art invisible when drawn in the art layer's own style (sky130A's met4 is a dark violet stipple painting 9% of its pixels).

- **The layout is still drawn from the PDK's layer file** (decision 3). **The art overlay is not**: /chip-art draws the art itself, a solid white fill over KLayout's picture of the layout, dimmed by default (ADR 0013, Amendments, 2026-11-30). `chip-view.ts` takes a `compose` hook: KLayout renders the layout for the view once (cached on disk as before, without the art in its key), and the hook paints over it; the art changing never renders the layout again.
- **/view-chip keeps its faithful default.** When the project has art applied, it says so in a row of its own, and `v` cycles TapeLoop's art view (over the layout dimmed, over it as drawn, alone), read from the art's own files (`appliedArtRects`). The row says it is TapeLoop's drawing, not the PDK's colours.
- **`s` saves exactly the picture on screen** (the bytes last sent), not the last KLayout render: the diagnosis found it saved the previous art while a quick frame was shown.
- **The layer list** gains `o` (only the highlighted layer) and `h` (hide all) beside `a` (show all).
- **The time from the last key to the picture on screen** is in the information view, at its top ("Picture timing"), with its parts: KLayout's layout (0 when cached), TapeLoop's drawing and the write to the terminal. `TAPELOOP_PICTURE_TRACE=<file>` writes every step with its time (docs/troubleshooting.md).
- **Why the sharp picture took 2 to 5 seconds in the diagnosis.** Traced in the same pseudo-terminal: the art was recomputed in 18 ms and KLayout rendered in 0.3 s, but writing a picture to the terminal blocks until the terminal has taken it, and that harness takes about 0.4 to 0.7 MB a second. Each change sent two pictures (a 1.46 MB quick frame, then a 0.83 MB sharp one), and the sharp render could not start until the first write returned. Ours, and fixed: one frame per change (1.1 MB at 2760 × 1353 pixels, RGB with PNG's sub filter), drawn 100 to 180 ms after the key. What remains in that harness is its own speed (3.0 to 3.6 s for one frame); a real terminal takes such a picture far faster, which the timing figure shows (docs/terminal-checklist.md).
- **Tests:** `packages/tapeloop-pack/test/view-chip-art.test.ts`, `chip-art.test.ts` and the live run `packages/cli/test/launcher/chip-art-live.test.ts`.

### 2026-12-02: /chip-art draws its own pictures; the art is its own picture where the terminal can place it

For /chip-art's speed (ADR 0013, Amendments, 2026-12-02). /view-chip is unchanged.
- **/chip-art no longer draws through `chip-view.ts`.** It keeps every picture it sends in the terminal under a key that says what it shows (`extensions/ui/chip-art-pictures.ts`, a least-recently-used budget of 24 pictures and 48 million pixels), each with a virtual placement of id 1 and drawn by placeholder cells as before; going back to a step, or choosing a style again, writes text only. A picture made ahead of time for a step not on screen is written a 256 KB slice at a time between events, and no other graphics command is written until it ends (Kitty's chunked transmission must not be interleaved).
- **Relative placements.** Kitty's protocol lets a placement be positioned relative to another (`P`, `Q`, `H`, `V`), and Ghostty 1.4.0 lets the parent be a virtual placement drawn by placeholder cells: the anchor is the placeholder run's top-left cell, found by the same lookup that sizes placeholder runs, so placeholder cells without an underline colour (TapeLoop's) anchor it (Ghostty `src/terminal/kitty/graphics_storage.zig`, `placeholderTarget` and `resolveChain`; `src/renderer/image.zig`, the test "kitty renderer positions relative placements from virtual parent placeholders"; read at the v1.4.0 tag, `83fb956`). A child is drawn above the placeholder pictures (z 1), at whole cells plus a pixel offset within the cell (`X`, `Y`), cropped by a source rectangle (`x`, `y`, `w`, `h`); re-sending the placement with the same ids moves it, with no image data. A missing parent is refused with `ENOPARENT`.
- **Asked, not assumed.** When /chip-art opens, after the probe, it sends two invisible 1×1 pictures, a virtual placement of the first and a placement of the second relative to it with a reply asked for (`relativeProbe`); `OK` means the terminal has relative placements, an error or no reply within 400 ms means it does not (`probeRelative` in `chip-view.ts`). Both are deleted at once. A terminal that has them gets the art as its own picture over the background (ADR 0013); one that does not gets the two composited into one picture, as before.
- **Not checked by eye**: how kitty, WezTerm and other terminals answer the probe (only Ghostty's source was read); the owner's check in Ghostty is in `docs/terminal-checklist.md`.

### 2026-12-04: the KLayout pin follows CI's precheck, not PyPI

The weekly report of 2026-11-30 filed KLayout 0.30.14 on PyPI under "Needs a codebase change". Checked against the sources, the pin stays at 0.30.8:

- **Why 0.30.8** (fact 10): it is the KLayout CI's precheck runs. tt-gds-action's `precheck/action.yml` (at `df73a1e7`, the commit the sky and gf shuttle tags point to) checks out tt-support-tools `main` and runs `precheck.py` in `nix-shell`; `precheck/default.nix` at main (`53ac72e`, 2026-12-03) takes KLayout from nixpkgs `ffa10e26ae11`, lines 10–12, "KLayout 0.30.8 is required by the latest gf180mcu rule-framework DRC deck", and that nixpkgs revision's `pkgs/by-name/kl/klayout/package.nix` is 0.30.8. The DRC decks run through that binary (`klayout -b`, `precheck.py`). Unchanged since the pin was set.
- **CI also has a floating KLayout.** The same action pip-installs `precheck/requirements.txt`, `klayout>=0.30.8,<0.31.0`, which today gives 0.30.14; `precheck.py` imports `klayout.db` and `klayout.rdb` from it to read the layout and the reports, not to draw or to judge a rule. So "CI's KLayout" here is the DRC binary from Nix, the one the check image also carries (`precheck.klayout`).
- **Nothing needs a newer release.** 0.30.8 on PyPI is not yanked, lists no vulnerabilities, and has wheels for CPython 3.10 to 3.14 on macOS and manylinux, x86_64 and arm64.
- **Decided** (the owner's brief of 2026-12-04): a newer release on PyPI is information only. "Needs a codebase change" appears only when CI's own KLayout moves: the precheck nixpkgs revision for KLayout changes (that finding now also says to move `viewer.klayout`), or `viewer.klayout` and `precheck.klayout` differ (`klayoutApartWords`, no network needed). Moving the pin still needs the fidelity test with the PDKs installed.
- **A risk this does not cover, for the owner:** KLayout's maintainer has deleted old releases from PyPI before for space (KLayout/klayout#1670), which is why tt-support-tools moved its precheck requirement to a range (`b7b993ac`, 2026-10-29). If 0.30.8 disappeared, a new install of the renderer would fail and neither check would say so.

### 2026-12-05: the owner accepts the risk that 0.30.8 leaves PyPI

The owner's decision on the risk above: **accepted, with the LibreLane image as the fallback.** The pin stays at 0.30.8 for the reason the 2026-12-04 amendment gives, and nothing is built against the release disappearing.

What a user sees if it does, as the code stands (`extensions/ui/view-chip-command.ts`, `prepareRenderer`, which /chip-art shares): the managed environment's `pip install klayout==0.30.8` fails after the commands were shown and agreed to; the failure is logged in `.tapeloop/views/setup.log`; then the first pinned LibreLane image Docker already has, checked to hold KLayout's Python module (`presentRendererImage`, `packages/shared/src/view/env.ts`), draws the layout, with a warning line naming the failure and the image's KLayout. Without such an image, /view-chip says it cannot render, why, the commands that would set the module up, and that TapeLoop does not pull a LibreLane image just to draw a picture. An environment already made keeps working: only a new install needs PyPI.

If it happens, the way out is the one the 2026-12-04 amendment describes for any move: a pin CI's own KLayout allows, the fidelity test with the PDKs installed (`RELEASE.md`), then `viewer.klayout` moved.
