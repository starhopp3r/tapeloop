// The pictures /chip-art has in the terminal (ADR 0013 and ADR 0012, Amendments, 2026-12-02).
//
// Every picture the panel sends is kept in the terminal under a key that says what it shows (the
// step, the settings it depends on, its size), so going back to a step, or choosing a style again,
// shows it again as text only: the placeholder cells name an image the terminal already has, and no
// picture is sent. The least recently used are deleted beyond a budget. The art layer (Place and
// Apply) is a picture of its own, placed relative to the background's placeholder cells; moving the
// art sends only its new placement.
import {
  deleteImage,
  deletePlacement,
  newImageId,
  placeholderRow,
  placeRelative,
  transmitOnly,
  transmitPng,
} from "@tapeloop/shared";

/** Every picture's virtual placement id: one per image. */
export const VIRTUAL_PLACEMENT = 1;
/** The art layer's placement id. */
const LAYER_PLACEMENT = 7;

export interface Held {
  key: string;
  id: number;
  /** Cells it is placed on (virtual placements); 0 for the art layer. */
  columns: number;
  rows: number;
  width: number;
  height: number;
  /** The PNG as sent, for saving what is on screen. */
  png: Uint8Array;
  /** Where a layer sits in its region (pixels), and what it was drawn for. */
  x?: number;
  y?: number;
  used: number;
}

export interface StoreBudget {
  images: number;
  /** Decoded pixels the terminal keeps for them (width × height). */
  pixels: number;
}

export class PictureStore {
  private held = new Map<string, Held>();
  private tick = 0;
  /** The art layer's current placement: on which image, at what. */
  private placed: { layer: number; parent: number; at: string } | undefined;
  /** Every id this store has sent and not deleted (freed when the panel closes). */
  readonly ids = new Set<number>();

  private readonly write: (data: string) => void;
  private readonly budget: StoreBudget;

  /** Pictures sent ahead of time, written a slice at a time so keys are answered meanwhile. */
  private queue: string[] = [];
  private sending: string | undefined;
  private pumping = false;
  /** Commands waiting for a picture being sent ahead to finish (the protocol forbids interleaving). */
  private after: string[] = [];

  constructor(
    write: (data: string) => void,
    budget: StoreBudget = { images: 24, pixels: 48_000_000 },
  ) {
    this.write = (data: string) => {
      // A picture being sent in slices must end before any other graphics command starts.
      if (this.sending !== undefined || this.queue.length > 0) this.after.push(data);
      else write(data);
    };
    this.raw = write;
    this.budget = budget;
  }

  private readonly raw: (data: string) => void;

  /** Wraps the writes of pictures sent ahead (the timing switch counts them apart). */
  aheadWrap: (fn: () => void) => void = (fn) => fn();

  /** Bytes of each slice of a picture sent ahead. */
  static SLICE = 256 * 1024;

  /** Writes a whole transmission later, a slice at a time between events. */
  private later(data: string): void {
    this.queue.push(data);
    if (!this.pumping) this.pump();
  }

  private pump(): void {
    this.pumping = true;
    setImmediate(() => {
      if (this.sending === undefined) this.sending = this.queue.shift();
      if (this.sending === undefined) {
        this.pumping = false;
        const waiting = this.after;
        this.after = [];
        for (const d of waiting) this.raw(d);
        return;
      }
      // A slice ends at the end of an escape sequence, never inside one.
      let cut = Math.min(this.sending.length, PictureStore.SLICE);
      if (cut < this.sending.length) {
        const end = this.sending.indexOf("\x1b\\", cut);
        cut = end < 0 ? this.sending.length : end + 2;
      }
      const slice = this.sending.slice(0, cut);
      this.aheadWrap(() => this.raw(slice));
      this.sending = cut >= this.sending.length ? undefined : this.sending.slice(cut);
      if (this.sending === undefined && this.queue.length === 0) {
        const waiting = this.after;
        this.after = [];
        for (const d of waiting) this.raw(d);
      }
      this.pump();
    });
  }

  /** True while a picture sent ahead is still being written. */
  get sendingAhead(): boolean {
    return this.sending !== undefined || this.queue.length > 0;
  }

  get(key: string): Held | undefined {
    const h = this.held.get(key);
    if (h) h.used = ++this.tick;
    return h;
  }

  has(key: string): boolean {
    return this.held.has(key);
  }

  /**
   * Sends a picture with a virtual placement of `columns` × `rows` cells; `ahead`: written a slice
   * at a time (a picture for a step not shown yet).
   */
  put(
    key: string,
    png: Uint8Array,
    columns: number,
    rows: number,
    size: { width: number; height: number },
    keep: readonly string[] = [],
    ahead = false,
  ): Held {
    const old = this.held.get(key);
    if (old && old.columns === columns && old.rows === rows) {
      old.used = ++this.tick;
      return old;
    }
    if (old) this.drop(old);
    const id = newImageId();
    const data = transmitPng(
      Buffer.from(png).toString("base64"),
      id,
      columns,
      rows,
      VIRTUAL_PLACEMENT,
    );
    if (ahead) this.later(data);
    else this.write(data);
    const h: Held = { key, id, columns, rows, ...size, png, used: ++this.tick };
    this.held.set(key, h);
    this.ids.add(id);
    this.evict([key, ...keep]);
    return h;
  }

  /** Sends the art layer's picture (no placement yet). */
  putLayer(
    key: string,
    png: Uint8Array,
    size: { width: number; height: number; x: number; y: number },
    keep: readonly string[] = [],
    ahead = false,
  ): Held {
    const old = this.held.get(key);
    if (old) {
      old.used = ++this.tick;
      return old;
    }
    const id = newImageId();
    const data = transmitOnly(Buffer.from(png).toString("base64"), id);
    if (ahead) this.later(data);
    else this.write(data);
    const h: Held = { key, id, columns: 0, rows: 0, ...size, png, used: ++this.tick };
    this.held.set(key, h);
    this.ids.add(id);
    this.evict([key, ...keep]);
    return h;
  }

  /**
   * Places the art layer over a background's placeholder cells: its top-left pixel at (`px`, `py`)
   * from the area's top-left, cropped to the area. Sends nothing when it is already there.
   */
  placeLayer(
    layer: Held,
    parent: Held,
    px: number,
    py: number,
    area: { width: number; height: number },
    cell: { widthPx: number; heightPx: number },
  ): boolean {
    const cw = Math.max(1, Math.round(cell.widthPx));
    const ch = Math.max(1, Math.round(cell.heightPx));
    const x0 = Math.max(0, px);
    const y0 = Math.max(0, py);
    const x1 = Math.min(area.width, px + layer.width);
    const y1 = Math.min(area.height, py + layer.height);
    if (x1 <= x0 || y1 <= y0) {
      this.hideLayer();
      return true;
    }
    const source = { x: x0 - px, y: y0 - py, width: x1 - x0, height: y1 - y0 };
    const columns = Math.floor(x0 / cw);
    const rows = Math.floor(y0 / ch);
    const at = JSON.stringify([
      parent.id,
      columns,
      rows,
      x0 - columns * cw,
      y0 - rows * ch,
      source,
    ]);
    if (this.placed && this.placed.layer === layer.id && this.placed.at === at) return false;
    // A new layer picture replaces the old placement; the old picture's own placement goes with it.
    if (this.placed && this.placed.layer !== layer.id)
      this.write(deletePlacement(this.placed.layer, LAYER_PLACEMENT));
    this.write(
      placeRelative({
        id: layer.id,
        placement: LAYER_PLACEMENT,
        parent: parent.id,
        parentPlacement: VIRTUAL_PLACEMENT,
        columns,
        rows,
        x: x0 - columns * cw,
        y: y0 - rows * ch,
        source,
      }),
    );
    layer.used = ++this.tick;
    this.placed = { layer: layer.id, parent: parent.id, at };
    return true;
  }

  /** Takes the art layer off the screen (its picture is kept). */
  hideLayer(): void {
    if (!this.placed) return;
    this.write(deletePlacement(this.placed.layer, LAYER_PLACEMENT));
    this.placed = undefined;
  }

  get layerShown(): boolean {
    return this.placed !== undefined;
  }

  /** Deletes every picture: the panel is closing. */
  clear(): void {
    // Whatever is still being sent ahead goes first, so the deletions find every picture.
    if (this.sending !== undefined) this.raw(this.sending);
    for (const q of this.queue) this.raw(q);
    for (const d of this.after) this.raw(d);
    this.sending = undefined;
    this.queue = [];
    this.after = [];
    this.placed = undefined;
    const all = [...this.ids];
    this.held.clear();
    this.ids.clear();
    if (all.length > 0) this.write(all.map(deleteImage).join(""));
  }

  private drop(h: Held): void {
    this.held.delete(h.key);
    this.ids.delete(h.id);
    if (this.placed?.layer === h.id || this.placed?.parent === h.id) this.placed = undefined;
    this.write(deleteImage(h.id));
  }

  /** Deletes the least recently used beyond the budget, never one in `keep`. */
  private evict(keep: readonly string[]): void {
    const sum = () => [...this.held.values()].reduce((n, h) => n + h.width * h.height, 0);
    const sorted = () =>
      [...this.held.values()].filter((h) => !keep.includes(h.key)).sort((a, b) => a.used - b.used);
    while (this.held.size > this.budget.images || sum() > this.budget.pixels) {
      const victim = sorted()[0];
      if (!victim) break;
      this.drop(victim);
    }
  }
}

/** A part of an area row: placeholder cells of a picture, or text on a colour. */
export type Segment =
  | { kind: "picture"; held: Held; row: number; columns: number }
  | { kind: "text"; text: string; columns: number };

/** One row of placeholder cells for a picture's row (its first `columns` cells). */
export function pictureRow(held: Held, row: number, columns: number): string {
  if (columns <= 0 || row < 0 || row >= held.rows) return " ".repeat(Math.max(0, columns));
  const c = Math.min(columns, held.columns);
  const line = placeholderRow(held.id, c, row);
  return c < columns ? line + " ".repeat(columns - c) : line;
}
