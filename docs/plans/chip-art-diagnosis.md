# Chip art: diagnosis

Status: investigation only, 2026-11-29. Nothing in TapeLoop was changed. Waiting for the owner.

The pictures, logs and throwaway scripts are in `~/tapeloop-live/chip-art-diagnosis-2026-11-29/`. Open `index.html` there in a browser: for each test picture and each PDK it shows every stage at every size side by side, then the panel's pictures, the reference, the 0.28 µm what-if, the resolution sweep, CI's picture and the first-time screens.

## How this was done

- **Copies.** `projects/smolgpu-as-left` is a copy of `~/Desktop/smolgpu` as it was (your art applied, not committed) with its git remote removed. `projects/smolgpu` is the same copy with the art removed (the four tracked files restored, `macros/`, the blackbox and `.tapeloop/art/` deleted), which is the project before `/chip-art`. `projects/ihp` and `projects/gf` are copies of the hardened counter projects (`ihp-2026-11-27/ihp-counter`, `e2e-2026-11-25/gf-counter`), remotes removed. The original project was not touched (its remote and working tree are as they were).
- **Reproduction.** Your applied `macros/tt_um_starhopp3r_smolgpu_art.gds` and `.lef` are byte-identical to what TapeLoop's code makes from `krishna.png` at the default conversion and the whole free space (216 × 216 squares at x 27.58, y 0.64). So everything below about that size is about your actual file.
- **The real panel.** `tools/drive-panel.mjs` runs the built `tapeloop` CLI in a pseudo-terminal that answers the Kitty probe as Ghostty would (cell 20 × 41 px, Unicode placeholders), types the keys a user would, and saves every picture the panel transmits, with its time, plus the screen text and the `s` saves. The drawing area came out 2760 × 1353 px, close to the three sizes found in your own render cache (2680 × 1312, 2625 × 1200, 2640 × 1248).
- **Every image, every PDK.** `tools/stages.mjs` calls the shipped functions one stage at a time (`sample`, `toBits`, `forbiddenSquares`, `fixCorners`, `openHoles`, `mergeRuns`, `artGds`, `artLef`, `checkArt`) and checks the result against `convert()`: identical for all 150 cases. `tools/render-lab.mjs` draws the panel's pictures with TapeLoop's own `RenderServer` and the quick-frame algorithm from `chip-art.ts`. For your picture its sharp and quick frames are pixel-identical to the frames the real panel sent. The other images and PDKs were drawn that way, not each through the live panel.
- **Test pictures** (`images/`, drawn for this, except the photograph): a 600 × 600 logo with 3 px strokes, 900 × 240 text in Helvetica at 96 and 44 px, a 512 × 512 owl photograph (macOS's `/Library/User Pictures/Animals/Owl.heic`, used on this machine for measurement only), and 64 × 40 pixel art.
- **Sizes**, per PDK: the default first placement (the largest unbroken gap), one third and two thirds of the way from it to the whole free space (centred on the gap, kept inside the room), and the whole free space. The pixel art also ran at exactly 64 columns.

## The short answer

The two complaints have different causes.

- **"I could not pick the art out from the layout"** is almost entirely the panel's drawing, not the file. In the sharp picture the art is drawn in sky130A's own style for met4: dark violet (`#5e00e6`, luminance 37 of 255) as a stipple that paints 9 % of the pixels, over a dense layout of bright magenta met2 and blue met1, under a yellow corridor marker that paints 62 % of its pixels. Measured on every image, PDK and size, the art changes only 5–23 % of the pixels it covers, and differs from its surroundings by less than the layout's own block-to-block variation (median d′ 0.26 to 0.76; below 1 a difference cannot be seen against that clutter). The same file drawn solid black on white is readable: face, eyes, flute and hair.
- **"Small art is unreadable"** has four real causes in the conversion, in this order:
  1. strokes narrower than about half a square vanish or break, because each square averages its area and is then cut at 128;
  2. the default first placement is the largest gap between power stripes, only 65 (sky), 68 (ihp) or 85 (gf) squares wide, too few for most pictures;
  3. the square is the smallest that is legal for *any* pattern (0.49, 0.6, 0.38 µm), against the reference's 0.28 µm;
  4. a colour picture is cut by luminance alone, so on yours the skin, the dhoti and the shawl (luminance 190 to 210) become empty and only the hair and outlines remain.

  At the bigger sizes the power corridors clear 12–29 % of the picture, in bands across the subject, and on sky130A solid areas get a hole every third square.

## The causes, most important first

Each cause: what is wrong, the evidence, how much it explains, what kind of cause it is, and the ways it could be fixed with their cost and risk. I have not picked any.

### 1. The panel draws the art so that it cannot be seen (display; a design choice)

**What.** `/chip-art` reuses `/view-chip`'s faithful renderer (ADR 0012, decision 3: the PDK's own layer file, a black background). The art goes on the art layer and is drawn exactly like the design's own met4:

- **sky130A:** `#5e00e6` with stipple 62, which paints 9 % of the pixels it covers (measured). On black that adds 3 luminance units on average.
- **gf180mcuD:** `#80317c`, stipple 9.
- **ihp-sg13cmos5l:** `#93e837`, stipple 73. Brighter, but still a sparse pattern.

Under it is the whole layout: li1, met1 (`#0000ff`, 25 % of pixels), met2 (`#ff00ff`, 12 %), met3 and the standard cells. Every layer's stipple pixels show through every other layer's (`out/render/order/sky-order-x2.png`). Over the art come three TapeLoop markers:

- the power corridors, `#ffd34d`, painting 62 % of their pixels;
- the free space, a teal pattern over the whole room (12 % of pixels);
- the tile outline.

**Evidence.**

| PDK | view | screen px per square | art pixels the art changes (sharp) | sharp d′ (median, of 20–21 cases) | quick d′ (median) |
|---|---|---|---|---|---|
| sky130A | fitted | 5.9 | 19 % | 0.76 | 1.91 |
| sky130A | zoom ×4 | 23.5 | 12 % | 0.63 | 2.21 |
| ihp-sg13cmos5l | fitted | 5.2 | 23 % | 0.26 | 1.53 |
| ihp-sg13cmos5l | zoom ×4 | 20.7 | 11 % | 0.27 | 2.07 |
| gf180mcuD | fitted | 2.9 | 13 % | 0.33 | 2.40 |
| gf180mcuD | zoom ×4 | 11.6 | 5 % | 0.40 | 2.05 |

The measure: per square-sized block inside the art's box, mean luminance. Signal is the mean over art blocks minus the mean over non-art blocks; clutter is the spread of block means in the same picture without art; d′ = signal ÷ clutter. For your picture at the whole free space, d′ falls with zoom from 0.76 (fitted) to 0.01 (×16), because zooming in shows the stipple, not more art. Your own render cache from 2026-11-28 (322 frames) shows the same: in `out/user-session/`, the frames with the art placed show no figure.

**How much it explains.** All of "could not pick it out". Zooming does not help, and hiding layers (`l`) does not either: the art alone on a blank tile is still sparse violet crosses under prBoundary's grey hatch (`compare-L0.png`, bottom right). Even KLayout shows the written GDS that way on its own (`file-crop.png`, left).

**Ways to fix.**

- *Draw the art in its own style:* a solid, bright fill with a frame, on top of everything, distinct from the design's met4 (and the stripes' corridors drawn weaker than the art).
  - Cost: small; the overlay already has its own cell, and its layer could get its own properties.
  - Risk: departs from ADR 0012's "every pixel from the PDK's layer file". The ADR would need an amendment saying the art is a TapeLoop overlay, not the layout.
- *Dim the layout under the art* (draw the layout at reduced opacity, or hide every layer but the art layer and the boundary while placing).
  - Cost: small, through the renderer's existing hidden-layer list, or one more option.
  - Risk: the person no longer sees what is under the art. An "art only" toggle avoids that.
- *Use the quick frame's flat colour for the sharp picture too.* The two then agree.
  - Cost: small.
  - Risk: the sharp picture is then not KLayout's drawing of the art layer.
- *Show the bitmap itself beside the layout* (a second view: the squares as black on white, as `10-file-solid.png`). It answers "what will my art look like" apart from "where does it go".
  - Cost: medium; the panel layout changes, a panel-host case is needed, and tests.
  - Risk: little.

### 2. Strokes thinner than about half a square vanish or break (conversion; a design choice and a limit)

**What the code does** (`convert.ts`, `sample` and `toBits`). There is no separate resize: turning and resampling happen in one step at the grid's resolution, before the cut.

- Each square takes 4 × 4 point samples, each the nearest source pixel (`Math.floor`).
- Their luminance is averaged over the opaque samples.
- The square is metal when that mean is below the cut-off.

So a stroke covering less than about half of a square's area makes it lighter than 128 and the square stays empty. A stroke that straddles two squares can leave both empty, which breaks the line where it crosses a square boundary.

**Evidence.**

- The logo's 3 px strokes on 600 px at the sky default (65 columns, 9.2 source px per square) keep 11 % of their ink: 49 squares, only a few line fragments. The sweep (`sweep-logo-default.png`):

  | columns | logo |
  |---|---|
  | 32, 48 | nothing |
  | 64 | one corner |
  | 96 | dashed |
  | 128 | mostly whole, still broken in places |
  | 192 | whole |

  It reads once a stroke is about one square wide: columns ≥ picture width ÷ stroke width.
- Small text, 44 px Helvetica: lost below about 128 columns; reads from about 192.
- Area sampling, every source pixel counted (a what-if), gives the same metal within 1–3 % for every reduced picture (your picture at the whole size: 6768 against 6793 squares). So the point-sampling pattern is not the cause; averaging and then cutting is. At the default size the converter reads only 4 % of your picture's pixels (16 samples per 19 × 19 px square), but reading them all would not change the result.

**How much it explains.** All the "lines break up or vanish" on line art and text; little of it on your picture at the whole size, where most dark features are wider than a square.

**Ways to fix.**

- *A line-art mode* that keeps a square when any (or a set share) of its samples is dark, or that thickens dark strokes to one square before reducing. Lines then survive at every size; the cost is that dark areas grow by up to one square. Cost: small in `sample`/`toBits`, plus a key and its words. Risk: picture-dependent; a photograph gets darker.
- *Tell the person the smallest stroke that survives at the current size* ("strokes under 2.4 px of your picture are lost at this size"), from the picture's own stroke widths. Cost: medium. Risk: none to the file.
- *An adaptive cut-off* (local contrast or Otsu) instead of a fixed 128. It helps photographs and colour pictures more than thin lines. Cost: small. Risk: different pictures behave differently; the default changes for everyone.

### 3. The default first placement is too small for most pictures (a default)

**What.** ADR 0013 decision 9: the first placement is the largest unbroken gap between power stripes.

| PDK | gap | squares | the whole free space |
|---|---|---|---|
| sky130A | 32.0 × 105.9 µm | 65 × 216 | 326 × 216 |
| ihp-sg13cmos5l | 41.0 × 149.2 µm | 68 × 248 | 334 × 248 |
| gf180mcuD | 32.4 × 155.2 µm | 85 × 408 | 909 × 408 |

A square or landscape picture fitted into a narrow, tall gap gets 65–85 columns.

**Evidence** (default size, `index.html`):

- your picture becomes a 65 × 65 blob with the hair and a hint of a face;
- the logo almost vanishes (11 % of its ink);
- the small line of text is lost;
- the 64-pixel pixel art is placed at 65 columns, one more than its own (cause 7).

The sweep says what each kind of picture needs (§ "Limits"); the gap gives none of them enough except a high-contrast photograph.

**How much it explains.** The first impression: the art a person sees first is the worst one.

**Ways to fix.**

- *First placement at the largest size that keeps the picture whole*, or the whole free space, with the corridors' cost said in the status line. Cost: trivial. Risk: art crosses stripes by default, so a share of every picture is cleared (cause 5).
- *Choose by the picture:* when the gap gives fewer squares than the picture needs (strokes, or its own pixel count for pixel art), start at the whole space and say why. Cost: small to medium. Risk: one more rule to explain.
- *Keep the gap and say plainly* that the picture is small there and `p` gives it room. Cost: trivial. Risk: none; the first view stays poor.

### 4. A colour picture is cut by luminance alone, and the conversion is judged on the layout (a default and a design choice)

**What.** Your picture is a colour illustration. At cut-off 128, 36 % of the figure is darker:

| part of your picture | luminance (of 255) |
|---|---|
| skin | about 190 |
| yellow dhoti | 209 |
| orange shawl | 208 |
| flute | 92 |
| hair | 52 |

So the skin, the dhoti and the shawl are empty and the figure is drawn by its hair, outlines and eyes (`03-cut.png`). The conversion step shows the picture only on the layout, where (cause 1) it cannot be judged, and only at the first placement's size. The status line says "Fits" in green whatever the picture looks like. Dithering (`d`) gives grey shading but needs about 256 columns (sweep) and breaks lines (stroke counts in `results-all.json`).

**How much it explains.** Why your figure "has no detail" beyond outlines, at every size.

**Ways to fix.**

- *Show the black-and-white picture itself in the conversion step* (cause 1's last option), large, so the cut-off and dithering are judged on the picture.
- *Colour-aware cuts:* a choice of channel or "darkest of R, G, B", or an automatic cut-off. Cost: small. Risk: more settings.
- *Say what was lost:* "38 % of your picture's dark pixels survived at this size" (the ink figure measured here), and whether strokes vanished. Cost: small. Risk: a figure that needs explaining.

### 5. Power corridors clear 12–29 % of a large picture (a limit of the layer, and a design choice of the corridor's width)

**What.** The template's power stripes run on the art layer for the whole tile height:

| PDK | stripes | corridor band per stripe pair |
|---|---|---|
| sky130A | 1.6 µm, in pairs every 38.87 µm | 15 squares (7.35 µm) |
| ihp-sg13cmos5l | pairs every 50 µm | 3.7–4.9 µm per stripe |
| gf180mcuD | 36 stripe segments | 2.6–3.2 µm per stripe |

Each stripe is cleared in a corridor of twice the largest spacing plus 0.2 µm on each side (ADR 0013, fact 14: one spacing was proven too little on gf180mcuD). The corridors are 18–19 % of the free space on every PDK.

**Evidence** (`out/limits.json`, a square box swept across the room one square at a time):

| PDK | box | share cleared (min / median / max) |
|---|---|---|
| sky130A | 54 squares (gap-sized) | 0 / 28 / 28 % |
| sky130A | 216 squares (whole) | 14 / 21 / 21 % |
| ihp-sg13cmos5l | 62 / 248 squares | 0 / 26 / 26 % · 19 / 19 / 19 % |
| gf180mcuD | 102–408 squares | 17 / 18 / 18 % (no placement avoids it) |

Of the pictures' own metal at the whole size: your picture 27 %, the logo 27 %, the photograph 12 % (sky); 15–21 % on ihp; 14–19 % on gf. In your applied art two bands cut through the face and hair.

**How much it explains.** The bands through the subject at the larger sizes; nothing at the default (gap) size.

**Ways to fix.**

- *Place the subject between stripes:* offer the positions where the corridors fall least on the picture's dark parts. Cost: medium (a search over x). Risk: none to legality.
- *Narrower corridors* than 2 × spacing + 0.2 µm, if the OpenROAD cut is avoided another way. One option: obstructions that stop one spacing short while the art's squares keep two, since the cut comes from where obstructions meet stripes (fact 14), not from the squares. Cost: needs hardens on all three templates to prove. Risk: precheck's pin check fails if a stripe is cut again.
- *Move or remove stripes under the art* (`PDN_*` settings). Cost: high. Risk: power integrity, the template's settings, and the owner's earlier decision not to move stripes.
- *Say the cost:* the status line now says only "Power lines pass through the art here"; it could say how much of the picture was cleared. Cost: trivial.

### 6. On sky130A, solid areas get a hole every third square (a design choice; a wording error)

**What.** `holePeriod` takes the smaller of two rules: k − 2, where k is the number of squares in the 3 µm limit (7 at 0.49 µm, so 5), and half the limit in squares (3). So it opens holes every 3 squares: up to 1 in 9 of a solid area. The rule as stated in the code's own comment needs only k − 2 = 5 (1 in 25). The half-limit bound comes from GF's 30 µm rule, where it was proven. In the pictures it shows as a dot grid in the hair and in dark photo areas. The cost in squares:

| sky130A, whole size | holes |
|---|---|
| your picture | 245 |
| the photograph | 2348 (8 % of its metal) |
| sky130A, two-thirds size, the photograph | 1273 |

**Wording error.** `data/art.json` (met4.5a's `words`, shown in the information view) says "a one-square hole every three squares". From 0.55 µm squares the period is 2 (measured with `holePeriod`), which takes a quarter of every solid area.

**How much it explains.** The texture in solid areas; a small share of the overall poorness.

**Ways to fix.**

- *Use period k − 2 on sky130A* (5 at 0.49 µm). Cost: one line, the real check, then hardens on sky to prove it against Magic's met4.5a/b. Risk: if Magic's huge-metal rule needs denser holes, precheck fails. That is why it must be proven, not assumed.
- *Correct the words* to say the period depends on the square size. Cost: trivial.

### 7. Pixel art is resampled at a ratio that is not whole (a default)

**What.** Columns are never set from the picture's own width. The 64 × 40 art is placed at 65 columns on sky (68 on ihp, 85 on gf).

**Evidence.**

- At exactly 64 columns it is perfect: 100 % of ink, every star kept.
- At 65, a column is duplicated near the middle, and single pixels that straddle two squares at about 50/50 fall under the cut-off: 6 strokes lost of 32.
- At 1.5× (96) the pixels come out uneven; at 2× and 3× it is clean again (`sweep-pixel-default.png`).

**Ways to fix.**

- *When a picture is small* (say under 200 px a side) or has few colours, offer "one pixel per square" and whole multiples as the size steps. Cost: small. Risk: none.
- *Snap `[`/`]` to whole multiples for such pictures.* Cost: small.

### 8. Corner repairs always add metal on a fixed side (a design choice; minor)

**What** (`fixCorners`). It scans 2 × 2 windows from the top left, for up to 64 passes. For a diagonal pair it fills the first free one of the two empty squares, in a fixed order: top-right before bottom-left for a "\\" pair, top-left before bottom-right for a "/" pair. When both are in a corridor it clears the lower-right square of the metal pair. It never looks at which choice keeps the shape.

**Evidence.**

| case | squares added |
|---|---|
| your picture, whole size | 214 |
| the logo, two-thirds size | 126 |
| the reference at 0.49 µm | 38 |
| the reference at 0.28 µm | 9 |

Diagonal lines become staircases one square thicker, always on the same side; a one-square-wide diagonal becomes two wide.

**Ways to fix.** Choose the square that keeps the stroke's direction (the one along the line), or remove the lone diagonal square when it is an isolated pixel. Cost: small. Risk: legality is unchanged, since both choices remove the corner contact.

### 9. The square size: legal for any pattern, not the smallest legal (a design choice; partly a limit of the layer)

**What.** `minSquare` takes the largest of width, spacing, wide-metal spacing, √area and √hole area, so that any bitmap at all is legal. The binding rule:

| PDK | square | set by |
|---|---|---|
| sky130A | 0.49 µm | √0.24 µm² area (met4.4a) |
| ihp-sg13cmos5l | 0.6 µm | Mn.f, the spacing next to metal wider than 10 µm |
| gf180mcuD | 0.38 µm | √0.1444 µm² area (M4.3) |

A shape of two or more squares is far above the area rule. On sky the holes already keep solid metal under 3 µm, so met4.5b's 0.4 µm never applies. Without lone squares and lone holes, the width and spacing rules alone would allow:

| PDK | possible square |
|---|---|
| sky130A | 0.3 µm (width and spacing) |
| ihp-sg13cmos5l | about 0.24 µm, with holes keeping solid metal under 10 µm |
| gf180mcuD | 0.28 µm (width and spacing) |

These are not proven.

**Evidence** (what-if at 0.28 µm, same physical size, not legal): the reference comes out almost exactly as drawn (§ "The reference"), and on sky your picture at the whole size has 378 columns instead of 216 (`index.html#whatif`).

**Ways to fix.**

- *Smaller squares with clean-up:* a pass that removes or grows lone squares and lone holes below the area rules, then squares at the width and spacing rule. Cost: medium; the instant check and the real check must cover the new cases, and hardens per PDK. Risk: a rule the clean-up misses fails precheck. The ADR's "legal by construction" becomes "legal after clean-up".
- *Keep the square and say* what it costs against the picture (cause 2's "smallest stroke"). Cost: small.

### 10. Bugs found

1. **`s` saves the wrong picture after a change.** `save()` in `chip-view.ts` copies the last KLayout render (`shownFile`). A quick frame (`showFrame`) does not update it. So until the sharp picture arrives, the saved file is the previous art. In the run, the save after `p` (whole free space) holds the two-thirds art: `saved/tt_um_starhopp3r_smolgpu-20261129-205423.png` is pixel-identical to frame `006-4-size-3-twothirds-sharp`.
2. **The information view's hole period** is wrong above 0.5 µm (cause 6).
3. **Undetermined, possibly a bug:** in the pseudo-terminal the sharp picture came 2.2–4.6 s after each change, and the real check's "running" line 4.4 s after (it should start at 1.2 s). ADR 0013 says the sharp picture follows 150 ms after the keys stop.
   - Rendering this layout at that size takes 0.30 s and the overlay 5 ms (timed with the shipped `RenderServer`).
   - TapeLoop's process was idle 95 % of the time (CPU profile).
   - I could not rule out my own test terminal's throughput, which carries a 1.4 MB picture per frame. Needs a look in Ghostty (§ "Needs your eyes").

## File or screen

**The file is far better than the panel shows.** At the whole size your file shows the face, both eyes, brows, nose and mouth, the flute, the hands and the hair (`out/stages/krishna-sky/default/4-whole/10-file-solid.png`). It loses the coloured areas (cause 4), two bands (cause 5) and fine strokes (cause 2), and the hair carries the hole grid (cause 6). At the default size the file itself is poor (cause 3).

**Screen pixels per square** (`out/pxsq.md`; zoom steps are √2, so two steps double):

| drawing area | sky130A fit | ×2 | ×4 | ihp fit | gf fit |
|---|---|---|---|---|---|
| your sessions (2625–2680 × 1200–1312) | 5.1–5.5 | 10–11 | 20–22 | 4.5–4.9 | 2.7–2.8 |
| this run (2760 × 1353) | 5.7 | 11.4 | 22.8 | 5.0 | 2.9 |
| 1080 × 560 (ADR 0012's measurement) | 2.4 | 4.7 | 9.4 | 2.1 | 1.1 |

On your screen a square gets 5 to 6 pixels when fitted, so resolution is not why the art is invisible.

**Quick and sharp differ from each other and from the file.**

- The quick frame paints each rectangle in the art layer's fill colour at 75 % over the layout. Its edges are rounded outwards to whole pixels (`floor`/`ceil`), so below about 2 px per square a one-square gap closes. On gf at 1080 × 560 (1.1 px per square) gaps close.
- The sharp picture is KLayout's stipple (cause 1).
- They agree on geometry, within a pixel, as ADR 0013 says. In appearance, the art shows in the quick frame (d′ 1.5–2.4) and fades when the sharp picture replaces it (d′ 0.3–0.8).

The real panel and the renders agree: the frames saved by `s` are byte-for-byte the sharp frames, except in bug 1.

## Why the art cannot be seen: what is drawn over and under it

In the sharp picture, from KLayout's drawing of one layout with the PDK's layer file, plus the overlay:

- **Drawn under and through the art:**
  - every layer of the layout (`#ffe6bf` li1, `#0000ff` met1, `#ff00ff` met2, `#00ffff` met3, the cells' layers);
  - the design's own met4, in the same style as the art;
  - on an unhardened tile, prBoundary's grey hatch (`#ccccd9`, 25 % of pixels).

  Stipples combine: every layer's painted pixels show; none is opaque.
- **The art:** 9 % of its pixels, `#5e00e6` on sky.
- **On it:** TapeLoop's markers, added at the end of the layer list:
  - corridors `#ffd34d`, 62 % of pixels;
  - the free space, a teal pattern over the whole room;
  - the tile outline.

  The brightest thing on screen is the corridor bands.

**Contrast:** the table in cause 1. In luminance, the art adds about 3 units on average on black and is darker than the magenta and blue it lies on, while the corridors average about 200.

## Your picture, stage by stage (sky130A, the whole free space, as applied)

Pictures: `out/stages/krishna-sky/default/4-whole/`. The code's order is: sample (turn and resample), cut (or dither), clear corridors, repair corners, open holes, merge.

| stage | squares | what it changed |
|---|---|---|
| original | 1254 × 1254 px RGB | — |
| turned and resampled | 216 × 216 grey squares | 5.8 source px per square; 16 samples read 47 % of the source pixels; no separate resize step |
| cut at 128 | 6793 metal (14.6 % of the box) | the skin, dhoti and shawl are empty; 338 four-connected shapes (99 eight-connected) |
| dithered (not on by default) | 8427 metal | 3215 shapes: grain |
| corridors cleared | 4925 | −1868 (27 % of the metal), in two bands of 15 columns through the face and hair; shapes 338 → 271 |
| corner repairs | 5139 | +214 filled, 0 cleared; shapes 271 → 88 (diagonal neighbours joined) |
| holes | 4894 | −245 (a dot grid in the hair) |
| merged | 1129 rectangles | none: same squares |
| written GDS | 1129 rectangles + prBoundary | identical to your `macros/` file |
| quick preview | — | art visible as a dark violet blob (d′ 1.85) |
| sharp preview | — | not visible (d′ 0.76) |
| saved picture | — | the sharp preview, byte for byte (or the previous art, bug 1) |

Ink kept (the share of the picture's own dark pixels that land on metal): 88 % after the cut, 61 % at the end. The rest is corridors and holes.

**What the code does at each stage** (asked in item 4):

- **Resize and cut.** The picture is turned and resampled in one step to the grid's size, by 4 × 4 nearest-pixel samples per square, averaged, then cut. Pillow only decodes, applies EXIF orientation and, above 4096 px, reduces by a whole factor with its box filter.
- **Defaults:** cut-off 128, dark is metal, no dithering, the smallest legal square, angle 0, the largest gap.
- **Repairs:** cause 8.
- **A new size** is always made from the decoded original (`shapesOf` → `convert(m.raster, …)`), never from an earlier result.

## The test pictures on every PDK

All 63 cases (and the dithered and 0.28 µm what-if variants) are in `index.html` and `out/stages/results-all.json`. On sky130A, at the default settings:

| picture | size | squares | ink kept (cut → final) | corridors | holes | reads? (by eye) |
|---|---|---|---|---|---|---|
| your picture | gap | 65 × 65 | 72 → 70 % | 0 | 18 | a blob with hair |
| your picture | ⅓ | 115 × 115 | 80 → 77 % | 1 % | 77 | figure, no face |
| your picture | ⅔ | 166 × 166 | 85 → 72 % | 13 % | 174 | figure, face, one band |
| your picture | whole | 216 × 216 | 88 → 61 % | 27 % | 245 | face and eyes, two bands |
| logo | gap | 65 × 65 | 11 → 11 % | 0 | 0 | no |
| logo | ⅓ | 115 × 115 | 78 → 70 % | 12 % | 0 | dashed |
| logo | ⅔ | 166 × 166 | 77 → 59 % | 25 % | 0 | yes, cut |
| logo | whole | 216 × 216 | 81 → 62 % | 27 % | 0 | yes, cut |
| text | gap | 65 × 17 | 68 → 72 % | 0 | 0 | the title only |
| text | ⅓ | 152 × 41 | 78 → 66 % | 17 % | 0 | the title; small line broken |
| text | ⅔ | 239 × 64 | 86 → 68 % | 21 % | 1 | both lines, cut |
| text | whole | 326 × 87 | 90 → 69 % | 21 % | 36 | both lines, cut |
| photograph | gap | 65 × 65 | 95 → 88 % | 0 | 188 | yes |
| photograph | whole | 216 × 216 | 97 → 78 % | 12 % | 2348 | yes, banded, dotted |
| pixel art | gap | 65 × 41 | 94 → 94 % | 0 | 0 | mostly; 6 of 32 features lost |
| pixel art | exactly 64 | 64 × 40 | 100 → 100 % | 0 | 0 | perfect |
| pixel art | whole | 326 × 204 | 100 → 81 % | 11 % | 353 | yes, cut |

On ihp and gf the pattern is the same; the gap is a little wider (68, 85 squares). gf's smaller square and wider die give up to 909 columns, so the logo and text read from the one-third size on.

## The reference (tt09ball-gdsart at `5ff9bb2`)

Read for information only; its image was used on this machine for measurement and is not in this repository.

**What it is.**

- `art/tt09ball4a.png`: 330 × 105 one-bit pixels, drawn by hand. 5140 dark pixels, with no diagonal-only contacts and no lone pixels (checked).
- `art/make_gds.py`: one pixel becomes one 0.28 µm square on met1 and on met2, both the same bitmap. Over the whole box it adds prBoundary and five fill-blocking layers (cmm1–cmm5 waffle-drop).
- The macro is `CLASS BLOCK` with 50 µm horizontal and 10 µm vertical halos.
- Its `src/config.json`:
  - turns off `RUN_LVS`, `RUN_MAGIC_DRC`, `RUN_KLAYOUT_DRC` and the XOR check;
  - obstructs met4 for the power grid over most of the tile;
  - routes with `GRT_ALLOW_CONGESTION`.

  The project also has logic (a ROM), so it is not art-only.

**Through TapeLoop's conversion at the same width** (92.4 µm on sky130A: 188 × 60 squares of 0.49 µm; `out/stages/ref-sheet.png`):

- Legible: the circled "TT" and "9", the katakana, the figure.
- Coarser: lines jagged, the face's eyes and mouth gone, hair strands merged, and hole dots in the thick strokes.
- Ink kept 92 → 90 %, 38 corner fills, 36 holes.
- Placed across sky's power stripes instead of in clear space, 12 % is cleared and one band cuts the figure.

**At 0.28 µm** (what-if, 329 columns): nearly identical to the original. Ink kept 100 → 98 %.

So most of the reference's crispness comes from three things: it was drawn at the target grid, one pixel per square, with legality in mind; its square is 0.28 µm; and there are no stripes through it. The layer and the switched-off checks are what let it use that square on met1/met2 in a design with logic.

## Limits

**Free space** (from each harden's DEF, at the smallest square; `out/limits.json`):

| PDK | square | largest unbroken gap | whole free space | corridor share of it |
|---|---|---|---|---|
| sky130A | 0.49 µm | 65 × 216 = 14,040 | 326 × 216 = 70,416 | 18 % |
| ihp-sg13cmos5l | 0.6 µm | 68 × 248 = 16,864 | 334 × 248 = 82,832 | 19 % |
| gf180mcuD | 0.38 µm | 85 × 408 = 34,680 | 909 × 408 = 370,872 | 18 % |

**How many squares a picture needs before it reads** (the resolution sweep, no corridors; judged by eye on `sweep-*.png`):

| kind of picture | needs |
|---|---|
| line art | stroke ≥ 1 square: columns ≥ picture width ÷ stroke width (the logo: about 192; at 128 it mostly reads but breaks) |
| text | cap height ≥ 7 squares and stroke ≥ 1 square (the 96 px title from about 64–96 columns; the 44 px line from about 192) |
| a high-contrast photograph, cut | 32–64 columns |
| a photograph, dithered | 128–192 columns |
| your colour illustration, cut | the figure from about 128 columns, the face from 192–256 |
| your colour illustration, dithered | about 256 columns |
| pixel art | its own pixel count, or a whole multiple; other ratios distort it, below its own count it breaks |

On sky130A and ihp only the whole free space reaches 192 columns or more, so line art and small text there always cross the power corridors.

## After the harden

**The harden passed** (`out/harden/`: tt_tool.py `--harden` with LibreLane 3.0.14 on `projects/smolgpu-as-left`, 62 s):

- 0 Magic DRC, 0 LVS errors, 0 antenna violations, 0 power-grid violations;
- one cover-class instance;
- no "has no power pins" line.

**The art is in the final GDS exactly as written** (`out/harden/inspect.txt`): the cell `tt_um_starhopp3r_smolgpu_art`, one instance at 27.58, 0.64, 1129 met4 rectangles, XOR area 0 against `macros/`.

**Nothing is over or through it:**

- no other met4 touches the art or comes within 0.3 µm;
- the only other met4 inside its box is the 4 power-stripe shapes in the corridors;
- no via4 or met5 in the project;
- met3 wiring and via3 run under the box (73 met3 shapes under art squares), which is allowed: the art is a cover macro.

What is added later at chip level (Tiny Tapeout's met5 grid and metal fill) is not in a project's GDS and was not examined.

**CI's picture** (`tt_tool.py --create-png`, as `tt_render` and the `gds_render` artifact): the art is not visible, nor are the met4 stripes (`out/ci-render/half.png`). tt-support-tools' renderer (`render_utils.py` at `21568ef`) draws the SVG in instance order with every layer at 50 % opacity. The art's instance is the 24th of 3663, so 3639 cell instances are drawn over it. Moving only the art's `<use>` to the end makes it visible, under the light-blue tint of its own prBoundary rectangle (`whatif-half.png`). This is upstream behaviour, not TapeLoop's.

## A first-time user's path

Recorded screens: `out/panel/first-time/screen-*.txt`, a fresh home and a `docker` with no precheck image. Defaults and messages that lead to a poor result or hide it:

1. **The check-image offer comes first.** Before any picture, a 1.5 GB download decision. Declining is remembered for good; the panel then says "Real check not run: you chose not to install its tools image" on every view.
2. **The picture step says nothing about what kind of picture works:** line widths, colour, pixel art at its own size, or how many squares the space holds.
3. **"Keep a copy" comes before the person has seen the result.**
4. **The conversion step opens at the gap size** (65 squares on sky). The person tunes the cut-off on a picture they cannot see (cause 1), and too small to judge.
5. **The status line is green: "Fits: clear of the power lines and the pins."** It says nothing about how much of the picture survived. "13 % metal" is the only figure.
6. **Changing the size is a different step.** The conversion step's keys do not mention `p`. In the place step, `p` is "fit" and does not say it switches to the whole free space until pressed.
7. **"Power lines pass through the art here; the picture is cleared around them."** It does not say how much (27 % of your picture).
8. **`l layers` and `s save` drop out of the key hints** at 150 columns (`PLACE_KEYS`' second form). The person does not learn they could hide layers or save the view.
9. **The information view** lists the rules and the method but nothing about pictures. It also says the art "cannot be seen on the finished chip without removing layers", which explains the chip, not the panel.
10. **The review step** lists files and diffs, with "The real check has not run … the harden and CI are the judges." Nothing shows the art itself before writing.
11. **After applying**, the harden and CI do not show the art either (CI's picture, above). The person's only view of it is the panel, which cannot show it.

## What cannot be fixed on the layer used today, and what going further would take

- **The stripes are on the art layer.** On every digital template the power stripes run on met4 (Metal4), the top layer a project may use, across the full tile height. Art on that layer can never cover them: 18–19 % of the free space is corridor, and no picture wider than the largest gap (65, 68, 85 squares) avoids them anywhere on gf, nor at most positions on sky and ihp. Going further means one of:
  - moving the stripes (template `PDN_*` settings; power-integrity and template risk);
  - art on a lower layer, as the reference does on met1/met2. That costs placement area under the art (cells use met1), so a `CLASS BLOCK` with halos; or LVS and DRC off, as the reference turns them off, which this brief's rule forbids.
- **The square cannot go below the width and spacing rules:** sky130A 0.3 µm, gf180mcuD 0.28 µm, ihp-sg13cmos5l 0.2–0.24 µm. Anything smaller (the reference's 0.28 µm on sky met4 is below met4's 0.3) is not legal on these layers.
- **The finished chip:**
  - The art sits under met5 and Tiny Tapeout's chip-level fill on sky; met5 is forbidden in a project.
  - The reference puts fill-blocking layers (cmm1–cmm5 waffle-drop) over its art, and precheck at `21568ef` lists them as valid sky130A layers. Whether Tiny Tapeout's chip-level fill honours them was not checked here.
  - On ihp-sg13cmos5l and gf180mcuD the equivalent was not looked for.

## What I could not determine

- **The sharp picture's delay** in a real terminal (bug 3).
- **Whether Tiny Tapeout's chip-level fill honours fill-blocking layers** in a project.
- **Whether the corridor or hole changes** (causes 5 and 6) or a smaller square with clean-up (cause 9) pass the real check and precheck. None was tried; each needs hardens.
- **Analog (sky130A analog):** not run. Its free space is the person's own met4, and the same display and conversion causes apply.
- **The live panel on ihp and gf** was not driven; their panel pictures are the shipped renderer's, verified on sky.

## Needs your eyes in Ghostty

- **Visibility.** Whether the art is as invisible in the sharp picture as measured, and whether the quick frame (shown while a key is held) does show it, then fades. This is the core of cause 1.
- **Timing.** How long after the last key the sharp picture replaces the quick one.
- **Comparisons.** Whether `10-file-solid.png` (the file) and `L0-sharp-crop.png` (the panel) of your picture match what you remember seeing.

## Where this disagrees with your brief

- **"When I can see it, small art is unreadable."** True for line art, text and pixel art at the default size, from the conversion (causes 2, 3, 7). But your own picture, at the size you applied (the whole free space), is readable in the file. What you saw in the panel was mostly the display (cause 1), plus the luminance cut of a colour picture (cause 4).
- **The stage order.** The code clears the corridors before the corner repairs, not after, and has a stage your list does not name: holes for the solid-metal rule (sky130A, and in principle gf180mcuD). Resizing is not a separate stage before the cut. The picture is resampled to grey squares and then cut, in one pass, from the original each time.
- **The reference** is as you describe: 330 × 105 squares of 0.28 µm on met1 and met2, pixel art. It also has logic (a ROM) and turns off LVS and DRC in its harden, with 50 µm halos and fill-blocking layers. So it is not a like-for-like comparison: its square and layer are possible because of those choices, and its crispness comes mostly from being drawn at the target grid.
- **ADR 0013 against what was measured:**
  - "KLayout's sharp picture follows 150 ms after the keys stop": measured 2.2–4.6 s in the pseudo-terminal (bug 3).
  - "One code path for preview and file … the squares the panel draws are the squares written": true of the geometry, but the two previews look very different, and neither looks like the file.
