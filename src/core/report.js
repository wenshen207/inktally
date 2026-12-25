// Turns the finished table into sheets: the table itself, and totals with live formulas.
import { colName, isNumber, tabNames, STYLE } from './xlsx.js';

const num = (v) => (isNumber(v) ? Number(v) : v);
// Excel treats * ? ~ as wildcards when counting.
const criterion = (s) => `"=${s.replace(/[~*?]/g, '~$&').replace(/"/g, '""')}"`;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const isText = (col) => col.kind === 'word' || col.kind === 'count';
const which = (cols, test) => cols.map((_, c) => c).filter((c) => test(cols[c]));
const isMark = (col) => col.kind === 'mark', isNum = (col) => col.kind === 'number';
const asIs = (text) => text;
// Formulas need quotes round a tab name unless it is one plain word.
const tabRef = (name) => (/^[A-Za-z]+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
const head = (v) => ({ v, s: STYLE.head });
const amount = (x) => (x.v && isNumber(x.v) ? Number(x.v) : 0);

/** Every different answer in the mark columns, most common first. tables: [{ cols, rows }] */
function codesIn(tables) {
  const codes = new Map();
  for (const { cols, rows } of tables) {
    const marks = which(cols, isMark);
    for (const row of rows) for (const c of marks) {
      const v = row[c].v;
      if (!v) continue;
      const k = v.toLowerCase();
      if (codes.has(k)) codes.get(k).n++; else codes.set(k, { v, n: 1 });
    }
  }
  return [...codes.values()].sort((a, b) => b.n - a.n).map((k) => k.v);
}

/** One row's totals as live formulas: how many of each code, then how many empty. */
function countRow(tab, cols, rows, r, codes) {
  const marks = which(cols, isMark), spans = runs(marks);
  const sum = (fn, crit = '') => spans.map(([a, b]) => `${fn}(${tab}!${colName(a)}${r + 2}:${colName(b)}${r + 2}${crit})`).join('+');
  return [
    ...codes.map((k) => ({ f: sum('COUNTIF', `,${criterion(k)}`), v: marks.filter((c) => same(rows[r][c].v ?? '', k)).length })),
    { f: sum('COUNTBLANK'), v: marks.filter((c) => !rows[r][c].v).length },
  ];
}

/** A last row that adds up everything above it, from column `lead` on. */
function footer(out, lead, t) {
  const foot = Array.from({ length: lead }, (_, i) => (i === 0 ? { v: t('All'), s: STYLE.total } : ''));
  for (let c = lead; c < out[0].length; c++) foot.push({ f: `SUM(${colName(c)}2:${colName(c)}${out.length})`, v: out.slice(1).reduce((s, row) => s + row[c].v, 0), s: STYLE.total });
  return foot;
}

// Chinese, Japanese and Korean letters take up two places.
const span = (s) => s.length + (s.match(/[\u2e80-\uffef]/g)?.length ?? 0);
const width = (cols, rows, c) => Math.min(40, Math.max(5, 2 + Math.max(span(cols[c].name), ...rows.map((r) => span(r[c].v ?? '')))));
const codeWidths = (codes) => [...codes.map((k) => Math.max(7, span(k) + 2)), 8];

function tableSheet(name, cols, rows) {
  const table = [cols.map((c) => head(c.name))];
  for (const row of rows) table.push(row.map((x) => (x.check ? { v: num(x.v ?? ''), s: STYLE.check } : num(x.v ?? ''))));
  const lead = cols.findIndex((c) => !isText(c));
  return { name, rows: table, widths: cols.map((_, c) => width(cols, rows, c)), freeze: [1, Math.max(0, lead)] };
}

/**
 * The Excel sheets for one table.
 * cols: [{ name, kind: 'mark'|'number'|'word'|'count' }]
 * rows: [[{ v: string|null, check: boolean }]]   v null = not read yet
 * t: translates the headings and tab names
 */
export function report(cols, rows, t = asIs) {
  const main = t('Table'), tab = tabRef(main);
  const sheets = [tableSheet(main, cols, rows)];
  if (cols.some(isMark)) {
    const words = which(cols, isText), codes = codesIn([{ cols, rows }]);
    const out = [[...words.map((c) => head(cols[c].name)), ...codes.map(head), head(t('Empty'))]];
    rows.forEach((row, r) => out.push([...words.map((c) => num(row[c].v ?? '')), ...countRow(tab, cols, rows, r, codes)]));
    out.push(footer(out, words.length, t));
    sheets.push({ id: 'rows', name: t('Totals'), rows: out, widths: [...words.map((c) => width(cols, rows, c)), ...codeWidths(codes)], freeze: [1, words.length] });
  }
  const nums = which(cols, isNum);
  if (nums.length) {
    const out = [[head(t('Column')), head(t('Total'))]];
    for (const c of nums) out.push([cols[c].name, { f: `SUM(${tab}!${colName(c)}2:${colName(c)}${rows.length + 1})`, v: rows.reduce((s, r) => s + amount(r[c]), 0) }]);
    sheets.push({ id: 'columns', name: t('Column totals'), rows: out, widths: [18, 12], freeze: [1, 0] });
  }
  return sheets;
}

/** Gives columns that share a name one key, so "Qty" lines up across sheets. A second "Qty" on one sheet stays apart. */
function keyed(cols, test) {
  const seen = new Map();
  return which(cols, test).map((c) => {
    const k = cols[c].name.trim().toLowerCase(), n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return { c, key: `${k} ${n}`, name: cols[c].name };
  });
}
function lineUp(lists) {
  const all = new Map();
  for (const list of lists) for (const { key, name } of list) if (!all.has(key)) all.set(key, name);
  return [...all];
}

/**
 * The Excel sheets for several tables in one file: each table on its own tab, then totals across all of them.
 * tables: [{ name, cols, rows }]
 */
export function combine(tables, t = asIs) {
  const [rowsTab, sheetsTab, columnsTab] = tabNames([t('Totals'), t('Totals by sheet'), t('Column totals')]);
  const names = tabNames(tables.map((x) => x.name), [rowsTab, sheetsTab, columnsTab]);
  const all = tables.map((x, i) => ({ ...x, name: names[i], tab: `'${names[i].replace(/'/g, "''")}'` }));
  const sheets = all.map((x) => tableSheet(x.name, x.cols, x.rows));
  const nameWidth = Math.max(8, ...names.map((n) => span(n) + 2));

  const marked = all.filter((x) => x.cols.some(isMark));
  if (marked.length) {
    const codes = codesIn(marked);
    const words = marked.map((x) => keyed(x.cols, isText)), labels = lineUp(words), lead = 1 + labels.length;
    const out = [[head(t('Sheet')), ...labels.map(([, name]) => head(name)), ...codes.map(head), head(t('Empty'))]];
    const by = [[head(t('Sheet')), ...codes.map(head), head(t('Empty'))]];
    marked.forEach((x, i) => {
      const first = out.length;
      x.rows.forEach((row, r) => out.push([x.name,
        ...labels.map(([key]) => { const w = words[i].find((x) => x.key === key); return w ? num(row[w.c].v ?? '') : ''; }),
        ...countRow(x.tab, x.cols, x.rows, r, codes)]));
      by.push([x.name, ...by[0].slice(1).map((_, j) => {
        const L = colName(lead + j);
        return { f: `SUM(${tabRef(rowsTab)}!${L}${first + 1}:${L}${out.length})`, v: out.slice(first).reduce((s, row) => s + row[lead + j].v, 0) };
      })]);
    });
    out.push(footer(out, lead, t));
    by.push(footer(by, 1, t));
    const labelWidth = ([key, name]) => Math.max(span(name) + 2, ...marked.map((x, i) => { const w = words[i].find((x) => x.key === key); return w ? width(x.cols, x.rows, w.c) : 5; }));
    sheets.push({ id: 'rows', name: rowsTab, rows: out, widths: [nameWidth, ...labels.map(labelWidth), ...codeWidths(codes)], freeze: [1, lead] });
    sheets.push({ id: 'sheets', name: sheetsTab, rows: by, widths: [nameWidth, ...codeWidths(codes)], freeze: [1, 1] });
  }

  const counted = all.filter((x) => x.cols.some(isNum));
  if (counted.length) {
    const nums = counted.map((x) => keyed(x.cols, isNum));
    const out = [[head(t('Column')), ...counted.map((x) => head(x.name)), head(t('All'))]];
    for (const [key, name] of lineUp(nums)) {
      const row = counted.map((x, i) => {
        const at = nums[i].find((n) => n.key === key);
        return at ? { f: `SUM(${x.tab}!${colName(at.c)}2:${colName(at.c)}${x.rows.length + 1})`, v: x.rows.reduce((s, r) => s + amount(r[at.c]), 0) } : '';
      });
      out.push([name, ...row, { f: `SUM(B${out.length + 1}:${colName(counted.length)}${out.length + 1})`, v: row.reduce((s, x) => s + (x.v ?? 0), 0), s: STYLE.total }]);
    }
    sheets.push({ id: 'columns', name: columnsTab, rows: out, widths: [18, ...counted.map((x) => Math.max(12, span(x.name) + 2)), 12], freeze: [1, 1] });
  }
  return sheets;
}

function runs(a) {
  const out = [];
  for (const c of a) { if (out.length && out.at(-1)[1] === c - 1) out.at(-1)[1] = c; else out.push([c, c]); }
  return out;
}

export function csv(cols, rows) {
  const q = (s) => {
    // A cell starting with = + - @ would run as a formula when the file is opened.
    const v = /^[=+@\t\r]/.test(s) || (/^-/.test(s) && !isNumber(s)) ? `'${s}` : s;
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  return '\ufeff' + [cols.map((c) => c.name), ...rows.map((r) => r.map((x) => x.v ?? ''))].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
