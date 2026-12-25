// A template: what is the same every time a form is filled in. Column kinds, headings, lists of names, and
// a few examples of the handwriting. It never holds a picture or a finished sheet.
import { pack, unpack, startsWith, need, whole, list, text, oneOf, KINDS, packExamples, readExamples } from './file.js';

const TITLE = 'InkTally template ', VERSION = 1;
export const isTemplate = (bytes) => startsWith(bytes, TITLE);

/**
 * { name, kinds: [kind of every column], headings: [string|null for every column], top, end,
 *   lists: [{ c, values: [string] }], known: [{ kind, label, f }] }
 */
export function encodeTemplate({ name, kinds, headings, top, end, lists, known }) {
  const [examples, shapes] = packExamples(known);
  return pack(TITLE, VERSION, { name, kinds, headings, top, end, lists, known: examples, shapes: 0 }, [shapes]);
}

export const decodeTemplate = (bytes) => unpack(bytes, TITLE, VERSION, (meta, chunk) => {
  const kinds = list(meta.kinds, 'columns').map((k) => oneOf(k, KINDS, 'column'));
  need(kinds.length > 0 && kinds.length <= 1000, 'columns');
  const headings = list(meta.headings, 'headings').map((h) => (h === null ? null : text(h, 'heading')));
  need(headings.length === kinds.length, 'headings');
  return {
    name: text(meta.name, 'name'), kinds, headings, top: whole(meta.top, 0, 1000, 'rows'), end: whole(meta.end, 0, 1000, 'rows'),
    lists: list(meta.lists, 'lists').map((l) => {
      need(kinds[whole(l.c, 0, kinds.length - 1, 'list')] === 'word', 'list');
      return { c: l.c, values: list(l.values, 'list').map((v) => text(v, 'list')) };
    }),
    known: readExamples(meta.known, chunk(meta.shapes)),
  };
});
