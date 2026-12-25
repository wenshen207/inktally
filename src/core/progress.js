// Saved work: one file that holds every sheet, its picture and its answers, to open again later.
import { KNOTS } from './grid.js';
import { pack, unpack, startsWith, need, whole, list, text, oneOf, KINDS, packExamples, readExamples } from './file.js';

const TITLE = 'InkTally progress ', VERSION = 1;
export const isProgress = (bytes) => startsWith(bytes, TITLE);

/**
 * sheets: [{ name, item: { blob, name }, doc: [item]|null, turns, corners, flat: { w, h, gray, jpeg }|null, lines, kinds,
 *            skipTop, skipEnd, step, known: [{ kind, label, f }], read: { lines, top, end, cols, answers }|null }]
 * now: which sheet was open, or -1
 */
export async function encode(sheets, now) {
  const chunks = [], items = new Map(), known = new Map();
  const chunk = (data) => { chunks.push(data); return chunks.length - 1; };
  const item = (it) => { if (!items.has(it)) items.set(it, { name: it.name, chunk: chunk(it.blob) }); return [...items.keys()].indexOf(it); };
  const line = (l) => Array.from(l);
  const grid = (l) => l && { rows: l.rows.map(line), cols: l.cols.map(line) };
  const meta = {
    now,
    sheets: sheets.map((s) => ({
      name: s.name, item: item(s.item), doc: s.doc && s.doc.map(item), turns: s.turns, corners: s.corners,
      flat: s.flat && { w: s.flat.w, h: s.flat.h, gray: chunk(s.flat.gray.data), jpeg: chunk(s.flat.jpeg) },
      lines: grid(s.lines), kinds: s.kinds, skipTop: s.skipTop, skipEnd: s.skipEnd, step: s.step,
      known: s.known.map((k) => { if (!known.has(k)) known.set(k, known.size); return known.get(k); }),
      read: s.read && { lines: grid(s.read.lines), top: s.read.top, end: s.read.end, cols: s.read.cols.map(({ name, kind, c }) => ({ name, kind, c })), answers: s.read.answers },
    })),
  };
  meta.items = [...items.values()];
  const [examples, shapes] = packExamples([...known.keys()]);
  meta.known = examples;
  meta.shapes = chunk(shapes);
  return pack(TITLE, VERSION, meta, chunks);
}

/** The reverse of encode. Throws FileError if the file is not usable. */
export const decode = (bytes) => unpack(bytes, TITLE, VERSION, read);

function read(meta, chunk) {
  const items = list(meta.items, 'pictures').map((it) => ({ blob: new Blob([chunk(it.chunk)]), ...(it.name === undefined ? {} : { name: text(it.name, 'picture name') }) }));
  const item = (i) => items[whole(i, 0, items.length - 1, 'picture')];
  const docs = new Map();  // sheets from one PDF share one list
  const doc = (d) => { const k = String(list(d, 'pages')); if (!docs.has(k)) docs.set(k, d.map(item)); return docs.get(k); };
  const known = readExamples(meta.known, chunk(meta.shapes));

  const line = (l) => { need(list(l, 'line').length === KNOTS && l.every(Number.isFinite), 'line'); return l; };
  const grid = (l) => ({ rows: list(l.rows, 'lines').map(line), cols: list(l.cols, 'lines').map(line) });
  const sheet = (s) => {
    need(list(s.corners, 'corners').length === 4 && s.corners.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)), 'corners');
    const out = {
      name: text(s.name, 'name'), item: item(s.item), doc: s.doc && doc(s.doc), turns: whole(s.turns, 0, 1e6, 'turns'), corners: s.corners,
      flat: null, lines: null, kinds: [], read: null, skipTop: String(s.skipTop ?? ''), skipEnd: String(s.skipEnd ?? ''),
      step: oneOf(s.step, ['photo', 'lines', 'marks', 'table'], 'step'), known: list(s.known, 'examples').map((i) => known[whole(i, 0, known.length - 1, 'example')]),
    };
    if (!s.flat) return out;
    const w = whole(s.flat.w, 2, 10000, 'width'), h = whole(s.flat.h, 2, 10000, 'height'), data = chunk(s.flat.gray).slice();
    need(data.length === w * h, 'picture size');
    out.flat = { w, h, gray: { data, w, h }, jpeg: new Blob([chunk(s.flat.jpeg)], { type: 'image/jpeg' }) };
    out.lines = grid(s.lines);
    out.kinds = list(s.kinds, 'columns').map((k) => oneOf(k, KINDS, 'column'));
    need(out.kinds.length === Math.max(0, out.lines.cols.length - 1), 'columns');
    if (!s.read) return out;
    const lines = grid(s.read.lines), nr = lines.rows.length - 1, nc = lines.cols.length - 1;
    const top = whole(s.read.top, 0, nr - 1, 'rows'), end = whole(s.read.end, 0, nr - 1 - top, 'rows');
    const cols = list(s.read.cols, 'columns').map((c) => ({ name: text(c.name, 'column name'), kind: oneOf(c.kind, KINDS.slice(0, 4), 'column'), c: whole(c.c, 0, nc - 1, 'column') }));
    const answers = list(s.read.answers, 'answers');
    need(cols.length && answers.length === cols.length * (nr - top - end), 'answers');
    const say = (v) => v === null || typeof v === 'string';
    for (const a of answers) {
      need(say(a.typed) && say(a.value) && list(a.units, 'answer').every(say), 'answer');
      if (a.not) need(list(a.not, 'answer').every((n) => n === null || (Array.isArray(n) && n.every((v) => typeof v === 'string'))), 'answer');
    }
    out.read = { lines, top, end, cols, answers };
    return out;
  };
  const sheets = list(meta.sheets, 'sheets').map(sheet);
  need(sheets.length, 'sheets');
  return { sheets, now: whole(meta.now, -1, sheets.length - 1, 'open sheet') };
}
