// Makes the small table that plays on the start page, cut from the attendance sample:
//   node scripts/make_demo.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { toGray, flatten, whiten } from '../src/core/image.js';
import { findTable, findLines } from '../src/core/grid.js';
import { crossings } from '../src/core/cells.js';

const ROWS = 6, DAYS = 7, H = 60, NAME = 230, DAY = 72, INSET = 4;
const truth = JSON.parse(readFileSync('samples/attendance.json'));
const img = jpeg.decode(readFileSync('samples/attendance.jpg'), { useTArray: true });
const flat = flatten(img.data, img.width, img.height, findTable(toGray(img.data, img.width, img.height)).corners);
whiten(flat);
const pts = crossings(findLines(toGray(flat.data, flat.w, flat.h)), flat.w, flat.h);

const W = NAME + DAYS * DAY, out = new Uint8Array(W * H * ROWS * 4).fill(255);
for (let r = 0; r < ROWS; r++) for (let c = 0; c <= DAYS; c++) {
  // Column 0 on the sheet is the row number, so names are in 1. The table's own lines are drawn by the page.
  const [a, b, d, e] = [pts[r + 1][c + 1], pts[r + 1][c + 2], pts[r + 2][c + 2], pts[r + 2][c + 1]];
  const w = c ? DAY : NAME, x0 = c ? NAME + (c - 1) * DAY : 0;
  const bw = (b[0] - a[0] + d[0] - e[0]) / 2 - 2 * INSET, bh = (e[1] - a[1] + d[1] - b[1]) / 2 - 2 * INSET;
  const s = Math.min(w / bw, H / bh), ox = c ? (w - bw * s) / 2 : 0, oy = (H - bh * s) / 2;  // keep proportions
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
    const u = (x - ox) / s / (bw + 2 * INSET) + INSET / (bw + 2 * INSET), v = (y - oy) / s / (bh + 2 * INSET) + INSET / (bh + 2 * INSET);
    if (x < ox || y < oy || x >= ox + bw * s || y >= oy + bh * s) continue;
    const at = (i) => (a[i] * (1 - u) + b[i] * u) * (1 - v) + (e[i] * (1 - u) + d[i] * u) * v;
    const px = at(0), py = at(1), X = px | 0, Y = py | 0, fx = px - X, fy = py - Y;
    for (let k = 0; k < 3; k++) {
      const g = (i, j) => flat.data[((Y + j) * flat.w + X + i) * 4 + k];
      const ink = (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy;
      out[((r * H + y) * W + x0 + x) * 4 + k] = Math.min(255, Math.max(0, (ink - 20) * 255 / 205));  // paper to plain white
    }
  }
}
writeFileSync('samples/demo-table.jpg', jpeg.encode({ data: out, width: W, height: H * ROWS }, 82).data);
writeFileSync('samples/demo-table.json', JSON.stringify({ name: NAME, day: DAY, row: H, marks: truth.values.slice(0, ROWS).map((r) => r.slice(2, 2 + DAYS)) }));
console.log(`samples/demo-table.jpg  ${W} x ${H * ROWS}`);
