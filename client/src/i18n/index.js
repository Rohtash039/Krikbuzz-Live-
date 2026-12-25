// Interface text in two languages. Commentary, AI text and names are content and stay as they are.
import { createElement, useSyncExternalStore } from 'react';
import en from './en.js';
import hi from './hi.js';

const LANGUAGES = { en, hi };
const KEY = 'lang';
const listeners = new Set();

const stored = () => {
  try { return localStorage.getItem(KEY); } catch { return null; }
};
// "xx" is a test language that brackets every translated string, to show what is not.
let lang = [stored(), navigator.language?.slice(0, 2)].find((l) => l in LANGUAGES || l === 'xx') ?? 'en';
document.documentElement.lang = lang === 'hi' ? 'hi' : 'en';

export const getLanguage = () => lang;

export function setLanguage(next) {
  lang = next;
  document.documentElement.lang = next === 'hi' ? 'hi' : 'en';
  try { localStorage.setItem(KEY, next); } catch { /* storage blocked: lasts until reload */ }
  listeners.forEach((listener) => listener());
}

/** Re-renders the caller when the language changes. */
export const useLanguage = () => useSyncExternalStore((listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
}, getLanguage);

/** For dates and numbers: the browser's own preference in English. */
export const locale = () => (lang === 'hi' ? 'hi-IN' : undefined);

export const has = (key) => key in en;

function template(key, vars) {
  const text = LANGUAGES[lang]?.[key] ?? en[key];
  if (text === undefined) return key;
  if (typeof text !== 'object') return text;
  return text[new Intl.PluralRules(lang === 'hi' ? 'hi' : 'en').select(Number(vars.count))] ?? text.other;
}

const mark = (text) => (lang === 'xx' && text ? `⟦${text}⟧` : text);

export const t = (key, vars = {}) => mark(template(key, vars).replace(/\{(\w+)\}/g, (whole, name) => vars[name] ?? whole));

/** As t(), but with the values set in bold. */
export const rich = (key, vars = {}) => template(key, vars).split(/\{(\w+)\}/g)
  .map((part, i) => (i % 2 ? createElement('strong', { key: i }, vars[part]) : mark(part)));
