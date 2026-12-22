// Small image toolkit. A "gray" image is { data: Uint8Array, w, h }.

export function toGray(rgba, w, h) {
  const data = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { data, w, h };
}

/** Ink = clearly darker than the paper around it. Copes with shadows across the page. */
export function binarize({ data, w, h }, win = Math.max(12, Math.round(Math.max(w, h) / 60)), k = 0.1) {
  const W = w + 1;
  const sum = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - win), y1 = Math.min(h, y + win + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - win), x1 = Math.min(w, x + win + 1);
      const mean = (sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
      if (data[y * w + x] < mean * (1 - k) - 4) out[y * w + x] = 1;
    }
  }
  return out;
}

/** 8-connected components of a 0/1 mask. */
export function components(mask, w, h) {
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const list = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s]) continue;
    const id = list.length + 1;
    const c = { id, area: 0, x0: w, y0: h, x1: 0, y1: 0, sx: 0, sy: 0 };
    let n = 0;
    stack[n++] = s;
    label[s] = id;
    while (n) {
      const p = stack[--n], x = p % w, y = (p / w) | 0;
      c.area++; c.sx += x; c.sy += y;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] && !label[q]) { label[q] = id; stack[n++] = q; }
        }
      }
    }
    list.push(c);
  }
  return { label, list };
}

/** 3x3 perspective matrix taking the four `from` points to the four `to` points. */
export function homography(from, to) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [...A.map((r, i) => r[8] / r[i]), 1];
}

/** Size of the flattened sheet for these corners (top-left, clockwise). */
export function flatSize(q, max = 2600) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let w = Math.max(d(q[0], q[1]), d(q[3], q[2])), h = Math.max(d(q[1], q[2]), d(q[0], q[3]));
  const s = Math.min(1, max / Math.max(w, h));
  return [Math.max(8, Math.round(w * s)), Math.max(8, Math.round(h * s))];
}

/** Flatten a photographed sheet. Works on RGBA and returns RGBA. */
export function flatten(rgba, w, h, corners, max) {
  const [W, H] = flatSize(corners, max);
  const m = homography([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], corners);
  if (!m) return null;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0, o = 0; y < H; y++) {
    for (let x = 0; x < W; x++, o += 4) {
      const d = m[6] * x + m[7] * y + 1;
      const u = (m[0] * x + m[1] * y + m[2]) / d, v = (m[3] * x + m[4] * y + m[5]) / d;
      const x0 = Math.min(w - 2, Math.max(0, Math.floor(u))), y0 = Math.min(h - 2, Math.max(0, Math.floor(v)));
      const fx = Math.min(1, Math.max(0, u - x0)), fy = Math.min(1, Math.max(0, v - y0));
      const a = (y0 * w + x0) * 4, b = a + w * 4;
      const wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
      for (let c = 0; c < 3; c++) {
        out[o + c] = rgba[a + c] * wa + rgba[a + 4 + c] * wb + rgba[b + c] * wc + rgba[b + 4 + c] * wd;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, w: W, h: H };
}

export function rotate90(rgba, w, h) {
  const src = new Uint32Array(rgba.buffer, rgba.byteOffset, w * h);
  const dst = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dst[x * h + (h - 1 - y)] = src[y * w + x];
  return { data: new Uint8ClampedArray(dst.buffer), w: h, h: w };
}

/** Even out shadows so the paper is white all over. Changes the pixels in place. */
export function whiten({ data, w, h }) {
  const B = Math.max(16, Math.round(Math.max(w, h) / 48));
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  let bg = new Float32Array(gw * gh * 3);
  for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) for (let c = 0; c < 3; c++) {
    const hist = new Uint32Array(256);
    let n = 0;
    for (let y = by * B; y < Math.min(h, (by + 1) * B); y += 2) for (let x = bx * B; x < Math.min(w, (bx + 1) * B); x += 2) { hist[data[(y * w + x) * 4 + c]]++; n++; }
    let v = 255;
    for (let s = 0; v > 0; v--) { s += hist[v]; if (s >= n * 0.3) break; }  // paper is brighter than ink
    bg[(by * gw + bx) * 3 + c] = Math.max(40, v);
  }
  // A block full of ink borrows its paper colour from the blocks around it.
  const smooth = new Float32Array(bg.length);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) for (let c = 0; c < 3; c++) {
    const near = [];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const X = x + i, Y = y + j;
      if (X >= 0 && Y >= 0 && X < gw && Y < gh) near.push(bg[(Y * gw + X) * 3 + c]);
    }
    near.sort((a, b) => a - b);
    smooth[(y * gw + x) * 3 + c] = near[Math.floor(near.length * 0.6)];
  }
  bg = smooth;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / B - 0.5)), y0 = Math.min(gh - 1, gy | 0), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / B - 0.5)), x0 = Math.min(gw - 1, gx | 0), x1 = Math.min(gw - 1, x0 + 1), fx = gx - x0;
      for (let c = 0; c < 3; c++) {
        const a = bg[(y0 * gw + x0) * 3 + c] * (1 - fx) + bg[(y0 * gw + x1) * 3 + c] * fx;
        const b = bg[(y1 * gw + x0) * 3 + c] * (1 - fx) + bg[(y1 * gw + x1) * 3 + c] * fx;
        data[(y * w + x) * 4 + c] = data[(y * w + x) * 4 + c] / (a * (1 - fy) + b * fy) * 248;
      }
    }
  }
}
