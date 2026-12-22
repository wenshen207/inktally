// Describes the shape of a piece of writing as numbers, so that marks that look
// alike end up close together. No trained model: it works for any script,
// symbol or code, because it only ever compares marks on the same sheet.

const N = 32, PAD = 3, CELLS = 6, BINS = 8;
export const DIMS = CELLS * CELLS * BINS + 64 + 3;

export function describe(box, ink, piece) {
  const { data, w } = box;
  const bw = piece.x1 - piece.x0 + 1, bh = piece.y1 - piece.y0 + 1;
  const ids = new Set(piece.ids);
  const range = Math.max(20, ink.paper - ink.dark);
  const dark = (x, y) => {
    if (x < piece.x0 || y < piece.y0 || x > piece.x1 || y > piece.y1) return 0;
    const p = y * w + x;
    return ids.has(ink.label[p]) && ink.mask[p] ? Math.min(1, (ink.paper - data[p]) / range + 0.25) : 0;
  };
  // Fit into a square, keeping proportions. Area-average so thin strokes survive.
  const s = Math.max(bw, bh) / (N - 2 * PAD);
  const ox = (N - bw / s) / 2, oy = (N - bh / s) / 2;
  const img = new Float32Array(N * N);
  const step = Math.max(1, Math.ceil(s * 1.5));
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let v = 0;
      for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) {
        v += dark(Math.floor(piece.x0 + (x - ox + (i + 0.5) / step) * s), Math.floor(piece.y0 + (y - oy + (j + 0.5) / step) * s));
      }
      img[y * N + x] = v / (step * step);
    }
  }
  const soft = blur(blur(img));
  const f = new Float32Array(DIMS);

  // Which way strokes run, in each part of the square.
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      const p = y * N + x;
      const gx = soft[p + 1] - soft[p - 1], gy = soft[p + N] - soft[p - N];
      const m = Math.hypot(gx, gy);
      if (m < 0.01) continue;
      const a = ((Math.atan2(gy, gx) / (2 * Math.PI) + 1) * BINS) % BINS;
      const b0 = Math.floor(a), fb = a - b0;
      const cx = (x + 0.5) / N * CELLS - 0.5, cy = (y + 0.5) / N * CELLS - 0.5;
      const x0 = Math.floor(cx), y0 = Math.floor(cy), fx = cx - x0, fy = cy - y0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const X = x0 + i, Y = y0 + j;
        if (X < 0 || Y < 0 || X >= CELLS || Y >= CELLS) continue;
        const v = m * (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
        const o = (Y * CELLS + X) * BINS;
        f[o + b0 % BINS] += v * (1 - fb);
        f[o + (b0 + 1) % BINS] += v * fb;
      }
    }
  }
  const H = CELLS * CELLS * BINS;
  normalise(f, 0, H, 1);
  // Where the ink is.
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) f[H + (y >> 2) * 8 + (x >> 2)] += soft[y * N + x];
  normalise(f, H, H + 64, 0.4);
  // Proportions, and size compared with the box.
  f[H + 64] = 0.22 * Math.log(bw / bh);
  f[H + 65] = 0.35 * Math.min(1, bh / box.h);
  f[H + 66] = 0.15 * Math.min(1.5, bw / box.h);
  return f;
}

function blur(a) {
  const t = new Float32Array(N * N), o = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const p = y * N + x;
    t[p] = (a[p] * 2 + (x ? a[p - 1] : 0) + (x < N - 1 ? a[p + 1] : 0)) / 4;
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const p = y * N + x;
    o[p] = (t[p] * 2 + (y ? t[p - N] : 0) + (y < N - 1 ? t[p + N] : 0)) / 4;
  }
  return o;
}

function normalise(f, a, b, weight) {
  let s = 0;
  for (let i = a; i < b; i++) s += f[i];
  if (s) for (let i = a; i < b; i++) f[i] = Math.sqrt(f[i] / s) * weight;
}

export function distance(a, b) {
  let s = 0;
  for (let i = 0; i < DIMS; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
