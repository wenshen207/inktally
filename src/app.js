import { toGray, flatten, whiten, rotate90 } from './core/image.js';
import { findTable, findLines, addLine, lineAt, KNOTS } from './core/grid.js';
import { crossings, readBox } from './core/cells.js';
import { Session } from './core/session.js';
import { workbook } from './core/xlsx.js';
import { report, csv } from './core/report.js';
import { pagesFromPdf } from './core/pdf.js';

/* global SAMPLE, DEMO */
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const many = (n, one, more = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : more}`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const KINDS = {
  mark: ['Marks', 'A few marks or codes that repeat, like / OFF MC'],
  number: ['Numbers', 'Counts, prices, scores'],
  word: ['Words', 'Names and notes. You type or paste these'],
  count: ['1, 2, 3…', 'Row numbers, filled in for you'],
  skip: ['Leave out', 'Not wanted in Excel'],
};
const MAX_SIDE = 3000;

let photo = null;    // { data, w, h }
let corners = null;
let flat = null;     // { w, h, gray, url }
let lines = null;
let kinds = [];
let picked = new Set();
let boxes = [];      // every box kept, row by row
let grid = [];       // grid[row][col] = box, only kept rows and columns
let cols = [];       // [{ name, kind, c }]
let session = null;
let known = [];
let pile = null;
let strays = new Set();
let skipped = [];
let doubts = new Set();
let dirty = false;
let step = 'photo';

// ---------- moving between steps ----------

const ORDER = ['photo', 'lines', 'marks', 'table'];
const ready = (s) => ({ photo: true, lines: !!flat, marks: !!session, table: !!session })[s];

function go(to) {
  step = to;
  for (const s of ORDER) $(s).hidden = s !== to;
  for (const li of $('steps').children) {
    const s = li.dataset.step, on = s === to;
    li.classList.toggle('now', on);
    li.firstElementChild.disabled = !ready(s);
    if (on) li.firstElementChild.setAttribute('aria-current', 'step'); else li.firstElementChild.removeAttribute('aria-current');
  }
  if (to === 'marks') showPile();
  if (to === 'table') showTable();
  scrollTo(0, 0);
}
$('steps').addEventListener('click', (e) => { const li = e.target.closest('li'); if (!li || !ready(li.dataset.step)) return; if (li.dataset.step === 'marks') skipped = []; go(li.dataset.step); });

let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}
async function busy(text, work) {
  $('busyText').textContent = text; $('busy').hidden = false;
  await new Promise((r) => setTimeout(r, 40));
  try { return await work(); }
  catch (e) { console.error(e); toast('Something went wrong while reading this sheet. Try a clearer or straighter photo.'); }
  finally { $('busy').hidden = true; }
}
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
const leave = () => !dirty || confirm('Leave this sheet? What you have filled in will be lost.');

// ---------- photo ----------

$('demoMarks').style.backgroundImage = `url(${DEMO})`;
$('file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); });
$('sample').addEventListener('click', () => {
  const [head, body] = SAMPLE.split(',');
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  openFile(new Blob([bytes], { type: /data:(.*?);/.exec(head)[1] }));
});
addEventListener('dragover', (e) => { e.preventDefault(); $('start').classList.add('over'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('start').classList.remove('over'); });
addEventListener('drop', (e) => {
  e.preventDefault(); $('start').classList.remove('over');
  const f = e.dataTransfer?.files[0];
  if (f && leave()) openFile(f);
});
addEventListener('paste', (e) => {
  if (step !== 'photo' || photo) return;
  const f = [...(e.clipboardData?.files ?? [])][0];
  if (f) openFile(f);
});

function openFile(file) {
  return busy('Opening the sheet', async () => {
    $('pages').hidden = true;
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name ?? '')) {
      const pages = pagesFromPdf(new Uint8Array(await file.arrayBuffer()));
      if (!pages.length) { toast('InkTally could not find a scanned page in this PDF. Save the page as a picture, or take a photo or screenshot of it.'); return; }
      const blobs = pages.map((p) => new Blob([p], { type: 'image/jpeg' }));
      if (blobs.length > 1) {
        $('pages').replaceChildren(...blobs.map((b, i) => el('button', { type: 'button', className: 'btn quiet', textContent: `Page ${i + 1}`, onclick: () => busy('Opening the page', () => loadImage(b)) })));
        $('pages').hidden = false;
      }
      return loadImage(blobs[0]);
    }
    return loadImage(file);
  });
}

async function loadImage(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { toast('This file could not be opened as a picture. JPG, PNG and scanned PDF files work.'); return; }
  const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  photo = { data: g.getImageData(0, 0, w, h).data, w, h };
  flat = lines = session = null; dirty = false;
  locate();
}

function locate() {
  const { corners: q, found } = findTable(toGray(photo.data, photo.w, photo.h));
  corners = q;
  $('cornerNote').textContent = found
    ? 'InkTally thinks it found them. Drag any dot that is off.'
    : 'InkTally could not see a clear table here. Drag each dot to a corner of the table.';
  drawPhoto();
  go('photo');
}

function drawPhoto() {
  $('start').hidden = true; $('corners').hidden = false;
  const c = $('photoCanvas');
  c.width = photo.w; c.height = photo.h;
  c.getContext('2d').putImageData(new ImageData(photo.data, photo.w, photo.h), 0, 0);
  $('photoStage').style.maxWidth = `min(1100px, calc((100vh - 220px) * ${photo.w / photo.h}))`;
  const s = $('photoSvg');
  s.setAttribute('viewBox', `0 0 ${photo.w} ${photo.h}`);
  const poly = svg('polygon', {});
  s.replaceChildren(poly);
  for (const d of $('photoStage').querySelectorAll('.dot')) d.remove();
  const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
  const dots = corners.map((_, i) => {
    const d = el('button', { type: 'button', className: 'dot', ariaLabel: `${names[i]} corner. Use the arrow keys to move it.` });
    const move = (x, y) => { corners[i] = [clamp(x, 0, photo.w - 1), clamp(y, 0, photo.h - 1)]; place(); };
    d.addEventListener('pointerdown', (e) => { d.setPointerCapture(e.pointerId); e.preventDefault(); d.focus(); });
    d.addEventListener('pointermove', (e) => {
      if (!d.hasPointerCapture(e.pointerId)) return;
      const r = c.getBoundingClientRect();
      move((e.clientX - r.left) / r.width * photo.w, (e.clientY - r.top) / r.height * photo.h);
    });
    d.addEventListener('keydown', (e) => {
      const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!k) return;
      e.preventDefault();
      const by = e.shiftKey ? 20 : 3;
      move(corners[i][0] + k[0] * by, corners[i][1] + k[1] * by);
    });
    $('photoStage').append(d);
    return d;
  });
  const place = () => {
    poly.setAttribute('points', corners.map((p) => p.join()).join(' '));
    dots.forEach((d, i) => { d.style.left = `${corners[i][0] / photo.w * 100}%`; d.style.top = `${corners[i][1] / photo.h * 100}%`; });
  };
  place();
}

$('rotate').addEventListener('click', () => busy('Turning the photo', () => { photo = rotate90(photo.data, photo.w, photo.h); locate(); }));
function startOver(keep) {
  known = keep && session ? [...known, ...session.examples()].slice(-3000) : [];
  if (flat) URL.revokeObjectURL(flat.url);
  photo = flat = lines = session = null; dirty = false;
  $('start').hidden = false; $('corners').hidden = true;
  go('photo');
}
$('another').addEventListener('click', () => { if (leave()) startOver(false); });
$('home').addEventListener('click', () => { if (photo && leave()) startOver(false); });
$('nextSame').addEventListener('click', () => { if (leave()) { startOver(true); toast('Ready for the next sheet. Your answers will come up as suggestions.'); } });
$('nextNew').addEventListener('click', () => { if (leave()) startOver(false); });

$('cornersOk').addEventListener('click', () => {
  if (session && dirty && !confirm('Find the lines again? What you have filled in will be lost.')) return;
  busy('Finding the lines', async () => {
    const f = flatten(photo.data, photo.w, photo.h, corners);
    if (!f) { toast('Those corners do not make a four-sided shape. Drag them back onto the table.'); return; }
    whiten(f);
    if (flat) URL.revokeObjectURL(flat.url);
    const c = new OffscreenCanvas(f.w, f.h);
    c.getContext('2d').putImageData(new ImageData(f.data, f.w, f.h), 0, 0);
    flat = { w: f.w, h: f.h, gray: toGray(f.data, f.w, f.h), url: URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })) };
    lines = findLines(flat.gray);
    session = null; dirty = false;
    kinds = guessKinds();
    picked = new Set();
    $('skipTop').value = 1; $('skipEnd').value = 0;
    $('flatImg').src = flat.url;
    drawLines();
    go('lines');
  });
});

// ---------- lines ----------

const widths = () => lines.cols.slice(1).map((l, i) => lineAt(l, .5) - lineAt(lines.cols[i], .5));
function guessKinds() {
  const w = widths(), n = w.length;
  if (!n) return [];
  const mid = [...w].sort((a, b) => a - b)[n >> 1];
  const main = n >= 15 ? 'mark' : 'number';
  const out = w.map((v) => (v > mid * 1.8 ? 'word' : main));
  const first = out.indexOf('word');
  if (first > 0 && first <= 2) out.fill('count', 0, 1);
  return out;
}

function drawLines() {
  const nr = Math.max(0, lines.rows.length - 1), nc = Math.max(0, lines.cols.length - 1);
  $('gridCount').textContent = nr && nc ? `${many(nr, 'row')} and ${many(nc, 'column')} found` : 'No lines found yet';
  $('lineNote').textContent = nr && nc
    ? 'Check that each blue line sits on a ruled line. Then check the coloured strip: tap a column, or drag across several, and choose what is in them.'
    : 'Add the lines yourself with "Add across" and "Add down", or go back and move the corners.';
  $('linesOk').disabled = !(nr && nc);
  $('lineStage').style.width = nc > 14 ? `max(100%, ${nc * 38}px)` : 'min(100%, 1000px)';
  const s = $('lineSvg');
  s.setAttribute('viewBox', `0 0 ${flat.w} ${flat.h}`);
  s.replaceChildren();
  const poly = (line, dir) => line.map((v, i) => { const t = i / (KNOTS - 1); return dir === 'row' ? `${t * flat.w},${v}` : `${v},${t * flat.h}`; });
  // Fade rows and columns that will be left out.
  const top = clamp(+$('skipTop').value || 0, 0, nr), end = clamp(+$('skipEnd').value || 0, 0, nr - top);
  const band = (a, b, dir) => s.append(svg('polygon', { class: 'out', points: [...poly(a, dir), ...poly(b, dir).reverse()].join(' ') }));
  if (nr && nc) {
    if (top) band(lines.rows[0], lines.rows[top], 'row');
    if (end) band(lines.rows[nr - end], lines.rows[nr], 'row');
    kinds.forEach((k, i) => { if (k === 'skip') band(lines.cols[i], lines.cols[i + 1], 'col'); });
  }
  const tool = document.querySelector('[name=lt]:checked').value;
  s.setAttribute('class', tool === 'remove' ? 'remove' : tool === 'off' ? '' : 'add');
  for (const dir of ['row', 'col']) {
    lines[`${dir}s`].forEach((line, i) => {
      const g = svg('g', tool === 'remove' ? { tabindex: 0, role: 'button', 'aria-label': `Remove ${dir === 'row' ? 'row' : 'column'} line ${i + 1}` } : {});
      const points = poly(line, dir).join(' ');
      g.append(svg('polyline', { points, class: 'seen' }), svg('polyline', { points, class: 'hit' }));
      if (tool === 'remove') {
        const cut = () => { lines[`${dir}s`].splice(i, 1); if (dir === 'col') kinds.splice(Math.min(i, kinds.length - 1), 1); changedLines(); };
        g.addEventListener('click', cut);
        g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cut(); } });
      }
      s.append(g);
    });
  }
  drawStrip();
}
function changedLines() { picked = new Set(); drawLines(); }

$('lineSvg').addEventListener('click', (e) => {
  const tool = document.querySelector('[name=lt]:checked').value;
  if (tool !== 'row' && tool !== 'col') return;
  const r = $('lineSvg').getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (tool === 'row') lines.rows = addLine(lines.rows, y * flat.h, x);
  else {
    const at = lines.cols.filter((l) => lineAt(l, y) < x * flat.w).length;
    lines.cols = addLine(lines.cols, x * flat.w, y);
    if (lines.cols.length > 1) kinds.splice(at, 0, kinds[clamp(at - 1, 0, kinds.length - 1)] ?? 'mark');
  }
  kinds.length = Math.max(0, lines.cols.length - 1);
  changedLines();
});
for (const r of document.querySelectorAll('[name=lt]')) r.addEventListener('change', drawLines);
for (const id of ['skipTop', 'skipEnd']) $(id).addEventListener('input', drawLines);

function drawStrip() {
  const at = lines.cols.map((l) => lineAt(l, 0) / flat.w * 100);
  $('strip').replaceChildren(...kinds.map((k, i) => {
    const b = el('button', { type: 'button', className: `k-${k}`, ariaPressed: picked.has(i), ariaLabel: `Column ${i + 1}: ${KINDS[k][0]}`, textContent: at[i + 1] - at[i] > 7 ? KINDS[k][0] : i + 1 });
    b.dataset.i = i;
    b.style.left = `${at[i]}%`; b.style.width = `${at[i + 1] - at[i]}%`;
    return b;
  }));
  $('kindLegend').textContent = picked.size ? `${many(picked.size, 'column')} chosen: what is in ${picked.size === 1 ? 'it' : 'them'}?` : 'What is in each column';
  const now = new Set([...picked].map((i) => kinds[i]));
  $('kinds').replaceChildren(...Object.entries(KINDS).map(([k, [name, tip]]) => {
    const b = el('button', { type: 'button', className: `k-${k}`, textContent: name, title: tip, disabled: !picked.size, ariaPressed: now.has(k) });
    b.addEventListener('click', () => { for (const i of picked) kinds[i] = k; picked = new Set(); drawLines(); });
    return b;
  }));
}
let dragFrom = null;
$('strip').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  dragFrom = +b.dataset.i;
  const again = picked.size === 1 && picked.has(dragFrom);
  picked = new Set(again ? [] : [dragFrom]);
  $('strip').setPointerCapture(e.pointerId);
  drawStrip();
});
$('strip').addEventListener('pointermove', (e) => {
  if (dragFrom === null) return;
  const r = $('strip').getBoundingClientRect(), x = (e.clientX - r.left) / r.width * flat.w;
  const i = clamp(lines.cols.filter((l) => lineAt(l, 0) <= x).length - 1, 0, kinds.length - 1);
  if (i === dragFrom && picked.size <= 1) return;
  picked = new Set();
  for (let k = Math.min(i, dragFrom); k <= Math.max(i, dragFrom); k++) picked.add(k);
  drawStrip();
});
for (const t of ['pointerup', 'pointercancel']) $('strip').addEventListener(t, () => { dragFrom = null; });
$('strip').addEventListener('keydown', (e) => {
  const b = e.target.closest('button');
  if (!b || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  const i = +b.dataset.i;
  if (picked.has(i)) picked.delete(i); else picked.add(i);
  drawStrip(); $('strip').children[i].focus();
});

$('linesOk').addEventListener('click', () => {
  if (!kinds.some((k) => k !== 'skip')) { toast('Every column is set to "Leave out". Choose at least one to keep.'); return; }
  busy('Reading the marks', () => {
    const before = session ? { ex: session.examples(), typed: new Map(boxes.filter((b) => b.typed !== null).map((b) => [`${b.r},${b.c}`, b.typed])), names: new Map(cols.map((c) => [c.c, c.name])) } : null;
    const pts = crossings(lines, flat.w, flat.h);
    const nr = lines.rows.length - 1;
    const top = clamp(+$('skipTop').value || 0, 0, nr), end = clamp(+$('skipEnd').value || 0, 0, nr - top);
    if (top + end >= nr) { toast('All the rows are left out. Lower the numbers under "Rows to leave out".'); return; }
    const keep = kinds.map((k, c) => ({ kind: k, c })).filter((k) => k.kind !== 'skip');
    let n = 0;
    const main = keep.filter((k) => k.kind === 'mark' || k.kind === 'number').length;
    cols = keep.map(({ kind, c }) => {
      const name = kind === 'count' ? 'No' : kind === 'word' ? (keep.filter((k) => k.kind === 'word').length === 1 ? 'Name' : `Words ${c + 1}`) : main >= 28 && main <= 31 ? String(++n) : `Column ${++n}`;
      return { kind, c, name: before?.names.get(c) ?? name, head: top ? boxRect(pts, top - 1, c) : null };
    });
    boxes = []; grid = [];
    for (let r = top; r < nr - end; r++) {
      grid.push(cols.map(({ kind, c }) => {
        const b = { r, c, kind, ...readBox(flat.gray, pts, r, c, kind === 'number' ? 'number' : 'mark') };
        b.rect = boxRect(pts, r, c);
        if (kind === 'word' || kind === 'count') b.pieces = [];
        boxes.push(b);
        return b;
      }));
    }
    session = new Session(boxes, [...known, ...(before?.ex ?? [])]);
    grid.forEach((row, i) => row.forEach((b) => {
      if (b.kind === 'word') b.typed = '';
      if (b.kind === 'count') b.typed = String(i + 1);
      const old = before?.typed.get(`${b.r},${b.c}`);
      if (old !== undefined && b.kind !== 'count') b.typed = old;
    }));
    skipped = []; dirty = true;
    go(session.units.length ? 'marks' : 'table');
  });
});

// ---------- marks ----------

/** Where a box sits on the flattened sheet, just inside its ruled lines. */
function boxRect(pts, r, c) {
  const [p, q, s, t] = [pts[r][c], pts[r][c + 1], pts[r + 1][c + 1], pts[r + 1][c]];
  const x = (p[0] + t[0]) / 2 + 2, y = (p[1] + q[1]) / 2 + 2;
  return { x, y, w: Math.max(4, (q[0] + s[0]) / 2 - x - 2), h: Math.max(4, (s[1] + t[1]) / 2 - y - 2) };
}

/** A picture cut from the flattened sheet, by moving a background image. */
function picture(rect, maxW, maxH) {
  const s = Math.min(maxW / rect.w, maxH / rect.h, 2.5);
  const p = el('span', { className: 'pic' });
  p.style.cssText = `width:${rect.w * s}px;height:${rect.h * s}px;background-image:url(${flat.url});background-size:${flat.w * s}px ${flat.h * s}px;background-position:${-rect.x * s}px ${-rect.y * s}px`;
  return p;
}
function unitRect(u) {
  const r = u.box.rect;
  if (u.kind === 'mark') return r;
  const pad = 5;
  const x = Math.max(r.x, r.x + u.piece.x0 - pad);
  return { x, y: r.y, w: Math.min(r.x + r.w, r.x + u.piece.x1 + pad) - x, h: r.h };
}

const SHOW = 120;
function showPile(all = false) {
  const waiting = new Set(skipped.flatMap((p) => p.units));
  // Hide skipped marks while there are others to ask about.
  for (const u of waiting) if (u.label !== null) waiting.delete(u);
  const hold = [...waiting].map((u) => [u.box, u.box.typed]);
  for (const [b] of hold) b.typed ??= '\u0000';
  const next = session.nextPile();
  for (const [b, t] of hold) b.typed = t;
  if (!all || !pile) { pile = next; strays = new Set(); }
  const total = session.units.length, left = session.units.filter((u) => u.label === null && u.box.typed === null).length;
  $('meter').firstElementChild.style.width = `${total ? (total - left) / total * 100 : 100}%`;
  $('progressText').textContent = `${(total - left).toLocaleString('en')} of ${many(total, 'mark')} read`;
  $('undo').disabled = !session.history.length;
  const form = $('answerForm');
  if (!pile) {
    if (step === 'marks') {
      const n = waiting.size;
      go('table');
      toast(n ? `Done. ${many(n, 'skipped mark')} left, shown in yellow. Go back to Marks to answer them together.` : 'Every mark is read. Give the table a last look.');
    }
    return;
  }
  const n = pile.units.length, digits = pile.kind === 'number';
  $('pileTitle').textContent = pile.hint === '' ? 'Leave these empty too?' : pile.hint !== null ? `${n === 1 ? 'Is this' : `Are these ${n.toLocaleString('en')} all`} "${pile.hint}"?` : n === 1 ? 'One on its own' : `${many(n, digits ? 'digit' : 'mark')} that look alike`;
  $('pileNote').textContent = n === 1 ? 'Type what it says. If it is only a smudge, leave it empty.' : 'The least alike come first. Tap any that do not belong, and InkTally will ask about them again.';
  $('pileStack').style.setProperty('--depth', n === 1 ? 0 : clamp(Math.round(Math.log2(n)), 1, 7));
  const shown = all ? pile.units : pile.units.slice(0, SHOW);
  const wide = Math.max(...shown.slice(0, 40).map((u) => { const r = unitRect(u); return r.w / r.h; }));
  const tileW = clamp(Math.round(58 * wide) + 10, 56, 190);
  $('tiles').style.setProperty('--tile', `${tileW}px`);
  $('tiles').replaceChildren(...shown.map((u, i) => {
    const b = el('button', { type: 'button', className: 'tile', ariaPressed: strays.has(u), ariaLabel: `Row ${grid.findIndex((g) => g.includes(u.box)) + 1}, ${cols.find((c) => c.c === u.box.c).name}. Tap if it does not belong.`.replace('.', digits ? `, digit ${u.at + 1}.` : '.') }, picture(unitRect(u), tileW - 6, 58));
    b.dataset.i = i;
    return b;
  }));
  $('showAll').hidden = shown.length === n;
  $('showAll').textContent = `Show all ${n.toLocaleString('en')}`;
  if (!all) $('answer').value = pile.hint ?? '';
  const used = [...new Set(session.units.filter((u) => u.label && u.kind === pile.kind).map((u) => u.label))];
  $('used').replaceChildren(...used.map((l) => el('button', { type: 'button', textContent: l, onclick: () => { $('answer').value = l; fillText(); form.requestSubmit(); } })));
  fillText();
  if (matchMedia('(pointer: fine)').matches) { $('answer').focus(); $('answer').select(); }
}
function fillText() {
  const n = pile.units.length - strays.size, v = $('answer').value.trim();
  $('fill').textContent = `Fill in ${n.toLocaleString('en')}`;
  // An empty answer is a separate button, so a stray Enter cannot wipe out a pile.
  $('fill').disabled = !v || !n;
  $('smudge').textContent = n === 1 ? 'Leave this one empty' : 'Leave these empty';
  $('smudge').disabled = !n;
}
$('answer').addEventListener('input', fillText);
$('tiles').addEventListener('click', (e) => {
  const t = e.target.closest('.tile');
  if (!t) return;
  const u = pile.units[+t.dataset.i];
  if (strays.has(u)) strays.delete(u); else strays.add(u);
  t.ariaPressed = strays.has(u);
  fillText();
});
$('showAll').addEventListener('click', () => showPile(true));
$('answerForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('answer').value.trim();
  if (pile && v && strays.size < pile.units.length) answer(v);
});
function answer(v) {
  session.label(pile, v, [...strays]);
  dirty = true;
  showPile();
}
$('smudge').addEventListener('click', () => answer(''));
$('later').addEventListener('click', () => { skipped.push(pile); showPile(); });
$('undo').addEventListener('click', () => { session.undo(); showPile(); });

// ---------- table ----------

const value = (b) => session.value(b);
const unsure = (b) => (value(b) === null || doubts.has(b)) && !b.ok;

function showTable() {
  doubts = session.doubts();
  const pic = { mark: [64, 40], number: [120, 40], word: [260, 44], count: [40, 40] };
  const stick = cols.findIndex((c) => c.kind === 'word');
  const head = el('tr', {}, ...cols.map((col, i) => {
    const input = el('input', { value: col.name, ariaLabel: `Name of column ${i + 1}` });
    input.addEventListener('input', () => { col.name = input.value; dirty = true; });
    const th = el('th', { className: `${col.kind === 'word' ? 'word' : ''}${i === stick ? ' stick' : ''}` });
    if (col.head && col.kind !== 'count') th.append(picture(col.head, pic[col.kind][0], 26));
    th.append(input);
    if (col.kind === 'word') {
      const fill = el('div', { className: 'colfill' }, el('button', { type: 'button', className: 'link', textContent: 'Paste a list', onclick: () => pasteList(i) }));
      th.append(fill);
    }
    return th;
  }));
  const body = grid.map((row, r) => el('tr', {}, ...row.map((b, c) => {
    const input = el('input', { value: value(b) ?? '', ariaLabel: `Row ${r + 1}, ${cols[c].name}` });
    input.dataset.r = r; input.dataset.c = c;
    const td = el('td', { className: `${b.kind === 'word' ? 'word' : ''}${c === stick ? ' stick' : ''}${unsure(b) ? ' check' : ''}` });
    if (b.kind !== 'count') td.append(picture(b.rect, ...pic[b.kind]));
    td.append(input);
    return td;
  })));
  $('grid').replaceChildren(el('thead', {}, head), el('tbody', {}, ...body));
  $('loupe').hidden = true;
  summary();
}

const cellInput = (r, c) => $('grid').tBodies[0].rows[r]?.cells[c]?.querySelector('input');
$('grid').addEventListener('input', (e) => {
  const { r, c } = e.target.dataset;
  if (r === undefined) return;
  setCell(+r, +c, e.target.value);
  summary();
});
function setCell(r, c, v) {
  const b = grid[r][c];
  b.typed = v; b.ok = true; dirty = true;
  $('grid').tBodies[0].rows[r].cells[c].classList.remove('check');
}
$('grid').addEventListener('focusin', (e) => {
  const { r, c } = e.target.dataset;
  if (r === undefined) { $('loupe').hidden = true; return; }
  const b = grid[+r][+c];
  if (b.kind === 'count') { $('loupe').hidden = true; return; }
  const name = grid[+r].find((x) => x.kind === 'word' && x.typed)?.typed;
  $('loupePic').replaceChildren(picture(b.rect, Math.min(420, innerWidth * .5), 110));
  $('loupeText').textContent = `${name || `Row ${+r + 1}`}, ${cols[+c].name}${unsure(b) ? '. Check this one, then press Enter.' : ''}`;
  $('loupe').hidden = false;
  e.target.select();
});
$('grid').addEventListener('keydown', (e) => {
  const { r, c } = e.target.dataset;
  if (r === undefined) return;
  const to = (R, C) => { const i = cellInput(R, C); if (i) { e.preventDefault(); i.focus(); } };
  if (e.key === 'Enter') {
    e.preventDefault();
    const b = grid[+r][+c];
    if (unsure(b)) { setCell(+r, +c, e.target.value); summary(); if (!nextCheck()) toast('Nothing left to check.'); } else to(+r + 1, +c);
  } else if (e.key === 'ArrowDown') to(+r + 1, +c);
  else if (e.key === 'ArrowUp') to(+r - 1, +c);
});
$('grid').addEventListener('paste', (e) => {
  const { r, c } = e.target.dataset, text = e.clipboardData.getData('text');
  if (r === undefined || !/[\t\n]/.test(text.trim())) return;
  e.preventDefault();
  fillFrom(+r, +c, text);
});
function fillFrom(r0, c0, text) {
  const rows = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((l) => l.split('\t'));
  let n = 0;
  rows.forEach((row, i) => row.forEach((v, j) => {
    const input = cellInput(r0 + i, c0 + j);
    if (!input) return;
    input.value = v.trim(); setCell(r0 + i, c0 + j, v.trim()); n++;
  }));
  summary();
  const over = rows.length - (grid.length - r0);
  toast(over > 0 ? `Filled ${many(n, 'box', 'boxes')}. The list has ${many(over, 'more line')} than the table has rows, so check they line up.` : `Filled ${many(n, 'box', 'boxes')}.`);
}
function pasteList(c) {
  const d = $('paste');
  $('pasteTitle').textContent = `Paste a list into "${cols[c].name}"`;
  $('pasteText').value = grid.map((r) => r[c].typed ?? '').join('\n').trimEnd();
  d.onclose = () => { if (d.returnValue === 'ok') fillFrom(0, c, $('pasteText').value); d.returnValue = ''; };
  d.showModal();
}

function nextCheck() {
  for (let r = 0; r < grid.length; r++) for (let c = 0; c < cols.length; c++) {
    if (!unsure(grid[r][c])) continue;
    const i = cellInput(r, c);
    i.focus(); i.scrollIntoView({ block: 'center', inline: 'center' });
    return true;
  }
  return false;
}
$('nextCheck').addEventListener('click', nextCheck);

const tidy = () => grid.map((row) => row.map((b) => ({ v: value(b), check: unsure(b) })));
function summary() {
  const n = grid.flat().filter(unsure).length;
  $('tableTitle').textContent = `${many(grid.length, 'row')}, ${many(cols.length, 'column')}`;
  $('nextCheck').hidden = !n;
  $('nextCheck').textContent = `Check ${n.toLocaleString('en')} in yellow`;
  $('tableNote').textContent = (n ? 'Yellow boxes were skipped, or look more like a different answer. They stay yellow in Excel until you check them. ' : '')
    + (cols.some((c) => c.kind === 'word') ? 'Names and notes are not read for you: type them, or paste a list. ' : '')
    + 'You can retype any box or heading.';
  const sheets = report(cols, tidy()).slice(1);
  $('totals').replaceChildren(...sheets.flatMap((s) => {
    const t = el('table');
    for (const row of s.rows) t.append(el('tr', {}, ...row.map((x, i) => el(row === s.rows[0] ? 'th' : 'td', { textContent: typeof x === 'object' ? x.v : x, className: i < s.freeze[1] || !i ? 'lead' : '' }))));
    return [el('h3', { textContent: s.name }), el('div', { className: 'scroll' }, t)];
  }));
}

function save(data, type, ext) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, '0')).join('-');
  const a = el('a', { href: url, download: `inktally-${day}.${ext}` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  dirty = false;
}
$('saveXlsx').addEventListener('click', () => save(workbook(report(cols, tidy())), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'));
$('saveCsv').addEventListener('click', () => save(csv(cols, tidy()), 'text/csv;charset=utf-8', 'csv'));

go('photo');
