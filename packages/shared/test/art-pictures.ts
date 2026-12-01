// Pictures drawn for the art tests (ADR 0013): no file from elsewhere.
import type { Raster } from "../src/index.js";

/**
 * A coloured drawing with dark outlines, as the owner's picture is: a blue face with a dark
 * outline, dark hair, a yellow body and an orange shawl, on white.
 */
export function illustration(w = 300, h = 300): Raster {
  const rgba = new Uint8Array(w * h * 4);
  const set = (x: number, y: number, c: readonly number[]) =>
    rgba.set([c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, 255], (y * w + x) * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const fx = (x - w / 2) / (w / 2);
      const fy = (y - h * 0.35) / (h / 2);
      const face = Math.hypot(fx, fy);
      const body = Math.hypot(fx * 0.8, (y - h * 0.8) / (h / 3));
      let c: readonly number[] = [255, 255, 255];
      // Gently shaded fills, as a drawn illustration has: many colours, flat between neighbours.
      const g = Math.floor((y * 24) / h);
      if (body < 1) c = x < w * 0.45 ? [240, 200 - g, 40 + g] : [240, 120 + g, 30];
      if (body >= 1 && body < 1.1) c = [40, 30, 30];
      if (face < 0.55) c = [120 + g, 140, 230 - g];
      if (face >= 0.55 && face < 0.64) c = [30, 30, 40];
      if (face < 0.7 && fy < -0.3) c = [25, 20, 20];
      if (Math.hypot(fx + 0.2, fy + 0.05) < 0.06 || Math.hypot(fx - 0.2, fy + 0.05) < 0.06)
        c = [20, 20, 20];
      set(x, y, c);
    }
  return { width: w, height: h, rgba };
}
