// Cuts each box out of the flattened sheet and works out what in it is ink.
import { components } from './image.js';
import { crossing } from './grid.js';

/** Corner points of every box: pts[r][c]. */
export function crossings(lines, w, h) {
  return lines.rows.map((r) => lines.cols.map((c) => crossing(r, c, w, h)));
}

function cutBox(gray, a, b, c, d) {
  const w = Math.max(6, Math.round((b[0] - a[0] + c[0] - d[0]) / 2));
  const h = Math.max(6, Math.round((d[1] - a[1] + c[1] - b[1]) / 2));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const lx = a[0] + (d[0] - a[0]) * v, ly = a[1] + (d[1] - a[1]) * v;
    const rx = b[0] + (c[0] - b[0]) * v, ry = b[1] + (c[1] - b[1]) * v;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const px = Math.min(gray.w - 2, Math.max(0, lx + (rx - lx) * u));
      const py = Math.min(gray.h - 2, Math.max(0, ly + (ry - ly) * u));
      const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0, p = y0 * gray.w + x0;
      out[y * w + x] =
        (gray.data[p] * (1 - fx) + gray.data[p + 1] * fx) * (1 - fy) +
        (gray.data[p + gray.w] * (1 - fx) + gray.data[p + gray.w + 1] * fx) * fy;
    }
  }
  return { data: out, w, h };
}

/** Separate the writing in a box from paper, ruled lines and specks. */
export function findInk(box) {
  const { data, w, h } = box;
  const mx = Math.max(2, Math.round(w * 0.1)), my = Math.max(2, Math.round(h * 0.1));
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = my; y < h - my; y++) for (let x = mx; x < w - mx; x++) { hist[data[y * w + x]]++; n++; }
  const pct = (q) => { let s = 0; for (let v = 0; v < 256; v++) { s += hist[v]; if (s >= n * q) return v; } return 255; };
  const paper = pct(0.7), dark = pct(0.005);
  const cut = paper - Math.max(28, (paper - dark) * 0.38);  // paler than this is paper grain or show-through
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i] < cut ? 1 : 0;

  // Rub out what is left of the ruled lines around the edge.
  const side = (len, depth, at) => {
    const lim = Math.max(3, Math.round(depth * 0.16));
    let last = -1;
    for (let d = 0; d < lim; d++) {
      let on = 0;
      for (let i = 0; i < len; i++) on += mask[at(i, d)];
      if (on > len * 0.4) last = d;
    }
    for (let d = 0; d <= last; d++) for (let i = 0; i < len; i++) mask[at(i, d)] = 0;
  };
  side(w, h, (i, d) => d * w + i);
  side(w, h, (i, d) => (h - 1 - d) * w + i);
  side(h, w, (i, d) => i * w + d);
  side(h, w, (i, d) => i * w + w - 1 - d);

  const { label, list } = components(mask, w, h);
  const small = Math.min(w, h);
  const keep = list.filter((c) => {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    const cx = c.sx / c.area / w, cy = c.sy / c.area / h;
    if (c.area < Math.max(4, w * h * 0.0015)) return false;
    // Strokes leaking in from the box next door hug one edge.
    const touches = c.x0 <= 1 || c.y0 <= 1 || c.x1 >= w - 2 || c.y1 >= h - 2;
    const hug = cx < 0.13 || cx > 0.87 || cy < 0.13 || cy > 0.87;
    if (hug && (touches || Math.max(bw, bh) < small * 0.3)) return false;
    return true;
  });
  const ids = new Set(keep.map((c) => c.id));
  let area = 0;
  for (let i = 0; i < mask.length; i++) { mask[i] = ids.has(label[i]) ? 1 : 0; area += mask[i]; }
  const big = keep.reduce((m, c) => Math.max(m, c.x1 - c.x0 + 1, c.y1 - c.y0 + 1), 0);
  return { mask, label, parts: keep, paper, dark, area, blank: big < small * 0.12 };
}

const union = (cs) => ({
  x0: Math.min(...cs.map((c) => c.x0)), y0: Math.min(...cs.map((c) => c.y0)),
  x1: Math.max(...cs.map((c) => c.x1)), y1: Math.max(...cs.map((c) => c.y1)),
  ids: cs.flatMap((c) => c.ids ?? [c.id]),
});

/** Split a written number into digits: strokes that sit above one another belong together. */
export function splitDigits(parts) {
  const groups = [];
  for (const c of [...parts].sort((a, b) => a.x0 - b.x0)) {
    const g = groups.at(-1);
    const over = g ? Math.min(g.x1, c.x1) - Math.max(g.x0, c.x0) + 1 : 0;
    if (g && over > 0.45 * Math.min(g.x1 - g.x0 + 1, c.x1 - c.x0 + 1)) groups[groups.length - 1] = union([g, c]);
    else groups.push(union([c]));
  }
  return groups;
}

/**
 * Read one box. Returns the pieces of writing in it, left to right:
 * one piece for a mark, one per digit for a number, none if it is empty.
 */
export function readBox(gray, pts, r, c, kind) {
  const box = cutBox(gray, pts[r][c], pts[r][c + 1], pts[r + 1][c + 1], pts[r + 1][c]);
  const ink = findInk(box);
  const pieces = ink.blank ? [] : kind === 'number' ? splitDigits(ink.parts) : [union(ink.parts)];
  return { box, ink, pieces };
}
