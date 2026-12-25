// Turns the finished table into sheets: the table itself, and totals with live formulas.
import { colName, isNumber, tabNames, STYLE } from './xlsx.js';

const num = (v) => (isNumber(v) ? Number(v) : v);
// Excel treats * ? ~ as wildcards when counting.
const criterion = (s) => `"=${s.replace(/[~*?]/g, '~$&').replace(/"/g, '""')}"`;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const isText = (col) => col.kind === 'word' || col.kind === 'count';
const which = (cols, test) => cols.map((_, c) => c).filter((c) => test(cols[c]));
const isMark = (col) => col.kind === 'mark', isNum = (col) => col.kind === 'number';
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
function footer(out, lead) {
  const foot = Array.from({ length: lead }, (_, i) => (i === 0 ? { v: 'All', s: STYLE.total } : ''));
  for (let c = lead; c < out[0].length; c++) foot.push({ f: `SUM(${colName(c)}2:${colName(c)}${out.length})`, v: out.slice(1).reduce((s, row) => s + row[c].v, 0), s: STYLE.total });
  return foot;
}

const width = (cols, rows, c) => Math.min(40, Math.max(5, 2 + Math.max(cols[c].name.length, ...rows.map((r) => (r[c].v ?? '').length))));
const codeWidths = (codes) => [...codes.map((k) => Math.max(7, k.length + 2)), 8];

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
 */
export function report(cols, rows) {
  const sheets = [tableSheet('Table', cols, rows)];
  if (cols.some(isMark)) {
    const words = which(cols, isText), codes = codesIn([{ cols, rows }]);
    const out = [[...words.map((c) => head(cols[c].name)), ...codes.map(head), head('Empty')]];
    rows.forEach((row, r) => out.push([...words.map((c) => num(row[c].v ?? '')), ...countRow('Table', cols, rows, r, codes)]));
    out.push(footer(out, words.length));
    sheets.push({ name: 'Totals', rows: out, widths: [...words.map((c) => width(cols, rows, c)), ...codeWidths(codes)], freeze: [1, words.length] });
  }
  const nums = which(cols, isNum);
  if (nums.length) {
    const out = [[head('Column'), head('Total')]];
    for (const c of nums) out.push([cols[c].name, { f: `SUM(Table!${colName(c)}2:${colName(c)}${rows.length + 1})`, v: rows.reduce((s, r) => s + amount(r[c]), 0) }]);
    sheets.push({ name: 'Column totals', rows: out, widths: [18, 12], freeze: [1, 0] });
  }
  return sheets;
}

export const OVERALL = { rows: 'Totals', sheets: 'Totals by sheet', columns: 'Column totals' };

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
export function combine(tables) {
  const names = tabNames(tables.map((t) => t.name), Object.values(OVERALL));
  const all = tables.map((t, i) => ({ ...t, name: names[i], tab: `'${names[i].replace(/'/g, "''")}'` }));
  const sheets = all.map((t) => tableSheet(t.name, t.cols, t.rows));
  const nameWidth = Math.max(8, ...names.map((n) => n.length + 2));

  const marked = all.filter((t) => t.cols.some(isMark));
  if (marked.length) {
    const codes = codesIn(marked);
    const words = marked.map((t) => keyed(t.cols, isText)), labels = lineUp(words), lead = 1 + labels.length;
    const out = [[head('Sheet'), ...labels.map(([, name]) => head(name)), ...codes.map(head), head('Empty')]];
    const by = [[head('Sheet'), ...codes.map(head), head('Empty')]];
    marked.forEach((t, i) => {
      const first = out.length;
      t.rows.forEach((row, r) => out.push([t.name,
        ...labels.map(([key]) => { const w = words[i].find((x) => x.key === key); return w ? num(row[w.c].v ?? '') : ''; }),
        ...countRow(t.tab, t.cols, t.rows, r, codes)]));
      by.push([t.name, ...by[0].slice(1).map((_, j) => {
        const L = colName(lead + j);
        return { f: `SUM(${OVERALL.rows}!${L}${first + 1}:${L}${out.length})`, v: out.slice(first).reduce((s, row) => s + row[lead + j].v, 0) };
      })]);
    });
    out.push(footer(out, lead));
    by.push(footer(by, 1));
    const labelWidth = ([key, name]) => Math.max(name.length + 2, ...marked.map((t, i) => { const w = words[i].find((x) => x.key === key); return w ? width(t.cols, t.rows, w.c) : 5; }));
    sheets.push({ name: OVERALL.rows, rows: out, widths: [nameWidth, ...labels.map(labelWidth), ...codeWidths(codes)], freeze: [1, lead] });
    sheets.push({ name: OVERALL.sheets, rows: by, widths: [nameWidth, ...codeWidths(codes)], freeze: [1, 1] });
  }

  const counted = all.filter((t) => t.cols.some(isNum));
  if (counted.length) {
    const nums = counted.map((t) => keyed(t.cols, isNum));
    const out = [[head('Column'), ...counted.map((t) => head(t.name)), head('All')]];
    for (const [key, name] of lineUp(nums)) {
      const row = counted.map((t, i) => {
        const x = nums[i].find((n) => n.key === key);
        return x ? { f: `SUM(${t.tab}!${colName(x.c)}2:${colName(x.c)}${t.rows.length + 1})`, v: t.rows.reduce((s, r) => s + amount(r[x.c]), 0) } : '';
      });
      out.push([name, ...row, { f: `SUM(B${out.length + 1}:${colName(counted.length)}${out.length + 1})`, v: row.reduce((s, x) => s + (x.v ?? 0), 0), s: STYLE.total }]);
    }
    sheets.push({ name: OVERALL.columns, rows: out, widths: [18, ...counted.map((t) => Math.max(12, t.name.length + 2)), 12], freeze: [1, 1] });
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
