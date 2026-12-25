// InkTally's own files, used for saved work and for templates.
// Layout: a plain first line, then gzip of [length of JSON, JSON, parts one after another].
import { DIMS } from './features.js';
import { key } from '../lang.js';

const enc = new TextEncoder(), dec = new TextDecoder();

/** A problem to tell the person about, in words that can be translated. */
export class FileError extends Error {}

const pipe = async (parts, through) => new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(through)).arrayBuffer());

/** Whatever a file is called, its first line says what it is. */
export const startsWith = (bytes, title) => dec.decode(bytes.subarray(0, title.length)) === title;

/** meta: plain data. chunks: bytes or blobs, which meta points to by number. */
export async function pack(title, version, meta, chunks) {
  const json = enc.encode(JSON.stringify({ ...meta, sizes: chunks.map((c) => c.size ?? c.length) })), size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, json.length, true);
  const body = await pipe([size.buffer, json, ...chunks], new CompressionStream('gzip'));
  return new Blob([enc.encode(`${title}${version}\n`), body], { type: 'application/octet-stream' });
}

/** The reverse of pack. read(meta, chunk) checks what is inside, and may throw anything. */
export async function unpack(bytes, title, version, read) {
  const start = bytes.indexOf(10) + 1, ours = startsWith(bytes, title);
  const made = Number(dec.decode(bytes.subarray(title.length, Math.max(title.length, start - 1))));
  if (ours && made > version) throw new FileError(key('This file was saved by a newer InkTally. Get the latest version to open it.'));
  try {
    need(ours && made === version, 'first line');
    const body = await pipe([bytes.subarray(start)], new DecompressionStream('gzip'));
    const jsonSize = new DataView(body.buffer).getUint32(0, true);
    const meta = JSON.parse(dec.decode(body.subarray(4, 4 + jsonSize)));
    let at = 4 + jsonSize;
    const chunks = list(meta.sizes, 'sizes').map((n) => { whole(n, 0, body.length - at, 'size'); at += n; return body.subarray(at - n, at); });
    need(at === body.length, 'length');
    return read(meta, (i) => chunks[whole(i, 0, chunks.length - 1, 'part')]);
  } catch (e) {
    console.warn(e);
    throw new FileError(key('This file is damaged or incomplete, so it could not be opened.'));
  }
}

// A file may come from someone else, so nothing in it is taken on trust.
export const need = (ok, what) => { if (!ok) throw new Error(`bad ${what}`); };
export const whole = (v, min, max, what) => { need(Number.isInteger(v) && v >= min && v <= max, what); return v; };
export const list = (v, what) => { need(Array.isArray(v), what); return v; };
export const text = (v, what) => { need(typeof v === 'string', what); return v; };
export const oneOf = (v, all, what) => { need(all.includes(v), what); return v; };
export const KINDS = ['mark', 'number', 'word', 'count', 'skip'];

/** Examples of handwriting: [{ kind, label, f }]. Their shapes go in one part, 4 bytes a number. */
export function packExamples(known) {
  const shapes = new DataView(new ArrayBuffer(known.length * DIMS * 4));
  let at = 0;
  for (const k of known) for (const v of k.f) { shapes.setFloat32(at, v, true); at += 4; }
  return [known.map(({ kind, label }) => ({ kind, label })), new Uint8Array(shapes.buffer)];
}
export function readExamples(known, shapes) {
  need(shapes.length === list(known, 'examples').length * DIMS * 4, 'examples');
  const view = new DataView(shapes.buffer, shapes.byteOffset, shapes.length);
  return known.map((k, i) => {
    const f = Float32Array.from({ length: DIMS }, (_, j) => view.getFloat32((i * DIMS + j) * 4, true));
    need(f.every(Number.isFinite), 'example');
    return { kind: oneOf(k.kind, ['mark', 'number'], 'example'), label: text(k.label, 'example'), f };
  });
}
