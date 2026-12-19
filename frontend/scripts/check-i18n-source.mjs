#!/usr/bin/env node
/**
 * Fails when user-facing text is hard-coded instead of coming from src/i18n/messages:
 *  - any Arabic-script letter in source code (outside the message packs and the place-name gazetteer);
 *  - Latin text written straight into aria-label / title / placeholder / alt / data-tooltip, JSX text nodes,
 *    or textContent / innerText assignments.
 * A line that must keep a literal (matching data, not display text) ends with `// i18n-ignore`.
 * Usage: node scripts/check-i18n-source.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = 'src';
/** Data, not interface copy: the packs themselves and the curated gazetteer of place names. */
const ALLOWED_FILES = new Set(['src/i18n/messages/ar.json', 'src/i18n/messages/en.json', 'src/i18n/locales.json', 'src/lib/map/locale-names.ts']);
const ARABIC_LETTER = /[\u0621-\u064A\u0671-\u06D3]/;
const LATIN_ATTR = /\b(?:aria-label|title|placeholder|alt|data-tooltip)=["'][^"'{}]*[A-Za-z]{2}/;
const LATIN_SET_ATTR = /setAttribute\(\s*['"](?:aria-label|title|placeholder|alt|data-tooltip)['"]\s*,\s*['"`][^'"`$]*[A-Za-z]{2}/;
const LATIN_TEXT = /\.(?:textContent|innerText|title|placeholder)\s*=\s*['"`](?![#.@])[^'"`$]*[A-Za-z]{2}/;
const JSX_TEXT = /<\/?[a-z][^<>]*>\s*[A-Za-z][A-Za-z ,.'’!?-]{2,}\s*</;

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(tsx?|css|json)$/.test(name)) files.push(relative('.', path).split(sep).join('/'));
  }
})(ROOT);

const failures = [];
for (const file of files) {
  if (ALLOWED_FILES.has(file)) continue;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((raw, index) => {
    if (raw.includes('i18n-ignore')) return;
    // Comments are documentation, not UI: drop // and /* */ comment text before checking.
    const line = raw
      .replace(/\/\*.*?\*\//g, '')
      .replace(/(^|[^:'"`])\/\/.*$/, '$1')
      .replace(/^\s*\*.*$/, '');
    const hit = ARABIC_LETTER.test(line)
      ? 'Arabic literal'
      : /\.tsx?$/.test(file) && (LATIN_ATTR.test(line) || LATIN_SET_ATTR.test(line) || LATIN_TEXT.test(line))
        ? 'Latin label literal'
        : /\.tsx$/.test(file) && JSX_TEXT.test(line)
          ? 'JSX text literal'
          : '';
    if (hit) failures.push(`FAIL ${file}:${index + 1} ${hit}: ${raw.trim().slice(0, 140)}`);
  });
}
for (const failure of failures) console.log(failure);
console.log(failures.length ? `check-i18n-source: ${failures.length} hard-coded strings` : `check-i18n-source: OK — ${files.length} files`);
process.exitCode = failures.length ? 1 : 0;
