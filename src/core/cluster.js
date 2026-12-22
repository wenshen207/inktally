import { distance } from './features.js';

const MAX = 2500;

/**
 * Average-linkage grouping. Returns a group number for each item.
 * Items keep joining the group they are closest to until the closest two groups
 * are further apart than `limit`.
 */
export function cluster(feats, limit) {
  const all = feats.length;
  if (all <= 1) return all ? [0] : [];
  const n = Math.min(all, MAX);
  const pick = Array.from({ length: n }, (_, i) => Math.floor((i * all) / n));
  const D = new Float32Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) D[i * n + j] = D[j * n + i] = distance(feats[pick[i]], feats[pick[j]]);

  const size = new Float64Array(n).fill(1);
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const alive = new Uint8Array(n).fill(1);
  const chain = [];
  // Nearest-neighbour chain: same result as merging the closest pair each time, but fast.
  for (let left = n; left > 1;) {
    if (!chain.length) chain.push(alive.indexOf(1));
    const a = chain.at(-1), prev = chain.at(-2);
    let b = prev ?? -1, bd = prev === undefined ? Infinity : D[a * n + prev];
    for (let j = 0; j < n; j++) if (alive[j] && j !== a && D[a * n + j] < bd) { bd = D[a * n + j]; b = j; }
    if (b !== prev) { chain.push(b); continue; }
    chain.length -= 2;
    const sa = size[a], sb = size[b];
    for (let j = 0; j < n; j++) {
      if (!alive[j] || j === a || j === b) continue;
      D[b * n + j] = D[j * n + b] = (sa * D[a * n + j] + sb * D[b * n + j]) / (sa + sb);
    }
    alive[a] = 0; size[b] += sa; left--;
    if (bd <= limit) parent[find(a)] = find(b);
  }
  const small = pick.map((_, i) => find(i));
  const root = new Array(all).fill(-1);
  pick.forEach((p, i) => { root[p] = small[i]; });
  for (let i = 0; i < all; i++) {
    if (root[i] >= 0) continue;
    let bd = limit, b = -1;
    for (let k = 0; k < n; k++) { const d = distance(feats[i], feats[pick[k]]); if (d < bd) { bd = d; b = small[k]; } }
    root[i] = b >= 0 ? b : n + i;
  }
  const names = new Map();
  return root.map((r) => { if (!names.has(r)) names.set(r, names.size); return names.get(r); });
}
