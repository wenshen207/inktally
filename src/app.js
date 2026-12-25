import { toGray, flatten, whiten, rotate90 } from './core/image.js';
import { findTable, findLines, addLine, lineAt, KNOTS } from './core/grid.js';
import { crossings, readBox } from './core/cells.js';
import { Session } from './core/session.js';
import { workbook, tabNames } from './core/xlsx.js';
import { report, combine, csv } from './core/report.js';
import { pagesFromPdf } from './core/pdf.js';
import { encode, decode as decodeProgress, isProgress } from './core/progress.js';
import { encodeTemplate, decodeTemplate, isTemplate } from './core/template.js';
import { FileError } from './core/file.js';
import { t, many, key, sentences, language, setLanguage, bestLanguage, LANGUAGES } from './lang.js';

import { demo } from './demo.js';

/* global SAMPLE, DEMO, DEMO_LAYOUT */
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const KINDS = {
  mark: [key('Marks'), key('A few marks or codes that repeat, like / OFF MC')],
  number: [key('Numbers'), key('Counts, prices, scores')],
  word: [key('Words'), key('Names and notes. You type or paste these')],
  count: [key('1, 2, 3…'), key('Row numbers, filled in for you')],
  skip: [key('Leave out'), key('Not wanted in Excel')],
};
const MAX_SIDE = 3000;

// Everything below describes the sheet being worked on. The others wait in `sheets`.
let sheets = [];     // every sheet that will go into the Excel file, in order
let cur = null;      // the one being worked on: { name, item, doc, turns, ...what stash() keeps }
let photo = null;    // { data, w, h }
let corners = null;
let flat = null;     // { w, h, gray, jpeg, url }
let lines = null;
let kinds = [];
let picked = new Set();
let boxes = [];      // every box kept, row by row
let grid = [];       // grid[row][col] = box, only kept rows and columns
let cols = [];       // [{ name, kind, c }]
let session = null;
let basis = null;    // { lines, top, end } as they were when the boxes were read
let known = [];
let template = null; // the one in use: what decodeTemplate gives
let pile = null;
let strays = new Set();
let skipped = [];
let doubts = new Set();
let dirty = false;
let step = 'photo';

// ---------- language ----------

// Text written in the page itself: remembered in English, shown in the chosen language.
const written = [];
{
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    if (n.nodeType === 1) { for (const at of ['aria-label', 'alt']) if (n.hasAttribute(at)) { const text = n.getAttribute(at); written.push(() => n.setAttribute(at, t(text))); } continue; }
    const text = n.data.trim().replace(/\s+/g, ' ');
    if (!text || text === 'InkTally' || n.parentElement.closest('script, style')) continue;
    const [, before, after] = /^(\s*)[^]*?(\s*)$/.exec(n.data);
    written.push(() => { n.data = before + t(text) + after; });
  }
}
function speak(code) {
  setLanguage(code);
  document.documentElement.lang = LANGUAGES[language()].tag;
  $('lang').value = language();
  for (const put of written) put();
  document.documentElement.style.setProperty('--not-this', JSON.stringify(t('not this')));  // shown on a tapped mark by the stylesheet
}
$('lang').append(...Object.entries(LANGUAGES).map(([value, { name, tag }]) => el('option', { value, textContent: name, lang: tag })));
let chosen = null;
try { chosen = localStorage.getItem('inktally-language'); } catch { /* storage may be switched off */ }
speak(chosen ?? bestLanguage(navigator.languages ?? []));
$('lang').addEventListener('change', () => {
  speak($('lang').value);
  // Only the choice of language is ever kept in the browser.
  try { localStorage.setItem('inktally-language', language()); } catch { /* it still works until the page is closed */ }
  $('toast').hidden = true;
  if (cur) drawPhoto();
  if (flat) drawLines();
  drawTemplate();
  startDemo.words();
  if (step === 'marks') showPile($('tiles').children.length > SHOW, true);
  if (step === 'table') showTable();
  drawBook();
  $('lang').focus();
});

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
  drawBook();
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
  catch (e) { console.error(e); toast(t('Something went wrong while reading this sheet. Try a clearer or straighter photo.')); }
  finally { $('busy').hidden = true; }
}
const anyDirty = () => dirty || sheets.some((s) => s !== cur && s.dirty);
addEventListener('beforeunload', (e) => { if (anyDirty()) e.preventDefault(); });

// ---------- several sheets ----------

const EMPTY = () => ({ corners: null, flat: null, lines: null, kinds: [], boxes: [], grid: [], cols: [], session: null, basis: null, doubts: null, dirty: false });
function use(s) {
  ({ corners, flat, lines, kinds, boxes, grid, cols, session, basis, dirty } = s);
  doubts = s.doubts ?? new Set();
  picked = new Set(); skipped = []; pile = null; strays = new Set();
}

/** Writes the open sheet's work into `cur`. Doubts are only up to date while the table is showing. */
function keep() {
  if (cur) Object.assign(cur, { corners, flat, lines, kinds, boxes, grid, cols, session, basis, doubts: step === 'table' ? doubts : null, dirty, known, step, skipTop: $('skipTop').value, skipEnd: $('skipEnd').value });
}

/** Puts the current sheet aside with all its work, leaving nothing open. */
function stash() {
  keep();
  cur = photo = null;
  use(EMPTY());
}

/** Forgets the current sheet. */
function discard() {
  if (flat) URL.revokeObjectURL(flat.url);
  sheets = sheets.filter((s) => s !== cur);
  cur = photo = null;
  use(EMPTY());
}

async function show(s) {
  const p = await decode(s.item.blob, s.turns);  // photos are large, so only the open sheet keeps its pixels
  stash();
  cur = s; photo = p; known = s.known;
  use(s);
  if (flat) {
    $('skipTop').value = s.skipTop; $('skipEnd').value = s.skipEnd;
    $('flatImg').src = flat.url;
    drawLines();
  }
  drawPhoto();
  go(!flat ? 'photo' : !session ? 'lines' : s.step === 'table' || !session.nextPile() ? 'table' : 'marks');
}
const openSheet = (s) => s !== cur && busy(t('Opening the sheet'), () => show(s));

/** Back to the start page for one more sheet. A photo whose lines were never looked for is dropped. */
function addSheet(sameHand) {
  known = sameHand ? learned() : [];
  if (cur && !flat) discard(); else stash();
  $('start').hidden = false; $('corners').hidden = true;
  go('photo');
}
const learned = () => (session ? [...known, ...session.examples()].slice(-3000) : known);

/** The strip of sheets under the header, shown once there is more than one to choose from. */
function drawBook() {
  const nav = $('book'), had = nav.contains(document.activeElement);
  $('saveWork').hidden = !sheets.length;
  $('steps').classList.toggle('idle', !cur);
  nav.hidden = !(sheets.length > 1 || (sheets.length && !cur));
  if (nav.hidden) { nav.replaceChildren(); return; }
  const tab = (s, i) => {
    const left = s === cur ? 0 : s.session ? s.session.units.filter((u) => u.label === null && u.box.typed === null).length : -1;
    const b = el('button', { type: 'button', textContent: s.name.trim() || t('Sheet {n}', { n: i + 1 }), onclick: () => openSheet(s) });
    if (left) b.append(el('small', { textContent: left < 0 ? t('not read yet') : t('{n} left', { n: left }) }));
    if (s === cur) b.setAttribute('aria-current', 'true');
    return b;
  };
  const add = el('button', { type: 'button', textContent: cur ? t('+ Add a sheet') : t('New sheet'), onclick: () => { if (cur) addSheet(true); } });
  if (!cur) add.setAttribute('aria-current', 'true');
  nav.replaceChildren(...sheets.map(tab), add);
  if (had) nav.querySelector('[aria-current]')?.focus();
}

// ---------- saving work to a file, and opening it again ----------

$('saveWork').addEventListener('click', () => busy(t('Saving your work'), async () => {
  keep();
  const file = await encode(sheets.map((s) => ({ ...s, read: s.session && { ...s.basis, cols: s.cols, answers: s.session.answers() } })), sheets.indexOf(cur));
  save(file, file.type, 'inktally', 'inktally-progress');
  dirty = false;
  for (const s of sheets) s.dirty = false;
  toast(t('Saved to your downloads. The file holds your photos and answers, so look after it like the paper sheets.'));
}));
for (const id of ['saved', 'useTemplate']) $(id).addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) openFiles(f, true); });

/** Adds the sheets in a saved file after any that are already here. */
async function openWork(bytes) {
  let work;
  try { work = await decodeProgress(bytes); }
  catch (e) { if (!(e instanceof FileError)) throw e; toast(t(e.message)); return false; }
  const names = tabNames([...sheets.map((s) => s.name), ...work.sheets.map((s) => s.name)]).slice(sheets.length);
  const added = [];
  for (const [i, s] of work.sheets.entries()) {
    $('busyText').textContent = work.sheets.length > 1 ? t('Opening sheet {n} of {all}', { n: i + 1, all: work.sheets.length }) : t('Opening your work');
    await new Promise((r) => setTimeout(r));
    const { read, ...rest } = s, sheet = { ...EMPTY(), ...rest, name: sheets.length ? names[i] : s.name };
    if (s.flat) sheet.flat.url = URL.createObjectURL(s.flat.jpeg);
    if (read) {
      const { answers, cols: heads, ...from } = read;
      Object.assign(sheet, { basis: from, ...cutBoxes(sheet.flat, from, heads) });
      sheet.session = new Session(sheet.boxes, s.known);
      sheet.session.restore(answers);
    }
    added.push(sheet);
  }
  const open = added[Math.max(0, work.now)];
  try { await decode(open.item.blob); }  // before anything here is put aside
  catch { toast(t('The photo in this saved work is damaged, so it could not be opened.')); return false; }
  if (cur && !flat) discard(); else stash();
  sheets.push(...added);
  await show(open);
  toast(added.length > 1 ? t('{n} sheets opened. Carry on where you left off.', { n: added.length }) : t('Your work is open. Carry on where you left off.'));
  return true;
}

// ---------- templates: the same form, another month ----------

$('saveTemplate').addEventListener('click', () => {
  const d = $('makeTemplate'), words = cols.map((col, i) => ({ col, i })).filter(({ col, i }) => col.kind === 'word' && grid.some((row) => row[i].typed));
  $('templateName').value = template?.name ?? '';
  $('templateLists').hidden = !words.length;
  // Names are usually the first column of words. Later ones tend to be remarks, which change every time.
  $('templateWords').replaceChildren(...words.map(({ col, i }, n) => {
    const box = el('input', { type: 'checkbox', checked: n === 0, value: i });
    return el('label', { className: 'tick' }, box, ` ${t('{column}: {n} filled in', { column: col.name, n: grid.filter((row) => row[i].typed).length })}`);
  }));
  d.onclose = async () => {
    const go = d.returnValue === 'ok'; d.returnValue = '';
    if (!go) return;
    const n = basis.lines.cols.length - 1, kindOf = new Map(cols.map((c) => [c.c, c]));
    const made = {
      name: $('templateName').value.trim() || t('Template'), top: basis.top, end: basis.end,
      kinds: Array.from({ length: n }, (_, c) => kindOf.get(c)?.kind ?? 'skip'), headings: Array.from({ length: n }, (_, c) => kindOf.get(c)?.name ?? null),
      lists: [...$('templateWords').querySelectorAll('input:checked')].map((x) => ({ c: cols[+x.value].c, values: trimEnd(grid.map((row) => row[+x.value].typed ?? '')) })),
      known: $('templateHand').checked ? session.examples(12) : [],
    };
    await busy(t('Saving the template'), async () => {
      const file = await encodeTemplate(made);
      download(file, file.type, `${made.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim() || 'inktally'}.inktally-template`);
      template = made; drawTemplate();
      toast(t('Template saved to your downloads. It is also in use now, for the next sheets you add.'));
    });
  };
  d.showModal();
});
$('noTemplate').addEventListener('click', () => $('makeTemplate').close());
const trimEnd = (a) => a.slice(0, a.findLastIndex((v) => v) + 1);

async function openTemplate(bytes) {
  try { template = await decodeTemplate(bytes); }
  catch (e) { if (!(e instanceof FileError)) throw e; toast(t(e.message)); return; }
  drawTemplate();
  toast(t('Template "{name}" is ready. Now add the sheet.', { name: template.name }));
  if (step === 'lines' && !session) { cur.set = null; followTemplate(); drawLines(); }
}

function drawTemplate() {
  $('inUse').hidden = !template;
  if (template) $('inUseName').textContent = t('Using the template "{name}"', { name: template.name });
}
$('dropTemplate').addEventListener('click', () => { template = null; drawTemplate(); });

/** Sets up the columns from the template, once, as soon as the sheet has the same number of them. */
function followTemplate() {
  if (!template || cur.set === template || template.kinds.length !== kinds.length) return;
  cur.set = template;
  kinds = [...template.kinds];
  $('skipTop').value = template.top; $('skipEnd').value = template.end;
  known = [...new Set([...template.known, ...known])];
}

// ---------- photo ----------

const startDemo = demo($('demo'), $('demoAgain'), DEMO, DEMO_LAYOUT);
for (const id of ['file', 'camera']) $(id).addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) openFiles(f); });
$('sample').addEventListener('click', () => {
  const [head, body] = SAMPLE.split(',');
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  openFiles([new Blob([bytes], { type: /data:(.*?);/.exec(head)[1] })]);
});
addEventListener('dragover', (e) => { e.preventDefault(); $('start').classList.add('over'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('start').classList.remove('over'); });
addEventListener('drop', (e) => {
  e.preventDefault(); $('start').classList.remove('over');
  const f = [...(e.dataTransfer?.files ?? [])];
  if (f.length) openFiles(f);
});
addEventListener('paste', (e) => {
  if (step !== 'photo' || photo) return;
  const f = [...(e.clipboardData?.files ?? [])];
  if (f.length) openFiles(f);
});

function openFiles(files, saved = false) {
  return busy(t('Opening the sheet'), async () => {
    const items = [];  // one for each page or photo: { blob, name }
    let empty = 0;
    for (const file of files) {
      const bytes = await file.arrayBuffer();
      if (isProgress(new Uint8Array(bytes))) await openWork(new Uint8Array(bytes));
      else if (isTemplate(new Uint8Array(bytes))) await openTemplate(new Uint8Array(bytes));
      else if (saved) toast(t('This file was not made by InkTally. Its files end in .inktally or .inktally-template.'));
      else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name ?? '')) {
        const pages = pagesFromPdf(new Uint8Array(bytes));
        if (!pages.length) empty++;
        items.push(...pages.map((p) => ({ blob: new Blob([p], { type: 'image/jpeg' }) })));
      } else items.push({ blob: new Blob([bytes], { type: file.type }) });  // our own copy, in case the file is moved
    }
    if (empty) toast(t('InkTally could not find a scanned page in this PDF. Save the page as a picture, or take a photo or screenshot of it.'));
    const called = (n) => (files.length === 1 ? t('Page {n}', { n }) : t('Photo {n}', { n }));
    const doc = items.length > 1 ? items.map((it, i) => Object.assign(it, { name: called(i + 1) })) : null;
    for (const it of items) if (await loadItem(it, doc)) return;
  });
}

async function decode(blob, turns = 0) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  let p = { data: g.getImageData(0, 0, w, h).data, w, h };
  for (let i = 0; i < turns % 4; i++) p = rotate90(p.data, p.w, p.h);
  return p;
}

/** Opens a page or photo as its own sheet. Work on any other sheet is kept. */
async function loadItem(item, doc) {
  const there = sheets.find((s) => s.item === item);
  if (there) { if (there !== cur) await show(there); return true; }
  let p;
  try { p = await decode(item.blob); }
  catch { toast(t('This file could not be opened as a picture. JPG, PNG and scanned PDF files work.')); return false; }
  const next = doc && cur?.doc === doc ? learned() : known;  // pages of one file are likely in the same handwriting
  let at = sheets.length;
  if (cur && !flat) { at = sheets.indexOf(cur); discard(); } else stash();
  const used = sheets.map((s) => s.name);
  let n = at + 1;
  while (used.includes(t('Sheet {n}', { n }))) n++;
  cur = { name: tabNames([...used, item.name ?? t('Sheet {n}', { n })]).at(-1), item, doc, turns: 0 };
  sheets.splice(at, 0, cur);
  photo = p; known = next;
  locate();
  return true;
}

const unopened = () => cur?.doc?.filter((it) => !sheets.some((s) => s.item === it)) ?? [];
function drawPages() {
  const { doc } = cur;
  $('pages').hidden = !doc;
  $('pages').replaceChildren(...(doc ?? []).map((it) => {
    const b = el('button', { type: 'button', className: `btn${it === cur.item ? '' : ' quiet'}`, textContent: it.name, onclick: () => busy(t('Opening the page'), () => loadItem(it, doc)) });
    if (it === cur.item) b.setAttribute('aria-current', 'true');
    return b;
  }));
}

function locate() {
  const { corners: q, found } = findTable(toGray(photo.data, photo.w, photo.h));
  corners = q;
  cur.found = found;
  drawPhoto();
  go('photo');
}

function drawPhoto() {
  $('start').hidden = true; $('corners').hidden = false;
  drawPages();
  $('cornerNote').textContent = cur.found ?? true
    ? t('InkTally thinks it found them. Drag any dot that is off.')
    : t('InkTally could not see a clear table here. Drag each dot to a corner of the table.');
  const c = $('photoCanvas');
  c.width = photo.w; c.height = photo.h;
  c.getContext('2d').putImageData(new ImageData(photo.data, photo.w, photo.h), 0, 0);
  $('photoStage').style.maxWidth = `min(1100px, calc((100vh - 220px) * ${photo.w / photo.h}))`;
  const s = $('photoSvg');
  s.setAttribute('viewBox', `0 0 ${photo.w} ${photo.h}`);
  const poly = svg('polygon', {});
  s.replaceChildren(poly);
  for (const d of $('photoStage').querySelectorAll('.dot')) d.remove();
  const names = [t('Top left corner. Use the arrow keys to move it.'), t('Top right corner. Use the arrow keys to move it.'), t('Bottom right corner. Use the arrow keys to move it.'), t('Bottom left corner. Use the arrow keys to move it.')];
  const dots = corners.map((_, i) => {
    const d = el('button', { type: 'button', className: 'dot', ariaLabel: names[i] });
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

$('rotate').addEventListener('click', () => busy(t('Turning the photo'), () => { photo = rotate90(photo.data, photo.w, photo.h); cur.turns++; locate(); }));
$('another').addEventListener('click', () => {
  if (dirty && !confirm(t('Leave this sheet? What you have filled in will be lost.'))) return;
  discard();
  addSheet(true);
});
$('home').addEventListener('click', () => { if (cur) addSheet(false); });
$('nextPage').addEventListener('click', () => { const [it] = unopened(); if (it) busy(t('Opening the page'), () => loadItem(it, cur.doc)); });
$('nextSame').addEventListener('click', () => { addSheet(true); toast(t('Ready for the next sheet. Your answers will come up as suggestions.')); });
$('nextNew').addEventListener('click', () => addSheet(false));
$('removeSheet').addEventListener('click', () => {
  if (!confirm(t('Remove "{name}" from this Excel file? What you have filled in on it will be lost.', { name: cur.name }))) return;
  const at = sheets.indexOf(cur);
  discard();
  openSheet(sheets[Math.min(at, sheets.length - 1)]);
});
$('clear').addEventListener('click', () => {
  if (anyDirty() && !confirm(sheets.length > 1 ? t('Remove all {n} sheets? What you have filled in will be lost.', { n: sheets.length }) : t('Leave this sheet? What you have filled in will be lost.'))) return;
  stash();
  for (const s of sheets) if (s.flat) URL.revokeObjectURL(s.flat.url);
  sheets = [];
  addSheet(false);
});

$('cornersOk').addEventListener('click', () => {
  if (session && dirty && !confirm(t('Find the lines again? What you have filled in will be lost.'))) return;
  busy(t('Finding the lines'), async () => {
    const f = flatten(photo.data, photo.w, photo.h, corners);
    if (!f) { toast(t('Those corners do not make a four-sided shape. Drag them back onto the table.')); return; }
    whiten(f);
    if (flat) URL.revokeObjectURL(flat.url);
    const c = new OffscreenCanvas(f.w, f.h);
    c.getContext('2d').putImageData(new ImageData(f.data, f.w, f.h), 0, 0);
    flat = { w: f.w, h: f.h, gray: toGray(f.data, f.w, f.h), jpeg: await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }) };
    flat.url = URL.createObjectURL(flat.jpeg);
    lines = findLines(flat.gray);
    session = basis = null; dirty = false;
    kinds = guessKinds();
    picked = new Set();
    $('skipTop').value = 1; $('skipEnd').value = 0;
    cur.set = null;
    followTemplate();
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
  $('gridCount').textContent = nr && nc ? t('{rows} and {columns} found', { rows: many(nr, '{n} row', '{n} rows'), columns: many(nc, '{n} column', '{n} columns') }) : t('No lines found yet');
  $('lineNote').textContent = nr && nc
    ? t('Check that each blue line sits on a ruled line. Then check the coloured strip: tap a column, or drag across several, and choose what is in them.')
    : t('Add the lines yourself with "Add across" and "Add down", or go back and move the corners.');
  $('templateNote').hidden = !template || !!session || !nc;
  if (template) {
    const at = { name: template.name, n: template.kinds.length, here: nc };
    $('templateNote').textContent = cur.set === template && template.kinds.length === nc ? t('The columns are set up from the template "{name}".', at)
      : t('The template "{name}" has {n} columns, but {here} were found here. Add or remove lines until they match, and it will be used.', at);
  }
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
      const g = svg('g', tool === 'remove' ? { tabindex: 0, role: 'button', 'aria-label': dir === 'row' ? t('Remove row line {n}', { n: i + 1 }) : t('Remove column line {n}', { n: i + 1 }) } : {});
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
function changedLines() { picked = new Set(); if (!session) followTemplate(); drawLines(); }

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
    const b = el('button', { type: 'button', className: `k-${k}`, ariaPressed: picked.has(i), ariaLabel: t('Column {n}: {kind}', { n: i + 1, kind: t(KINDS[k][0]) }), textContent: at[i + 1] - at[i] > 7 ? t(KINDS[k][0]) : i + 1 });
    b.dataset.i = i;
    b.style.left = `${at[i]}%`; b.style.width = `${at[i + 1] - at[i]}%`;
    return b;
  }));
  $('kindLegend').textContent = picked.size ? many(picked.size, '{n} column chosen: what is in it?', '{n} columns chosen: what is in them?') : t('What is in each column');
  const now = new Set([...picked].map((i) => kinds[i]));
  $('kinds').replaceChildren(...Object.entries(KINDS).map(([k, [name, tip]]) => {
    const b = el('button', { type: 'button', className: `k-${k}`, textContent: t(name), title: t(tip), disabled: !picked.size, ariaPressed: now.has(k) });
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

/** Cuts out every box that is kept. from: { lines, top, end }. heads: [{ name, kind, c }] */
function cutBoxes(flat, { lines, top, end }, heads) {
  const pts = crossings(lines, flat.w, flat.h), boxes = [], grid = [];
  const cols = heads.map((h) => ({ ...h, head: top ? boxRect(pts, top - 1, h.c) : null }));
  for (let r = top; r < lines.rows.length - 1 - end; r++) {
    grid.push(cols.map(({ kind, c }) => {
      const b = { r, c, kind, ...readBox(flat.gray, pts, r, c, kind === 'number' ? 'number' : 'mark') };
      b.rect = boxRect(pts, r, c);
      if (kind === 'word' || kind === 'count') b.pieces = [];
      boxes.push(b);
      return b;
    }));
  }
  return { cols, boxes, grid };
}

$('linesOk').addEventListener('click', () => {
  if (!kinds.some((k) => k !== 'skip')) { toast(t('Every column is set to "Leave out". Choose at least one to keep.')); return; }
  busy(t('Reading the marks'), () => {
    const before = session ? { ex: session.examples(), typed: new Map(boxes.filter((b) => b.typed !== null).map((b) => [`${b.r},${b.c}`, b.typed])), names: new Map(cols.map((c) => [c.c, c.name])), guess: new Set(boxes.filter((b) => b.guess && !b.ok).map((b) => `${b.r},${b.c}`)) } : null;
    const from = cur.set?.kinds.length === kinds.length ? cur.set : null;
    const nr = lines.rows.length - 1;
    const top = clamp(+$('skipTop').value || 0, 0, nr), end = clamp(+$('skipEnd').value || 0, 0, nr - top);
    if (top + end >= nr) { toast(t('All the rows are left out. Lower the numbers under "Rows to leave out".')); return; }
    const keep = kinds.map((k, c) => ({ kind: k, c })).filter((k) => k.kind !== 'skip');
    let n = 0;
    const main = keep.filter((k) => k.kind === 'mark' || k.kind === 'number').length;
    const heads = keep.map(({ kind, c }) => {
      const name = kind === 'count' ? t('No') : kind === 'word' ? (keep.filter((k) => k.kind === 'word').length === 1 ? t('Name') : t('Words {n}', { n: c + 1 })) : main >= 28 && main <= 31 ? String(++n) : t('Column {n}', { n: ++n });
      return { kind, c, name: before?.names.get(c) ?? (from?.kinds[c] === kind ? from.headings[c] : null) ?? name };
    });
    basis = { lines: structuredClone(lines), top, end };  // the lines may be changed later without reading again
    ({ cols, boxes, grid } = cutBoxes(flat, basis, heads));
    session = new Session(boxes, [...known, ...(before?.ex ?? [])]);
    grid.forEach((row, i) => row.forEach((b) => {
      if (b.kind === 'word') b.typed = '';
      if (b.kind === 'count') b.typed = String(i + 1);
      const old = before?.typed.get(`${b.r},${b.c}`);
      if (old !== undefined && b.kind !== 'count') { b.typed = old; b.guess = before.guess.has(`${b.r},${b.c}`); }
    }));
    if (!before) cur.names = null;
    if (!before) for (const { c, values } of from?.lists ?? []) {
      const i = cols.findIndex((col) => col.c === c && col.kind === 'word');
      if (i < 0) continue;
      // With more or fewer rows than last time, a name may sit beside the wrong marks. Those stay yellow until checked.
      const guess = values.length !== grid.length;
      grid.forEach((row, r) => { row[i].typed = values[r] ?? ''; row[i].guess = guess; });
      cur.names = { n: values.length, rows: grid.length };
    }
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
function showPile(all = false, same = all) {
  const waiting = new Set(skipped.flatMap((p) => p.units));
  // Hide skipped marks while there are others to ask about.
  for (const u of waiting) if (u.label !== null) waiting.delete(u);
  const hold = [...waiting].map((u) => [u.box, u.box.typed]);
  for (const [b] of hold) b.typed ??= '\u0000';
  const next = session.nextPile();
  for (const [b, t] of hold) b.typed = t;
  if (!same || !pile) { pile = next; strays = new Set(); }
  const total = session.units.length, left = session.units.filter((u) => u.label === null && u.box.typed === null).length;
  $('meter').firstElementChild.style.width = `${total ? (total - left) / total * 100 : 100}%`;
  $('progressText').textContent = many(total, '{done} of {n} mark read', '{done} of {n} marks read', { done: total - left });
  $('undo').disabled = !session.history.length;
  const form = $('answerForm');
  if (!pile) {
    if (step === 'marks') {
      const n = waiting.size;
      go('table');
      toast(n ? many(n, 'Done. {n} skipped mark left, shown in yellow. Go back to Marks to answer it.', 'Done. {n} skipped marks left, shown in yellow. Go back to Marks to answer them together.') : t('Every mark is read. Give the table a last look.'));
    }
    return;
  }
  const n = pile.units.length, digits = pile.kind === 'number';
  $('pileTitle').textContent = pile.hint === '' ? t('Leave these empty too?')
    : pile.hint !== null ? (n === 1 ? t('Is this "{hint}"?', { hint: pile.hint }) : t('Are these {n} all "{hint}"?', { n, hint: pile.hint }))
      : n === 1 ? t('One on its own') : digits ? t('{n} digits that look alike', { n }) : t('{n} marks that look alike', { n });
  $('pileNote').textContent = n === 1 ? t('Type what it says. If it is only a smudge, leave it empty.') : t('The least alike come first. Tap any that do not belong, and InkTally will ask about them again.');
  $('pileStack').style.setProperty('--depth', n === 1 ? 0 : clamp(Math.round(Math.log2(n)), 1, 7));
  const shown = all ? pile.units : pile.units.slice(0, SHOW);
  const wide = Math.max(...shown.slice(0, 40).map((u) => { const r = unitRect(u); return r.w / r.h; }));
  const tileW = clamp(Math.round(58 * wide) + 10, 56, 190);
  $('tiles').style.setProperty('--tile', `${tileW}px`);
  $('tiles').replaceChildren(...shown.map((u, i) => {
    const at = { row: grid.findIndex((g) => g.includes(u.box)) + 1, column: cols.find((c) => c.c === u.box.c).name, n: u.at + 1 };
    const says = digits ? t('Row {row}, {column}, digit {n}. Tap if it does not belong.', at) : t('Row {row}, {column}. Tap if it does not belong.', at);
    const b = el('button', { type: 'button', className: 'tile', ariaPressed: strays.has(u), ariaLabel: says }, picture(unitRect(u), tileW - 6, 58));
    b.dataset.i = i;
    return b;
  }));
  $('showAll').hidden = shown.length === n;
  $('showAll').textContent = t('Show all {n}', { n });
  if (!same) $('answer').value = pile.hint ?? '';
  const used = [...new Set(session.units.filter((u) => u.label && u.kind === pile.kind).map((u) => u.label))];
  $('used').replaceChildren(...used.map((l) => el('button', { type: 'button', textContent: l, onclick: () => { $('answer').value = l; fillText(); form.requestSubmit(); } })));
  fillText();
  if (matchMedia('(pointer: fine)').matches) { $('answer').focus(); $('answer').select(); }
}
function fillText() {
  const n = pile.units.length - strays.size, v = $('answer').value.trim();
  $('fill').textContent = t('Fill in {n}', { n });
  // An empty answer is a separate button, so a stray Enter cannot wipe out a pile.
  $('fill').disabled = !v || !n;
  $('smudge').textContent = n === 1 ? t('Leave this one empty') : t('Leave these empty');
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
    const input = el('input', { value: col.name, ariaLabel: t('Name of column {n}', { n: i + 1 }) });
    input.addEventListener('input', () => { col.name = input.value; dirty = true; });
    const th = el('th', { className: `${col.kind === 'word' ? 'word' : ''}${i === stick ? ' stick' : ''}` });
    if (col.head && col.kind !== 'count') th.append(picture(col.head, pic[col.kind][0], 26));
    th.append(input);
    if (col.kind === 'word') {
      const fill = el('div', { className: 'colfill' }, el('button', { type: 'button', className: 'link', textContent: t('Paste a list'), onclick: () => pasteList(i) }));
      th.append(fill);
    }
    return th;
  }));
  const body = grid.map((row, r) => el('tr', {}, ...row.map((b, c) => {
    const input = el('input', { value: value(b) ?? '', ariaLabel: t('Row {row}, {column}', { row: r + 1, column: cols[c].name }) });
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
  const at = { who: name || t('Row {n}', { n: +r + 1 }), column: cols[+c].name };
  $('loupeText').textContent = unsure(b) ? t('{who}, {column}. Check this one, then press Enter.', at) : t('{who}, {column}', at);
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
    if (unsure(b)) { setCell(+r, +c, e.target.value); summary(); if (!nextCheck()) toast(t('Nothing left to check.')); } else to(+r + 1, +c);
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
  const boxes = many(n, '{n} box', '{n} boxes');
  toast(over > 0 ? many(over, 'Filled {boxes}. The list has {n} more line than the table has rows, so check they line up.', 'Filled {boxes}. The list has {n} more lines than the table has rows, so check they line up.', { boxes }) : t('Filled {boxes}.', { boxes }));
}
function pasteList(c) {
  const d = $('paste');
  $('pasteTitle').textContent = t('Paste a list into "{column}"', { column: cols[c].name });
  $('pasteText').value = grid.map((r) => r[c].typed ?? '').join('\n').trimEnd();
  d.onclose = () => { if (d.returnValue === 'ok') { cur.names = null; fillFrom(0, c, $('pasteText').value); } d.returnValue = ''; };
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
/** Every sheet whose marks have been read, ready for Excel. */
const finished = () => sheets.filter((s) => (s === cur ? session : s.session)).map((s) => (s === cur ? { name: s.name, cols, rows: tidy() } : {
  name: s.name, cols: s.cols,
  rows: s.grid.map((row) => row.map((b) => { const v = s.session.value(b); return { v, check: (v === null || s.doubts?.has(b)) && !b.ok }; })),
}));
$('sheetName').addEventListener('input', () => { cur.name = $('sheetName').value; dirty = true; drawBook(); summary(); });
function summary() {
  const n = grid.flat().filter(unsure).length;
  $('tableTitle').textContent = t('{rows}, {columns}', { rows: many(grid.length, '{n} row', '{n} rows'), columns: many(cols.length, '{n} column', '{n} columns') });
  $('nextCheck').hidden = !n;
  $('nextCheck').textContent = t('Check {n} in yellow', { n });
  $('tableNote').textContent = sentences([
    ...(n ? [t('Yellow boxes were skipped, or look more like a different answer. They stay yellow in Excel until you check them.')] : []),
    ...(cur.names ? [cur.names.n === cur.names.rows ? t('The names came from your template. Check each one against the handwriting.')
      : t('The names came from your template, but it lists {n} and this sheet has {rows} rows. Check each one against the handwriting.', cur.names)]
      : cols.some((c) => c.kind === 'word') ? [t('Names and notes are not read for you: type them, or paste a list.')] : []),
    t('You can retype any box or heading.'),
  ]);
  const tables = finished(), several = tables.length > 1;
  $('nameRow').hidden = $('removeSheet').hidden = sheets.length < 2;
  if ($('sheetName').value !== cur.name) $('sheetName').value = cur.name;
  $('saveXlsx').textContent = several ? t('Download Excel, {n} sheets', { n: tables.length }) : t('Download Excel');
  $('saveCsv').textContent = several ? t('CSV of this sheet') : t('Download CSV');
  $('clear').textContent = sheets.length > 1 ? t('Remove all sheets and start again') : t('Remove this sheet and start again');
  const [page] = unopened();
  $('nextPage').hidden = !page;
  if (page) $('nextPage').textContent = t('Next: {name}', { name: page.name });
  const draw = (s, title) => {
    const table = el('table', { className: s.id === 'columns' ? '' : 'summed' });
    for (const row of s.rows) table.append(el('tr', {}, ...row.map((x, i) => el(row === s.rows[0] ? 'th' : 'td', { textContent: typeof x === 'object' ? x.v : x, className: i < s.freeze[1] || !i ? 'lead' : '' }))));
    return [el('h3', { textContent: title }), el('div', { className: 'scroll' }, table)];
  };
  $('totals').replaceChildren(
    ...(several ? combine(tables, t).slice(tables.length).filter((s) => s.id !== 'rows').flatMap((s) => draw(s, s.id === 'columns' ? t('Column totals, all sheets') : s.name)) : []),
    ...report(cols, tidy(), t).slice(1).flatMap((s) => draw(s, several ? t('{name}, this sheet', { name: s.name }) : s.name)),
  );
}

function download(data, type, name) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function save(data, type, ext, name = 'inktally') {
  const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, '0')).join('-');
  download(data, type, `${name}-${day}.${ext}`);
}
$('saveXlsx').addEventListener('click', () => busy(t('Making the Excel file'), () => {
  // A sheet left halfway has not had its last check for odd ones out.
  for (const s of sheets) if (s !== cur && s.session) s.doubts ??= s.session.doubts();
  const tables = finished(), missing = sheets.length - tables.length;
  save(workbook(tables.length > 1 ? combine(tables, t) : report(cols, tidy(), t)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx');
  dirty = false;
  for (const s of sheets) s.dirty = false;
  if (missing) toast(many(missing, '{n} sheet is not in this file, because its marks have not been read yet.', '{n} sheets are not in this file, because their marks have not been read yet.'));
}));
$('saveCsv').addEventListener('click', () => { save(csv(cols, tidy()), 'text/csv;charset=utf-8', 'csv'); dirty = false; });

go('photo');
