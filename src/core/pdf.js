// Scanners usually save each page of a PDF as one JPEG. This pulls those out,
// which covers scanned sheets without shipping a full PDF reader.

export function pagesFromPdf(bytes) {
  const pages = [];
  const find = (seq, from) => {
    outer: for (let i = from; i <= bytes.length - seq.length; i++) {
      for (let k = 0; k < seq.length; k++) if (bytes[i + k] !== seq[k]) continue outer;
      return i;
    }
    return -1;
  };
  const word = (s) => [...s].map((c) => c.charCodeAt(0));
  const START = word('stream'), END = word('endstream');
  for (let at = 0; (at = find(START, at)) >= 0;) {
    let d = at + START.length;
    while (bytes[d] === 13 || bytes[d] === 10) d++;
    const end = find(END, d);
    if (end < 0) break;
    const head = String.fromCharCode(...bytes.subarray(Math.max(0, at - 600), at));
    const dict = head.slice(head.lastIndexOf(' obj') + 1);
    if (bytes[d] === 0xff && bytes[d + 1] === 0xd8 && !/\/SMask\s|\/ImageMask\s+true/.test(dict.replace(/\/SMask\s+\d+/, ''))) {
      const size = Number(/\/Width\s+(\d+)/.exec(dict)?.[1] ?? 0) * Number(/\/Height\s+(\d+)/.exec(dict)?.[1] ?? 0);
      if (!size || size > 200000) pages.push(bytes.slice(d, end));  // skip logos
    }
    at = end + END.length;
  }
  return pages;
}
