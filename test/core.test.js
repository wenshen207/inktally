import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { toGray, flatten, whiten, rotate90, homography } from '../src/core/image.js';
import { findTable, findLines, addLine, KNOTS } from '../src/core/grid.js';
import { crossings, readBox, splitDigits } from '../src/core/cells.js';
import { cluster } from '../src/core/cluster.js';
import { Session } from '../src/core/session.js';
import { workbook, colName, isNumber, tabNames } from '../src/core/xlsx.js';
import { report, combine, csv } from '../src/core/report.js';
import { pagesFromPdf } from '../src/core/pdf.js';
import { t, many, setLanguage, bestLanguage, LANGUAGES } from '../src/lang.js';
import { encode, decode, isProgress } from '../src/core/progress.js';
import { encodeTemplate, decodeTemplate, isTemplate } from '../src/core/template.js';
import { FileError } from '../src/core/file.js';

const file = (p) => new URL(p, import.meta.url);
function read(name, kind, from) {
  const truth = JSON.parse(readFileSync(file(`../samples/${name}.json`)));
  const img = jpeg.decode(readFileSync(file(`../samples/${name}.jpg`)), { useTArray: true });
  const { corners, found } = findTable(toGray(img.data, img.width, img.height));
  assert.ok(found);
  const flat = flatten(img.data, img.width, img.height, corners);
  whiten(flat);
  const gray = toGray(flat.data, flat.w, flat.h), lines = findLines(gray);
  assert.deepEqual([lines.rows.length - 1, lines.cols.length - 1], [truth.rows, truth.cols]);
  const pts = crossings(lines, flat.w, flat.h), boxes = [];
  for (let r = 1; r < truth.rows; r++) for (let c = from; c < truth.cols; c++) boxes.push({ r, c, kind, ...readBox(gray, pts, r, c, kind) });
  return { boxes, want: (b) => truth.values[b.r - 1][b.c] };
}

test('reads the attendance sample from a handful of answers', () => {
  const { boxes, want } = read('attendance', 'mark', 2);
  const s = new Session(boxes);
  let n = 0;
  for (let p; (p = s.nextPile()); n++) s.label(p, want(p.units[0].box), p.units.filter((u) => want(u.box) !== want(p.units[0].box)));
  assert.ok(n <= 20, `${n} answers for ${boxes.length} boxes`);
  assert.equal(boxes.filter((b) => (s.value(b) ?? '') !== want(b)).length, 0);
});

test('splits numbers into digits', () => {
  const { boxes, want } = read('stock-count', 'number', 1);
  assert.equal(boxes.filter((b) => b.units === undefined && b.pieces.length !== want(b).length).length, 0);
  assert.equal(splitDigits([{ id: 1, x0: 0, x1: 9, y0: 0, y1: 3 }, { id: 2, x0: 1, x1: 8, y0: 5, y1: 20 }, { id: 3, x0: 14, x1: 20, y0: 0, y1: 20 }]).length, 2);
});

test('strays are asked about again, and undo restores everything', () => {
  const { boxes } = read('attendance', 'mark', 2);
  const s = new Session(boxes);
  const p = s.nextPile(), stray = p.units[0];
  s.label(p, '/', [stray]);
  assert.equal(stray.label, null);
  assert.notEqual(stray.hint, '/');
  assert.equal(s.value(p.units[1].box), '/');
  s.undo();
  assert.ok(s.units.every((u) => u.label === null && u.hint === null));
  assert.equal(s.nextPile().units.length, p.units.length);
});

test('answers from one sheet become suggestions on the next', () => {
  const { boxes, want } = read('attendance', 'mark', 2);
  const first = new Session(boxes);
  for (let p; (p = first.nextPile());) first.label(p, want(p.units[0].box));
  const next = new Session(read('attendance', 'mark', 2).boxes, first.examples());
  assert.equal(next.nextPile().hint, '/');
});

test('answers can be put back on the same boxes', () => {
  const { boxes, want } = read('attendance', 'mark', 2);
  const a = new Session(boxes);
  for (let i = 0; i < 3; i++) { const p = a.nextPile(); a.label(p, want(p.units[0].box), p.units.slice(0, 2)); }
  boxes[5].typed = 'typed'; boxes[5].ok = true;
  const saved = JSON.parse(JSON.stringify(a.answers()));
  const again = () => new Session(read('attendance', 'mark', 2).boxes);
  const b = again();
  b.restore(saved);
  assert.deepEqual(b.answers(), saved);
  const pile = (s) => { const p = s.nextPile(); return [p.hint, p.units.map((u) => [u.box.r, u.box.c, u.at])]; };
  assert.deepEqual(pile(b), pile(a), 'the same question comes next');
  // If a box is cut up differently one day, its answer still stands.
  const i = saved.findIndex((x) => x.units.length === 1 && x.value);
  saved[i].units = ['x', 'y'];
  const c = again();
  c.restore(saved);
  assert.equal(c.value(c.boxes[i]), saved[i].value);
});

test('saved work opens again, and a bad file is refused', async () => {
  const line = (v) => Array(KNOTS).fill(v);
  const lines = { rows: [line(0), line(10.123456789), line(20)], cols: [line(0), line(15), line(30)] };
  const pages = [1, 2].map((n) => ({ name: `Page ${n}`, blob: new Blob([new Uint8Array([n, n])]) }));
  const k = { kind: 'mark', label: 'MC', f: Float32Array.from({ length: 355 }, (_, i) => i / 7) };
  const base = { doc: pages, turns: 1, corners: [[0, 0], [1.5, 0], [1, 1], [0, 1]], skipTop: '1', skipEnd: '0', step: 'marks', known: [k] };
  const first = { ...base, name: '陈 "A"', item: pages[0], kinds: ['word', 'mark'], lines,
    flat: { w: 30, h: 20, gray: { data: Uint8Array.from({ length: 600 }, (_, i) => i % 251), w: 30, h: 20 }, jpeg: new Blob(['jpg']) },
    read: { lines, top: 1, end: 0, cols: [{ name: 'Name', kind: 'word', c: 0 }, { name: '1', kind: 'mark', c: 1 }], answers: [{ typed: '', ok: false, value: '', units: [] }, { typed: null, ok: false, value: null, units: [null], not: [['x']] }] } };
  const second = { ...base, name: 'B', item: pages[1], kinds: [], lines: null, flat: null, read: null, step: 'photo' };
  const bytes = async (s, now = 0) => new Uint8Array(await (await encode(s, now)).arrayBuffer());
  const file = await bytes([first, second], 1);
  assert.ok(isProgress(file));
  const { sheets: [a, b], now } = await decode(file);
  assert.equal(now, 1);
  assert.deepEqual([a.name, a.kinds, a.lines, a.read, a.corners, a.turns], [first.name, first.kinds, lines, first.read, first.corners, 1]);
  assert.deepEqual(a.flat.gray, first.flat.gray);
  assert.deepEqual(a.known, [k]);
  assert.ok(a.doc === b.doc && a.item === a.doc[0] && b.item === a.doc[1] && a.known[0] === b.known[0], 'shared things stay shared');
  assert.deepEqual([...new Uint8Array(await b.item.blob.arrayBuffer())], [2, 2]);

  const warn = console.warn; console.warn = () => {};
  const flipped = file.slice(); flipped[file.length >> 1] ^= 255;
  for (const bad of [file.slice(0, -20), flipped, new Uint8Array([1, 2, 3]), new Uint8Array()]) await assert.rejects(decode(bad), FileError);
  for (const wrong of [{ kinds: ['word', 'evil'] }, { corners: [[0, 0]] }, { read: { ...first.read, answers: [] } }, { read: { ...first.read, top: 9 } }, { flat: { ...first.flat, w: 31 } }]) await assert.rejects(bytes([{ ...first, ...wrong }]).then(decode), FileError);
  console.warn = warn;
  const newer = file.slice(); newer['InkTally progress '.length] = 57;
  await assert.rejects(decode(newer), /newer InkTally/);
});

test('a template opens again, and a bad one is refused', async () => {
  const f = Float32Array.from({ length: 355 }, (_, i) => i / 3);
  const made = { name: '出勤 "A"', kinds: ['count', 'word', 'mark', 'skip'], headings: ['No', 'Name', '1', null], top: 1, end: 2, lists: [{ c: 1, values: ['Ann', '', '陈'] }], known: [{ kind: 'mark', label: 'MC', f }] };
  const bytes = async (x) => new Uint8Array(await (await encodeTemplate(x)).arrayBuffer());
  const file = await bytes(made);
  assert.ok(isTemplate(file) && !isProgress(file));
  assert.deepEqual(await decodeTemplate(file), made);
  const warn = console.warn; console.warn = () => {};
  for (const wrong of [{ kinds: ['evil'] }, { headings: ['x'] }, { lists: [{ c: 2, values: ['a'] }] }, { lists: [{ c: 9, values: [] }] }, { top: -1 }]) await assert.rejects(bytes({ ...made, ...wrong }).then(decodeTemplate), FileError);
  await assert.rejects(decodeTemplate(file.slice(0, -9)), FileError);
  await assert.rejects(decode(file), FileError, 'a template is not saved work');
  console.warn = warn;
});

test('names filled in on a guess stay in doubt until checked, even after saving', () => {
  const box = () => ({ r: 0, c: 0, kind: 'word', pieces: [], box: null, ink: null });
  const a = new Session([box(), box()]);
  a.boxes.forEach((b) => { b.typed = 'Ann'; b.guess = true; });
  a.boxes[1].ok = true;
  assert.deepEqual([...a.doubts()], [a.boxes[0]]);
  const b = new Session([box(), box()]);
  b.restore(JSON.parse(JSON.stringify(a.answers())));
  assert.deepEqual([...b.doubts()], [b.boxes[0]]);
});

test('groups by likeness', () => {
  const v = (x) => Object.assign(new Float32Array(355), { 0: x });
  const g = cluster([v(0), v(.1), v(5), v(5.1), v(.05)], .5);
  assert.deepEqual(g, [0, 0, 1, 1, 0]);
  assert.deepEqual(cluster([], 1), []);
});

test('geometry', () => {
  assert.equal(homography([[0, 0], [0, 0], [1, 1], [0, 1]], [[0, 0], [1, 0], [1, 1], [0, 1]]), null);
  const r = rotate90(new Uint8ClampedArray([1, 0, 0, 255, 2, 0, 0, 255]), 2, 1);
  assert.deepEqual([r.w, r.h, r.data[0], r.data[4]], [1, 2, 1, 2]);
  assert.equal(addLine([], 40, .5)[0].length, KNOTS);
});

test('Excel helpers', () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(colName), ['A', 'Z', 'AA', 'ZZ', 'AAA']);
  assert.deepEqual(['0', '12', '-3.5', '007', '1e5', '', '1234567890123456'].map(isNumber), [true, true, true, false, false, false, false]);
  const cols = [{ name: 'Name', kind: 'word' }, { name: '1', kind: 'mark' }, { name: '2', kind: 'mark' }, { name: 'Qty', kind: 'number' }];
  const c = (v, check = false) => ({ v, check });
  const rows = [[c('A & <B>'), c('*'), c('*'), c('12')], [c('C'), c('off'), c('OFF'), c(null, true)]];
  const sheets = report(cols, rows);
  assert.deepEqual(sheets.map((s) => s.name), ['Table', 'Totals', 'Column totals']);
  assert.equal(sheets[1].rows[1][1].f, 'COUNTIF(Table!B2:C2,"=~*")');
  assert.equal(sheets[1].rows[2][2].v, 2, 'counting ignores upper and lower case, as Excel does');
  assert.equal(new DataView(workbook(sheets).buffer).getUint32(0, true), 0x04034b50);
});

test('Excel tab names are always allowed and never repeat', () => {
  assert.deepEqual(tabNames(['Site A', 'site a', 'A/B: [1]?', '', "'x'", 'History', 'Totals'], ['Totals']), ['Site A', 'site a (2)', 'A B 1', 'Sheet', 'x', 'History (2)', 'Totals (2)']);
  const long = tabNames(['x'.repeat(40), 'x'.repeat(40)]);
  assert.deepEqual(long.map((n) => n.length), [31, 31]);
  assert.notEqual(long[0], long[1]);
});

test('several sheets share one file, with totals across them', () => {
  const c = (v, check = false) => ({ v, check });
  const a = { name: "Bob's", cols: [{ name: 'Name', kind: 'word' }, { name: '1', kind: 'mark' }, { name: 'Qty', kind: 'number' }], rows: [[c('Ann'), c('/'), c('5')], [c('Ben'), c('MC'), c('7')]] };
  // Columns in another order, a code in other letters, and one the first sheet never had.
  const b = { name: 'Site B', cols: [{ name: 'qty', kind: 'number' }, { name: '1', kind: 'mark' }, { name: '2', kind: 'mark' }, { name: 'name', kind: 'word' }], rows: [[c('10'), c('mc'), c('AL'), c('Cat')], [c(null, true), c('/'), c(''), c('Dan')]] };
  const sheets = combine([a, b]);
  assert.deepEqual(sheets.map((s) => s.name), ["Bob's", 'Site B', 'Totals', 'Totals by sheet', 'Column totals']);
  const plain = (s) => s.rows.map((r) => r.map((x) => (typeof x === 'object' ? x.v : x)));
  assert.deepEqual(plain(sheets[2]), [
    ['Sheet', 'Name', '/', 'MC', 'AL', 'Empty'],
    ["Bob's", 'Ann', 1, 0, 0, 0], ["Bob's", 'Ben', 0, 1, 0, 0],
    ['Site B', 'Cat', 0, 1, 1, 0], ['Site B', 'Dan', 1, 0, 0, 1],
    ['All', '', 2, 2, 1, 1]]);
  assert.equal(sheets[2].rows[1][2].f, `COUNTIF('Bob''s'!B2:B2,"=/")`);
  assert.deepEqual(plain(sheets[3]), [['Sheet', '/', 'MC', 'AL', 'Empty'], ["Bob's", 1, 1, 0, 0], ['Site B', 1, 1, 1, 1], ['All', 2, 2, 1, 1]]);
  assert.equal(sheets[3].rows[2][1].f, 'SUM(Totals!C4:C5)');
  assert.deepEqual(plain(sheets[4]), [['Column', "Bob's", 'Site B', 'All'], ['Qty', 12, 10, 22]]);
  assert.equal(sheets[4].rows[1][2].f, `SUM('Site B'!A2:A3)`);
});

test('every phrase on the screens is translated', () => {
  const src = (p) => readFileSync(file(`../src/${p}`), 'utf8'), quoted = "'((?:[^'\\\\]|\\\\.)*)'", used = new Set();
  for (const code of ['app.js', 'demo.js', 'core/report.js', 'core/file.js'].map(src)) {
    for (const [, k] of code.matchAll(new RegExp(`\\b(?:t|key)\\(${quoted}`, 'g'))) used.add(k);
    for (const [, , k] of code.matchAll(new RegExp(`\\bmany\\([^,]+, ${quoted}, ${quoted}`, 'g'))) used.add(k);
  }
  const html = src('index.html'), body = html.slice(html.indexOf('<body>')).replace(/<script[^]*?<\/script>/g, '');
  for (const [, k] of body.matchAll(/>([^<]+)</g)) if (k.trim() && k.trim() !== 'InkTally') used.add(k.trim().replace(/\s+/g, ' '));
  for (const [, k] of body.matchAll(/(?:aria-label|alt)="([^"]+)"/g)) used.add(k);
  assert.ok(used.size > 150);
  assert.doesNotMatch(src('style.css'), /content: *"[^"]/, 'words in the stylesheet cannot be translated');
  const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort();
  for (const [code, { words }] of Object.entries(LANGUAGES)) {
    if (code === 'en') continue;
    assert.deepEqual([...used].filter((k) => !Object.hasOwn(words, k)), [], `missing from ${code}`);
    assert.deepEqual(Object.keys(words).filter((k) => !used.has(k)), [], `no longer used, in ${code}`);
    for (const [k, v] of Object.entries(words)) { assert.ok(v.trim(), k); assert.deepEqual(holes(v), holes(k), `${code}: ${k}`); }
  }
});

test('languages: choosing, plurals, and Excel in another language', () => {
  assert.deepEqual([['ms-MY', 'en'], ['zh-CN'], ['fr', 'zh'], ['fr'], ['constructor'], []].map(bestLanguage), ['ms', 'zh', 'zh', 'en', 'en', 'en']);
  assert.deepEqual([many(1, '{n} row', '{n} rows'), many(1200, '{n} row', '{n} rows')], ['1 row', '1,200 rows']);
  assert.equal(t('Next: {name}', { name: '{n} $& x' }), 'Next: {n} $& x');
  try {
    setLanguage('zh');
    assert.equal(many(1, '{n} row', '{n} rows'), '1 行');
    const c = (v) => ({ v, check: false }), cols = [{ name: '姓名', kind: 'word' }, { name: '1', kind: 'mark' }, { name: '数量', kind: 'number' }], rows = [[c('陈'), c('MC'), c('4')]];
    const one = report(cols, rows, t);
    assert.deepEqual(one.map((s) => s.name), ['表格', '合计', '各列合计']);
    assert.equal(one[1].rows[1][1].f, `COUNTIF('表格'!B2:B2,"=MC")`);
    // A sheet that has the same name as a totals tab must not take its place.
    const two = combine([{ name: '合计', cols, rows }, { name: 'B', cols, rows }], t);
    assert.deepEqual(two.map((s) => s.name), ['合计 (2)', 'B', '合计', '各表合计', '各列合计']);
    assert.equal(two[3].rows[1][1].f, `SUM('合计'!C2:C2)`);
    assert.equal(two[4].rows[1][3].v, 8);
  } finally { setLanguage('en'); }
});

test('CSV cannot smuggle in formulas', () => {
  const out = csv([{ name: 'a' }, { name: 'b' }], [[{ v: '=1+1' }, { v: '-5' }], [{ v: 'x,"y"' }, { v: null }]]);
  assert.equal(out, '\ufeffa,b\r\n\'=1+1,-5\r\n"x,""y""",\r\n');
});

test('finds scanned pages in a PDF', () => {
  const page = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
  const text = (s) => new TextEncoder().encode(s);
  const pdf = [text('1 0 obj <</Filter /DCTDecode /Width 2000 /Height 1500>> stream\n'), page, text('\nendstream endobj 2 0 obj <</Length 3>> stream\nabc\nendstream')];
  const bytes = new Uint8Array(pdf.flatMap((a) => [...a]));
  assert.equal(pagesFromPdf(bytes).length, 1);
  assert.equal(pagesFromPdf(bytes)[0][0], 0xff);
  assert.equal(pagesFromPdf(text('no pages here')).length, 0);
});
