import { locales } from './locales/index.js';

const storageKey = 'cybercafe-site-language';
const hasLocale = key => Object.hasOwn(locales, key);
let saved;
try { saved = localStorage.getItem(storageKey); } catch { /* Storage is optional. */ }
const preferred = navigator.language.toLowerCase();
export let language = hasLocale(saved) ? saved : Object.keys(locales).find(key =>
  locales[key].tag.toLowerCase() === preferred || key === preferred
) || Object.keys(locales).find(key => key === preferred.split('-')[0]) || 'en';

const messageAt = (messages, key) => key.split('.').reduce((value, part) =>
  value && Object.hasOwn(value, part) ? value[part] : undefined, messages);

export function translate(key, values = {}) {
  const template = messageAt(locales[language].messages, key) ?? messageAt(locales.zh.messages, key) ?? key;
  return template.replace(/\{(\w+)\}/g, (token, name) => values[name] ?? token);
}

const toggle = document.querySelector('#language-toggle');
const languages = Object.keys(locales);
const nextLanguage = () => languages[(languages.indexOf(language) + 1) % languages.length];

function applyLanguage() {
  document.documentElement.lang = locales[language].tag;
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = translate(node.dataset.i18n);
  }
  for (const attribute of ['alt', 'aria-label', 'title', 'content']) {
    for (const node of document.querySelectorAll(`[data-i18n-${attribute}]`)) {
      node.setAttribute(attribute, translate(node.getAttribute(`data-i18n-${attribute}`)));
    }
  }
  const next = nextLanguage();
  const label = `${translate('language.label')}: ${locales[next].label}`;
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
  for (const link of document.querySelectorAll('a[href^="https://nodejs.org/"]')) {
    link.href = `https://nodejs.org/${locales[language].tag.startsWith('zh') ? 'zh-cn' : 'en'}/download`;
  }
  document.dispatchEvent(new Event('site-language-change'));
}
toggle.addEventListener('click', () => {
  language = nextLanguage();
  try { localStorage.setItem(storageKey, language); } catch { /* Keep this session usable. */ }
  applyLanguage();
});
applyLanguage();
