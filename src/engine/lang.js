export function parseLang(text, into = new Map()) {
  for (const raw of text.replace(/^﻿/, '').replaceAll('\r', '').split('\n')) {
    const line = raw.replace(/^[\t ]+/, '');
    if (line.startsWith('##')) continue;
    const eq = line.indexOf('=');
    const value = line.slice(eq + 1).split(/\t|##/)[0].replace(/\\([n\\])/g, (_, c) => (c === 'n' ? '\n' : '\\'));
    if (eq > 0 && value) into.set(lowerAscii(line.slice(0, eq)), value);
  }
  return into;
}

const lowerAscii = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const lookup = (lang, key) => lang.get(lowerAscii(key));

export function localize(text, lang) {
  if (!lang || typeof text !== 'string' || text === '') return text;
  if (!text.includes('%')) return lookup(lang, text) ?? text;
  let out = '';
  for (let i = 0; i < text.length;) {
    if (text[i] !== '%') { out += text[i++]; continue; }
    let j = i + 1;
    while (j < text.length && TOKEN_CHAR.test(text[j])) j++;
    const key = text.slice(i + 1, j);
    if (key) out += lookup(lang, key) ?? key;
    if (j < text.length) out += text[j++];
    i = j;
  }
  return out;
}

const TOKEN_CHAR = /[A-Za-z0-9._-]/;
