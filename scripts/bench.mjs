// Measures accuracy on sheets whose right answers are known.
//   python3 scripts/make_samples.py FONT_DIR bench-sheets && npm run bench
import { readdirSync, readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { toGray, flatten, whiten } from '../src/core/image.js';
import { findTable, findLines } from '../src/core/grid.js';
import { crossings, readBox } from '../src/core/cells.js';
import { Session } from '../src/core/session.js';

const dir = process.argv[2] ?? 'bench-sheets';
const only = process.argv[3] ?? '';
const total = { cells: 0, right: 0, wrong: 0, wrongFlagged: 0, answers: 0 };
console.log('sheet'.padEnd(36), 'grid   cells  right   wrong(flagged)  answers typed  taps  ms');
for (const f of readdirSync(dir).filter((f) => f.endsWith('.json') && f.includes(only))) {
  const name = f.slice(0, -5), truth = JSON.parse(readFileSync(`${dir}/${f}`));
  const img = jpeg.decode(readFileSync(`${dir}/${name}.jpg`), { useTArray: true, maxMemoryUsageInMB: 1024 });
  const t0 = performance.now();
  const { corners } = findTable(toGray(img.data, img.width, img.height));
  const flat = flatten(img.data, img.width, img.height, corners);
  whiten(flat);
  const gray = toGray(flat.data, flat.w, flat.h);
  const lines = findLines(gray);
  const rows = lines.rows.length - 1, cols = lines.cols.length - 1;
  if (rows !== truth.rows || cols !== truth.cols) {
    console.log(name.padEnd(36), `WRONG GRID: found ${rows}x${cols}, should be ${truth.rows}x${truth.cols}`);
    continue;
  }
  const pts = crossings(lines, flat.w, flat.h);
  const stock = name.startsWith('stock');
  const from = stock ? 1 : 2, kind = stock ? 'number' : 'mark';
  const boxes = [];
  for (let r = truth.header; r < rows; r++) for (let c = from; c < cols; c++) boxes.push({ r, c, kind, ...readBox(gray, pts, r, c, kind) });
  const s = new Session(boxes);
  const want = (b) => truth.values[b.r - truth.header][b.c];
  // Play the part of a person who gives each pile the answer most of it deserves,
  // and picks out stray marks only when `careful`.
  const careful = process.argv.includes('--careful');
  let answers = 0, taps = 0, pile;
  const right = (u) => (kind === 'mark' ? want(u.box) : u.box.units.length === want(u.box).length ? want(u.box)[u.at] : '?');
  while ((pile = s.nextPile()) && answers < 400) {
    const votes = {};
    for (const u of pile.units) votes[right(u)] = (votes[right(u)] ?? 0) + 1;
    const top = Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
    const strays = careful ? pile.units.filter((u) => right(u) !== top) : [];
    taps += strays.length;
    s.label(pile, top, strays);
    answers++;
  }
  const ms = performance.now() - t0;
  let ok = 0, bad = 0, flagged = 0;
  const doubts = s.doubts();
  for (const b of boxes) {
    if (s.value(b) === want(b)) ok++;
    else { bad++; if (doubts.has(b)) flagged++; else if (process.env.SHOW) console.log('   ', b.r, b.c, want(b), '->', s.value(b)); }
  }
  total.cells += boxes.length; total.right += ok; total.wrong += bad; total.wrongFlagged += flagged; total.answers += answers;
  console.log(name.padEnd(36), `${rows}x${cols}`.padEnd(6), String(boxes.length).padEnd(6), (ok / boxes.length * 100).toFixed(1).padEnd(7),
    `${bad} (${flagged})`.padEnd(15), String(answers).padEnd(14), String(taps).padEnd(5), Math.round(ms), 'doubts', doubts.size);
}
console.log('\nall', total, (total.right / total.cells * 100).toFixed(2) + '%');
