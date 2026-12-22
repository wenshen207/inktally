// Turns the finished table into sheets: the table itself, and totals with live formulas.
import { colName, isNumber, STYLE } from './xlsx.js';

const num = (v) => (isNumber(v) ? Number(v) : v);
// Excel treats * ? ~ as wildcards when counting.
const criterion = (s) => `"=${s.replace(/[~*?]/g, '~$&').replace(/"/g, '""')}"`;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * cols: [{ name, kind: 'mark'|'number'|'word'|'count' }]
 * rows: [[{ v: string|null, check: boolean }]]   v null = not read yet
 */
export function report(cols, rows) {
  const last = rows.length + 1;
  const table = [cols.map((c) => ({ v: c.name, s: STYLE.head }))];
  for (const row of rows) table.push(row.map((x) => (x.check ? { v: num(x.v ?? ''), s: STYLE.check } : num(x.v ?? ''))));
  const text = (c) => cols[c].kind === 'word' || cols[c].kind === 'count';
  const width = (c) => Math.min(40, Math.max(5, 2 + Math.max(cols[c].name.length, ...rows.map((r) => (r[c].v ?? '').length))));
  const lead = cols.findIndex((_, c) => !text(c));
  const sheets = [{ name: 'Table', rows: table, widths: cols.map((_, c) => width(c)), freeze: [1, Math.max(0, lead)] }];

  const words = cols.map((_, c) => c).filter(text);
  const label = words.map((c) => ({ v: cols[c].name, s: STYLE.head }));
  const plain = (r) => words.map((c) => num(rows[r][c].v ?? ''));

  const marks = cols.map((_, c) => c).filter((c) => cols[c].kind === 'mark');
  if (marks.length) {
    const codes = [];
    for (const row of rows) for (const c of marks) {
      const v = row[c].v;
      if (v && !codes.some((k) => same(k.v, v))) codes.push({ v, n: 0 });
    }
    for (const k of codes) for (const row of rows) for (const c of marks) if (row[c].v && same(row[c].v, k.v)) k.n++;
    codes.sort((a, b) => b.n - a.n);
    const spans = runs(marks);
    const count = (r, crit, test) => ({
      f: spans.map(([a, b]) => `COUNTIF(Table!${colName(a)}${r + 2}:${colName(b)}${r + 2},${crit})`).join('+'),
      v: marks.filter((c) => test(rows[r][c].v ?? '')).length,
    });
    const out = [[...label, ...codes.map((k) => ({ v: k.v, s: STYLE.head })), { v: 'Empty', s: STYLE.head }]];
    rows.forEach((_, r) => out.push([...plain(r),
      ...codes.map((k) => count(r, criterion(k.v), (v) => same(v, k.v))),
      { f: spans.map(([a, b]) => `COUNTBLANK(Table!${colName(a)}${r + 2}:${colName(b)}${r + 2})`).join('+'), v: marks.filter((c) => !rows[r][c].v).length }]));
    const foot = words.map((_, i) => (i === 0 ? { v: 'All', s: STYLE.total } : ''));
    for (let i = 0; i <= codes.length; i++) {
      const c = words.length + i, L = colName(c);
      foot.push({ f: `SUM(${L}2:${L}${last})`, v: out.slice(1).reduce((s, row) => s + row[c].v, 0), s: STYLE.total });
    }
    out.push(foot);
    sheets.push({ name: 'Totals', rows: out, widths: [...words.map(width), ...codes.map((k) => Math.max(7, k.v.length + 2)), 8], freeze: [1, words.length] });
  }

  const nums = cols.map((_, c) => c).filter((c) => cols[c].kind === 'number');
  if (nums.length) {
    const val = (x) => (x.v && isNumber(x.v) ? Number(x.v) : 0);
    const out = [[{ v: 'Column', s: STYLE.head }, { v: 'Total', s: STYLE.head }]];
    for (const c of nums) out.push([cols[c].name, { f: `SUM(Table!${colName(c)}2:${colName(c)}${last})`, v: rows.reduce((s, r) => s + val(r[c]), 0) }]);
    sheets.push({ name: 'Column totals', rows: out, widths: [18, 12], freeze: [1, 0] });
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
