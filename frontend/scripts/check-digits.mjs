#!/usr/bin/env node
/**
 * Fails the build when:
 *  - an Arabic-Indic or Extended Arabic-Indic digit appears anywhere in src/ or scripts/ (write 0-9; data files
 *    that must keep them are normalised at runtime with toLatinDigits instead);
 *  - code formats numbers or dates itself (toLocaleString / toLocaleDateString / new Intl.NumberFormat /
 *    new Intl.DateTimeFormat) instead of using src/i18n/format.ts, which forces Latin digits.
 * Rendered pages are checked by scripts/test-i18n-theme.mjs.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const FORMATTER_HOME = new Set(['src/i18n/format.ts']);
// Built from code points so this file never contains the digits it forbids.
const INDIC = new RegExp(`[${String.fromCodePoint(0x660)}-${String.fromCodePoint(0x669)}${String.fromCodePoint(0x6f0)}-${String.fromCodePoint(0x6f9)}]`);
const DIRECT_FORMAT = /\.toLocale(?:Date|Time)?String\(|new Intl\.(?:NumberFormat|DateTimeFormat)\(/;

const files = [];
for (const root of ['src', 'scripts'])
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== 'node_modules') walk(path);
      } else if (/\.(tsx?|mjs|js|json|css)$/.test(name)) files.push(relative('.', path).split(sep).join('/'));
    }
  })(root);

const failures = [];
for (const file of files) {
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (INDIC.test(line)) failures.push(`FAIL ${file}:${index + 1} Arabic-Indic digit: ${line.trim().slice(0, 120)}`);
      if (/\.(tsx?)$/.test(file) && file.startsWith('src/') && !FORMATTER_HOME.has(file) && DIRECT_FORMAT.test(line))
        failures.push(`FAIL ${file}:${index + 1} formats directly; use formatNumber/formatPercent/formatMoney/formatDate: ${line.trim().slice(0, 120)}`);
    });
}
for (const failure of failures) console.log(failure);
console.log(failures.length ? `check-digits: ${failures.length} problems` : `check-digits: OK — ${files.length} files`);
process.exitCode = failures.length ? 1 : 0;
