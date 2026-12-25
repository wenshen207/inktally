// The words on the screens. English text is the key, so the code stays readable.
// To add a language: copy src/lang/ms.js, translate the right-hand side, and list it here.
import ms from './lang/ms.js';
import zh from './lang/zh.js';

export const LANGUAGES = {
  en: { name: 'English', tag: 'en', words: {} },
  ms: { name: 'Bahasa Melayu', tag: 'ms', words: ms },
  zh: { name: '中文', tag: 'zh-Hans', words: zh },
};

let now = 'en';
export const language = () => now;
export function setLanguage(code) { now = Object.hasOwn(LANGUAGES, code) ? code : 'en'; }

/** The first of the person's own languages that we have. */
export function bestLanguage(wanted) {
  for (const w of wanted) { const code = String(w).toLowerCase().split('-')[0]; if (Object.hasOwn(LANGUAGES, code)) return code; }
  return 'en';
}

/** Marks text that is translated later, where it is shown. */
export const key = (text) => text;

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (all, k) => (k in vars ? (typeof vars[k] === 'number' ? vars[k].toLocaleString('en') : vars[k]) : all));

/** t('Next: {name}', { name }) */
export function t(text, vars = {}) {
  const { words } = LANGUAGES[now];
  if (now !== 'en' && !Object.hasOwn(words, text)) console.warn(`No ${now} words for: ${text}`);
  return fill(Object.hasOwn(words, text) ? words[text] : text, vars);
}

/** many(3, '{n} row', '{n} rows'). Malay and Chinese have one form, found under the second. */
export const many = (n, one, more, vars) => (now === 'en' && n === 1 ? fill(one, { ...vars, n }) : t(more, { ...vars, n }));

/** Sentences side by side. Chinese puts no space between them. */
export const sentences = (list) => list.join(now === 'zh' ? '' : ' ');
