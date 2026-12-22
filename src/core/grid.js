// Finds the table and its ruled lines.
// A line is an array of positions sampled at KNOTS evenly spaced points, so a
// line on bent paper can bend too.
import { binarize, components } from './image.js';

export const KNOTS = 17;

const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
};
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/** Typical number of times a straight cut through a shape crosses it, the lower of across and down. */
function ruled(label, w, c) {
  const across = [], down = [];
  for (let i = 1; i < 10; i++) {
    const y = Math.round(c.y0 + ((c.y1 - c.y0) * i) / 10), x = Math.round(c.x0 + ((c.x1 - c.x0) * i) / 10);
    let n = 0, m = 0;
    for (let k = c.x0; k <= c.x1; k++) if (label[y * w + k] === c.id && (k === c.x0 || label[y * w + k - 1] !== c.id)) n++;
    for (let k = c.y0; k <= c.y1; k++) if (label[k * w + x] === c.id && (k === c.y0 || label[(k - 1) * w + x] !== c.id)) m++;
    across.push(n); down.push(m);
  }
  return Math.min(median(across), median(down));
}

/** Corners of the biggest ruled table in a photo: top-left, then clockwise. */
export function findTable(gray) {
  const { w, h } = gray;
  const full = [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]];
  const { label, list } = components(binarize(gray), w, h);
  let best = null, score = w * h * 0.02;
  for (const c of list) {
    const bw = c.x1 - c.x0, bh = c.y1 - c.y0;
    // Table lines cover a lot of ground with little ink. A shadow or a desk is solid.
    if (bw * bh <= score || c.area > bw * bh * 0.5) continue;
    // The edge of the paper is one big outline. A table has lines inside it too.
    if (ruled(label, w, c) < 4) continue;
    best = c; score = bw * bh;
  }
  if (!best || score < w * h * 0.1) return { corners: full, found: false };
  const ext = [Infinity, -Infinity, -Infinity, Infinity];
  const q = [null, null, null, null];
  for (let y = best.y0; y <= best.y1; y++) {
    for (let x = best.x0; x <= best.x1; x++) {
      if (label[y * w + x] !== best.id) continue;
      const s = x + y, d = x - y;
      if (s < ext[0]) { ext[0] = s; q[0] = [x, y]; }
      if (d > ext[1]) { ext[1] = d; q[1] = [x, y]; }
      if (s > ext[2]) { ext[2] = s; q[2] = [x, y]; }
      if (d < ext[3]) { ext[3] = d; q[3] = [x, y]; }
    }
  }
  // Leave a small margin so the outer lines stay in the picture.
  const cx = mean(q.map((p) => p[0])), cy = mean(q.map((p) => p[1]));
  const pad = Math.max(w, h) * 0.008;
  const corners = q.map(([x, y]) => [
    Math.min(w - 1, Math.max(0, x + Math.sign(x - cx) * pad)),
    Math.min(h - 1, Math.max(0, y + Math.sign(y - cy) * pad)),
  ]);
  return { corners, found: true };
}

const transpose = (m, w, h) => {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = m[y * w + x];
  return o;
};

/** Lines running left to right in a 0/1 mask, as arrays of y positions. */
function trackLines(mask, w, h) {
  // Thicken by one pixel so a slightly sloping thin line still reads as one long run.
  const fat = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (mask[p] || (y && mask[p - w]) || (y < h - 1 && mask[p + w])) fat[p] = 1;
    }
  }
  const minRun = Math.max(24, w / 40);
  const long = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let start = -1, gap = 0;
    for (let x = 0; x <= w; x++) {
      const on = x < w && fat[y * w + x];
      if (on) { if (start < 0) start = x; gap = 0; }
      else if (start >= 0 && (++gap > 3 || x === w)) {
        const end = x - gap + 1;
        if (end - start >= minRun) long.fill(1, y * w + start, y * w + end);
        start = -1; gap = 0;
      }
    }
  }
  // Peaks of line-ness in each vertical strip.
  const strips = [];
  for (let s = 0; s < KNOTS; s++) {
    const c = (s / (KNOTS - 1)) * (w - 1), half = w / (KNOTS - 1) / 2;
    const x0 = Math.max(0, Math.round(c - half)), x1 = Math.min(w, Math.round(c + half));
    const prof = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      let n = 0;
      for (let x = x0; x < x1; x++) n += long[y * w + x];
      prof[y] = n / (x1 - x0);
    }
    const peaks = [];
    for (let y = 0; y < h; y++) {
      if (prof[y] < 0.35) continue;
      let y1 = y, sw = 0, sy = 0, top = 0;
      // A sloping line can show up as two peaks a pixel or two apart: read on over small dips.
      for (let dip = 0; y1 < h && dip < 4; y1++) {
        if (prof[y1] < 0.35) { dip++; continue; }
        dip = 0;
        sw += prof[y1]; sy += prof[y1] * y1; top = Math.max(top, prof[y1]);
      }
      if (y1 - y < h * 0.03 + 6) peaks.push({ y: sy / sw, cover: Math.min(1, top), used: false });
      y = y1;
    }
    strips.push(peaks);
  }
  // Follow every peak left and right as far as it goes, then keep the most complete lines.
  // A stray pen stroke cannot steal part of a real line this way.
  const tol = Math.max(5, h * 0.006);
  const tracks = [];
  strips.forEach((peaks, s0) => peaks.forEach((p0) => {
    const hits = new Array(KNOTS).fill(null);
    hits[s0] = p0;
    for (const dir of [1, -1]) {
      let y = p0.y, slope = 0, miss = 0;
      for (let s = s0 + dir; s >= 0 && s < KNOTS; s += dir) {
        let best = null, bd = tol * (1 + miss * 0.4);
        for (const p of strips[s]) {
          const d = Math.abs(p.y - (y + slope));
          if (d < bd) { bd = d; best = p; }
        }
        if (best) { slope = slope * 0.5 + (best.y - y) * 0.5 / (miss + 1); y = best.y; hits[s] = best; miss = 0; }
        else { y += slope; miss++; }
      }
    }
    tracks.push({ hits, cover: hits.reduce((n, p) => n + (p ? p.cover : 0), 0) / KNOTS });
  }));
  tracks.sort((a, b) => b.cover - a.cover);
  const lines = [];
  for (const { hits, cover } of tracks) {
    const seen = hits.filter(Boolean);
    if (seen.filter((p) => p.used).length > seen.length * 0.3) continue;
    for (const p of seen) p.used = true;
    const line = hits.map((p) => (p ? p.y : null));
    line.cover = cover;
    lines.push(line);
  }
  // Tall letters stacked in a column can look like a line, but a patchy one.
  const typical = median(lines.map((l) => l.cover).filter((v) => v > 0.45));
  const good = lines.filter((l) => l.cover >= Math.max(0.4, typical * 0.65));
  if (!good.length) return [];
  // Fill gaps by copying the shape of the nearest line that is complete there.
  const mid = (l) => mean(l.filter((v) => v !== null));
  for (const l of good) {
    const known = l.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
    const others = good.filter((o) => o !== l).sort((a, b) => Math.abs(mid(a) - mid(l)) - Math.abs(mid(b) - mid(l)));
    l.fixed = l.map((v, i) => {
      if (v !== null) return v;
      const near = known.reduce((a, b) => (Math.abs(b - i) < Math.abs(a - i) ? b : a));
      const o = others.find((q) => q[i] !== null && q[near] !== null);
      return o ? l[near] + o[i] - o[near] : l[near];
    });
  }
  let out = good.map((l) => l.fixed).sort((a, b) => mean(a) - mean(b));
  // Double-ruled borders count once.
  const gaps = out.slice(1).map((l, i) => mean(l) - mean(out[i]));
  const min = Math.max(6, median(gaps) * 0.3);
  out = out.filter((l, i) => i === 0 || mean(l) - mean(out[i - 1]) >= min);
  return out;
}

/** All ruled lines on a flattened sheet. */
export function findLines(gray) {
  const { w, h } = gray;
  const mask = binarize(gray, Math.max(10, Math.round(Math.max(w, h) / 90)), 0.08);
  return { rows: trackLines(mask, w, h), cols: trackLines(transpose(mask, w, h), h, w) };
}

/** Position of a line at distance t (0..1) along it. */
export function lineAt(line, t) {
  const f = Math.min(KNOTS - 1, Math.max(0, t * (KNOTS - 1)));
  const i = Math.min(KNOTS - 2, Math.floor(f));
  return line[i] + (line[i + 1] - line[i]) * (f - i);
}

/** A new line through a point, bent like its nearest neighbour. */
export function addLine(lines, pos, t) {
  const near = [...lines].sort((a, b) => Math.abs(lineAt(a, t) - pos) - Math.abs(lineAt(b, t) - pos))[0];
  const line = near ? near.map((v) => v + pos - lineAt(near, t)) : new Array(KNOTS).fill(pos);
  return [...lines, line].sort((a, b) => mean(a) - mean(b));
}

/** Where a row line crosses a column line. */
export function crossing(row, col, w, h) {
  let x = mean(col), y = mean(row);
  for (let i = 0; i < 4; i++) { y = lineAt(row, x / (w - 1)); x = lineAt(col, y / (h - 1)); }
  return [x, y];
}
