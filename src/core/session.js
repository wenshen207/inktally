// The labelling session: which marks are in which pile, and what each one says.
import { describe, distance } from './features.js';
import { cluster } from './cluster.js';

export const JOIN = { mark: 0.48, number: 0.48 };  // how alike marks must be to share a pile
export const HINT = 0.5;                           // how alike to a known mark before we suggest its answer
export const HINT_BIG = 0.42;                      // stricter for a whole pile: it may be an answer nobody has given yet
const PILE = 4;                                    // piles smaller than this are gathered by suggestion

export class Session {
  /** boxes: [{ r, c, kind, box, ink, pieces }]. known: [{ kind, f, label }] from earlier sheets. */
  constructor(boxes, known = []) {
    this.boxes = boxes;
    this.known = known;
    this.units = [];
    this.history = [];
    for (const b of boxes) {
      b.units = b.pieces.map((piece, at) => {
        const u = { box: b, at, piece, kind: b.kind, f: describe(b.box, b.ink, piece), label: null, hint: null, hintD: Infinity, not: null, near: null };
        this.units.push(u);
        return u;
      });
      b.typed = null;
    }
    for (const kind of ['mark', 'number']) {
      const us = this.units.filter((u) => u.kind === kind);
      cluster(us.map((u) => u.f), JOIN[kind]).forEach((g, i) => { us[i].group = `${kind}${g}`; });
    }
    for (const k of known) this.#suggest(k.f, k.label, k.kind);
  }

  #suggest(f, label, kind) {
    for (const u of this.units) {
      if (u.label !== null || u.kind !== kind || u.not?.has(label)) continue;
      const d = distance(u.f, f);
      if (d < u.hintD) { u.hintD = d; u.hint = label; }
    }
  }

  #resuggest(u) {
    u.hint = null; u.hintD = Infinity;
    const see = (f, label) => {
      if (u.not?.has(label)) return;
      const d = distance(u.f, f);
      if (d < u.hintD) { u.hintD = d; u.hint = label; }
    };
    for (const k of this.known) if (k.kind === u.kind) see(k.f, k.label);
    for (const v of this.units) if (v.label !== null && v.kind === u.kind) see(v.f, v.label);
  }

  /** The most useful pile to ask about next, or null when everything is labelled. */
  nextPile() {
    const groups = new Map(), hints = new Map();
    for (const u of this.units) {
      if (u.label !== null || u.box.typed !== null) continue;
      if (!groups.has(u.group)) groups.set(u.group, []);
      groups.get(u.group).push(u);
    }
    let best = null;
    const consider = (units, hint) => {
      // New shapes first: every answer makes the later suggestions better.
      const rank = (hint === null ? 1e6 * (units.length >= PILE) : 0) + units.length;
      if (!best || rank > best.rank) best = { units, hint, rank };
    };
    for (const units of groups.values()) {
      const votes = new Map(), limit = units.length >= PILE ? HINT_BIG : HINT;
      for (const u of units) if (u.hint !== null && u.hintD < limit) votes.set(u.hint, (votes.get(u.hint) ?? 0) + 1);
      const [top, second] = [...votes].sort((a, b) => b[1] - a[1]);
      if (top && top[1] >= units.length * 0.35 && top[1] >= 2 * (second?.[1] ?? 0)) {
        const key = `${units[0].kind} ${top[0]}`;
        if (!hints.has(key)) hints.set(key, { label: top[0], units: [] });
        hints.get(key).units.push(...units);
      } else consider(units, null);
    }
    for (const h of hints.values()) consider(h.units, h.label);
    if (!best) return null;
    // Least certain first, so a stray is easy to spot.
    if (best.hint !== null) best.units.sort((a, b) => b.hintD - a.hintD);
    else {
      const mid = centre(best.units);
      const d = new Map(best.units.map((u) => [u, distance(u.f, mid)]));
      best.units.sort((a, b) => d.get(b) - d.get(a));
    }
    return { units: best.units, hint: best.hint, kind: best.units[0].kind };
  }

  /** Give a pile its answer. Strays go back to be asked about again. */
  label(pile, label, strays = []) {
    const out = new Set(strays);
    const done = pile.units.filter((u) => !out.has(u));
    this.history.push({ done, strays: [...out].map((u) => ({ u, group: u.group, not: u.not && new Set(u.not) })) });
    for (const u of done) u.label = label;
    for (const u of out) {
      (u.not ??= new Set()).add(label);
      u.group = alone(u);
      this.#resuggest(u);
    }
    for (const u of done) this.#suggest(u.f, label, u.kind);
    return done.length;
  }

  undo() {
    const last = this.history.pop();
    if (!last) return null;
    for (const u of last.done) u.label = null;
    for (const { u, group, not } of last.strays) { u.group = group; u.not = not; }
    for (const u of this.units) if (u.label === null) this.#resuggest(u);
    return last;
  }

  /** What a box says. null = not read yet. */
  value(b) {
    if (b.typed !== null) return b.typed;
    if (b.units.some((u) => u.label === null)) return null;
    return b.units.map((u) => u.label).join('');
  }

  /** Every answer so far, box by box, as plain data. Undo is not kept. */
  answers() {
    return this.boxes.map((b) => ({
      typed: b.typed, ok: !!b.ok, ...(b.guess && { guess: true }), value: this.value(b), units: b.units.map((u) => u.label),
      ...(b.units.some((u) => u.not) && { not: b.units.map((u) => (u.not ? [...u.not] : null)) }),
    }));
  }

  /** Puts back what answers() gave, on the same boxes. */
  restore(answers) {
    answers.forEach((a, i) => {
      const b = this.boxes[i];
      b.typed = a.typed; b.ok = a.ok; b.guess = !!a.guess;
      if (a.units.length !== b.units.length) {
        // A newer InkTally may cut a box up differently. Keep what it said.
        b.typed ??= a.value;
        return;
      }
      b.units.forEach((u, j) => {
        u.label = a.units[j];
        if (a.not?.[j]) { u.not = new Set(a.not[j]); u.group = alone(u); }
      });
    });
    for (const u of this.units) if (u.label === null) this.#resuggest(u);
  }

  /** Boxes worth a second look: their mark looks more like a different answer, or they were filled in on a guess. */
  doubts() {
    const out = new Set(this.boxes.filter((b) => b.guess && !b.ok));
    for (const kind of ['mark', 'number']) {
      const us = this.units.filter((u) => u.kind === kind && u.label && u.box.typed === null);
      const step = Math.max(1, us.length / 1500);
      const others = Array.from({ length: Math.min(us.length, 1500) }, (_, i) => us[Math.floor(i * step)]);
      for (const u of us) {
        const near = [];
        for (const v of others) {
          if (v === u) continue;
          const d = distance(u.f, v.f);
          if (near.length < 5) { near.push([d, v.label]); near.sort((a, b) => a[0] - b[0]); }
          else if (d < near[4][0]) { near[4] = [d, v.label]; near.sort((a, b) => a[0] - b[0]); }
        }
        if (near.length < 3) continue;
        const agree = near.filter(([, l]) => l === u.label).length;
        if (agree < near.length / 2) out.add(u.box);
      }
    }
    return out;
  }

  /** A few typical examples of each answer, to recognise this handwriting next time. */
  examples(per = 30) {
    const by = new Map();
    for (const u of this.units) {
      if (u.label === null || u.box.typed !== null) continue;
      const k = `${u.kind} ${u.label}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(u);
    }
    const out = [];
    for (const us of by.values()) {
      const step = Math.max(1, us.length / per);
      for (let i = 0; i < us.length && out.length < 5000; i += step) {
        const u = us[Math.floor(i)];
        out.push({ kind: u.kind, label: u.label, f: u.f });
      }
    }
    return out;
  }
}

/** A stray is asked about by itself, not with the pile it came from. */
const alone = (u) => `${u.kind}-stray-${u.box.r}-${u.box.c}-${u.at}`;

function centre(units) {
  const m = new Float32Array(units[0].f.length);
  for (const u of units) for (let i = 0; i < m.length; i++) m[i] += u.f[i] / units.length;
  return m;
}
