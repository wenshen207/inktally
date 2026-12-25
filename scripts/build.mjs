// Packs everything into one file, dist/index.html, that works by double-clicking it.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const b64 = (p) => readFileSync(p).toString('base64');
const font = (w) => `@font-face{font-family:"Atkinson Hyperlegible";font-weight:${w};font-display:block;src:url(data:font/woff2;base64,${b64(`node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-${w}-normal.woff2`)}) format("woff2")}`;
const js = await build({
  entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', target: 'es2022', write: false,
  define: { SAMPLE: JSON.stringify(`data:image/jpeg;base64,${b64('samples/attendance.jpg')}`), DEMO: JSON.stringify(`data:image/jpeg;base64,${b64('samples/demo-table.jpg')}`), DEMO_LAYOUT: readFileSync('samples/demo-table.json', 'utf8') },
});
const css = await build({ entryPoints: ['src/style.css'], minify: true, write: false });
const html = readFileSync('src/index.html', 'utf8')
  .replace('ICON', () => `data:image/svg+xml;base64,${b64('src/icon.svg')}`)
  .replace('/*CSS*/', () => font(400) + font(700) + css.outputFiles[0].text)
  .replace('/*JS*/', () => js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', html);
copyFileSync('docs/preview.png', 'dist/preview.png');  // only for link previews: the page works without it
console.log(`dist/index.html  ${Math.round(html.length / 1024)} KB`);
