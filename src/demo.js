// The short demonstration on the start page: marks that match lift off the sheet into one pile,
// one answer is typed, and it goes back to every box. Plays once, then rests on the finished table.
import { t } from './lang.js';

const MATCH = '/', ANSWER = 'P';
const FLY = 620, STAGGER = 16, EASE = 'cubic-bezier(.45, .05, .25, 1)';
const el = (tag, className, ...kids) => { const e = document.createElement(tag); e.className = className; e.append(...kids); return e; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** root: an empty element. again: the replay button. image, layout: made by scripts/make_demo.mjs */
export function demo(root, again, image, layout) {
  const { name, day, row, marks } = layout, days = marks[0].length;
  const wide = name + days * day, high = marks.length * row;
  const ink = (x, y, w) => {
    const e = el('span', 'demo-ink');
    e.style.aspectRatio = `${w} / ${row}`;
    e.style.backgroundImage = `url(${image})`;
    e.style.backgroundSize = `${wide / w * 100}% ${marks.length * 100}%`;
    e.style.backgroundPosition = `${x / (wide - w) * 100}% ${y / (high - row) * 100}%`;
    return e;
  };
  const matches = [];
  const sheet = el('div', 'demo-sheet');
  sheet.style.gridTemplateColumns = `${name}fr repeat(${days}, ${day}fr)`;
  marks.forEach((line, r) => {
    sheet.append(el('div', 'demo-box', ink(0, r * row, name)));
    line.forEach((mark, c) => {
      const said = el('span', 'demo-said'), picture = ink(name + c * day, r * row, day), box = el('div', 'demo-box', picture, said);
      sheet.append(box);
      if (mark === MATCH) { said.textContent = ANSWER; box.classList.add('match'); matches.push({ box, picture }); }
    });
  });
  const pile = el('div', 'demo-pile'), typed = el('span', 'demo-typed', ANSWER), says = el('p', 'demo-says');
  pile.append(matches[0].picture.cloneNode());
  root.append(sheet, el('div', 'demo-ask', el('div', 'stack', pile), el('span', 'demo-is', '='), el('span', 'demo-key', typed), says));

  let step = 3;
  const words = () => { says.textContent = [t('Marks that look alike go into one pile.'), t('You say once what they mean.'), t('One answer filled in {n} boxes.', { n: matches.length })][step - 1]; };
  const at = (n) => { step = n; root.dataset.step = n; words(); };
  at(3);

  let playing = false;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  async function play() {
    if (playing || calm.matches || !root.checkVisibility()) return;
    playing = true; again.disabled = true;
    at(1);
    for (const m of matches) m.box.classList.remove('done');
    await sleep(500);
    const home = root.getBoundingClientRect(), to = pile.getBoundingClientRect();
    const flying = matches.map(({ picture }, i) => {
      const from = picture.getBoundingClientRect(), copy = picture.cloneNode();
      copy.classList.add('demo-fly');
      copy.style.cssText += `;left:${from.left - home.left}px;top:${from.top - home.top}px;width:${from.width}px`;
      root.append(copy);
      const lean = ((i * 37) % 13) - 6;  // a pile put down by hand, the same way every time
      const x = to.left + to.width / 2 - from.left - from.width / 2 + lean / 2, y = to.top + to.height / 2 - from.top - from.height / 2 + ((i * 23) % 7) - 3;
      return { copy, there: `translate(${x}px, ${y}px) rotate(${lean}deg)` };
    });
    root.classList.add('lifted');
    const move = (back) => Promise.all(flying.map(({ copy, there }, i) => {
      const go = copy.animate({ transform: back ? [there, 'none'] : ['none', there] }, { duration: FLY, delay: i * STAGGER, easing: EASE, fill: 'both' });
      return go.finished.then(() => { if (back) { copy.remove(); matches[i].box.classList.add('done'); } });
    }));
    await move(false);
    at(2);
    await sleep(900);
    await move(true);
    root.classList.remove('lifted');
    at(3);
    playing = false; again.disabled = false;
  }
  for (const m of matches) m.box.classList.add('done');
  again.hidden = calm.matches;
  calm.addEventListener('change', () => { again.hidden = calm.matches; });
  again.addEventListener('click', play);
  // Wait until it can be seen: on a phone it is further down the page.
  const watch = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) { watch.disconnect(); play(); } }, { threshold: 0.6 });
  watch.observe(root);
  return { words };
}
