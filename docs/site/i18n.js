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

const select = document.querySelector('#language-select');
select.replaceChildren(...Object.entries(locales).map(([key, locale]) => {
  const option = document.createElement('option');
  option.value = key;
  option.textContent = locale.label;
  return option;
}));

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
  select.value = language;
  for (const link of document.querySelectorAll('a[href^="https://nodejs.org/"]')) {
    link.href = `https://nodejs.org/${locales[language].tag.startsWith('zh') ? 'zh-cn' : 'en'}/download`;
  }
  document.dispatchEvent(new Event('site-language-change'));
}
select.addEventListener('change', () => {
  if (!hasLocale(select.value)) return;
  language = select.value;
  try { localStorage.setItem(storageKey, language); } catch { /* Keep this session usable. */ }
  applyLanguage();
});
applyLanguage();
