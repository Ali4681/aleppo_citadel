/** Markup helpers and source access for build-priority-doc.mjs (kept apart so the content module can use them). */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');

// ---- Source files ----------------------------------------------------------------------------------------------

const cache = new Map();
export function sourceLines(file) {
  if (!cache.has(file)) {
    const path = join(ROOT, file);
    if (!existsSync(path)) throw new Error(`missing file: ${file}`);
    cache.set(file, readFileSync(path, 'utf8').replace(/\r\n/g, '\n').split('\n'));
  }
  return cache.get(file);
}

/** Checks a code-map entry against the file: the expected text on the first line, the range inside the file. */
export function verify(entry) {
  const lines = sourceLines(entry.file);
  const problems = [];
  if (!(entry.from >= 1 && entry.to >= entry.from && entry.to <= lines.length)) problems.push(`range ${entry.from}-${entry.to} outside 1-${lines.length}`);
  else {
    if (entry.expect && !lines[entry.from - 1].includes(entry.expect)) problems.push(`line ${entry.from} lacks "${entry.expect}": ${lines[entry.from - 1].trim().slice(0, 80)}`);
    if (entry.end && !lines[entry.to - 1].includes(entry.end)) problems.push(`line ${entry.to} lacks "${entry.end}": ${lines[entry.to - 1].trim().slice(0, 80)}`);
    if (!lines[entry.to - 1].trim()) problems.push(`line ${entry.to} is empty`);
  }
  return problems.map((problem) => `${entry.file} ${entry.fn}: ${problem}`);
}

// ---- Markup helpers --------------------------------------------------------------------------------------------

export const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Latin term inside Arabic text, isolated so it never flips. */
export const e = (text) => `<bdi class="lat" dir="ltr">${esc(text)}</bdi>`;
/** Identifier or code fragment inside Arabic text. */
export const c = (text) => `<bdi class="code" dir="ltr">${esc(text)}</bdi>`;
/** File path inside Arabic text. */
export const p = (text) => `<bdi class="path" dir="ltr">${esc(text)}</bdi>`;
/** Number (or ratio, range) inside Arabic text. */
export const n = (text) => `<bdi class="num" dir="ltr">${esc(text)}</bdi>`;
/** Inline formula (HTML allowed). */
export const f = (html) => `<bdi class="fx" dir="ltr">${html}</bdi>`;

/**
 * Isolates every Latin/digit run inside plain Arabic text (no markup), so terms, identifiers and numbers keep their
 * left-to-right order: "حساب Precision@10 وحفظه" → "حساب <bdi dir=ltr>Precision@10</bdi> وحفظه". Trailing full stops stay outside.
 */
export function iso(text) {
  const value = String(text);
  if (value.includes('<')) return value;
  return esc(value).replace(/(?:--)?[A-Za-z0-9Ͱ-Ͽ](?:[A-Za-z0-9Ͱ-Ͽ_.@:/=≥≤×≈+\-–→∩|'()·ᵢ]|,(?=\d))*(?: +[A-Za-z0-9Ͱ-Ͽ≥≤=×≈+\-–→∩](?:[A-Za-z0-9Ͱ-Ͽ_.@:/=≥≤×≈+\-–→∩|'()·ᵢ]|,(?=\d))*)*/g, (run) => {
    let core = run, trail = '';
    // A closing parenthesis (or full stop) that belongs to the Arabic sentence stays outside the isolate.
    for (;;) {
      if (/[.:]$/.test(core)) { trail = core.slice(-1) + trail; core = core.slice(0, -1); continue; }
      if (core.endsWith(')') && (core.match(/\)/g) ?? []).length > (core.match(/\(/g) ?? []).length) { trail = ')' + trail; core = core.slice(0, -1); continue; }
      break;
    }
    return `<bdi class="lat" dir="ltr">${core}</bdi>${trail}`;
  });
}

/** A code excerpt with the file's own line numbers. Long lines wrap; the number stays on the first visual line. */
export function code(file, from, to, caption) {
  const lines = sourceLines(file).slice(from - 1, to);
  if (lines.length !== to - from + 1) throw new Error(`excerpt ${file} ${from}-${to} outside the file`);
  const rows = lines.map((line, index) => `<div class="cl"><span class="ln">${from + index}</span><span class="src">${esc(line) || ' '}</span></div>`).join('');
  return `<figure class="codebox"><figcaption><span class="cap">${iso(caption)}</span><span class="loc" dir="ltr">${esc(file)} · ${from}–${to}</span></figcaption><div class="code-body" dir="ltr">${rows}</div></figure>`;
}

/** A formula box: the formula LTR, an optional Arabic caption. */
/**
 * A formula box: the formula LTR, an optional caption, and (for beginners) what each symbol means:
 * symbols = [[symbolHtml, arabicExplanationHtml], ...].
 */
export const formula = (html, caption = '', symbols = []) => `<div class="formula">${caption ? `<div class="fcap">${iso(caption)}</div>` : ''}<div class="fbody" dir="ltr">${html}</div>${symbols.length ? `<div class="fsyms"><div class="fsyms-title">ماذا تعني الرموز؟</div>${symbols.map(([sym, text]) => `<div class="fsym"><span class="s" dir="ltr">${sym}</span><span class="t">${iso(text)}</span></div>`).join('')}</div>` : ''}</div>`;
export const note = (title, html, tone = 'info') => `<aside class="callout ${tone}"><div class="ctitle">${iso(title)}</div><div class="cbody">${html}</div></aside>`;
export function table(headers, rows, { cls = '', ltr = [], dir = '', widths = [] } = {}) {
  const cell = (value, index, tag) => tag === 'td' && ltr.includes(index) ? `<td class="ltr" dir="ltr">${String(value).startsWith('<') && /^<(bdi|sub|strong|span)/.test(String(value)) ? value : esc(value)}</td>` : `<${tag}${tag === 'th' && ltr.includes(index) ? ' class="lth"' : ''}>${iso(value)}</${tag}>`;
  const cols = widths.length ? `<colgroup>${widths.map((w) => `<col style="width:${w}">`).join('')}</colgroup>` : '';
  return `<table class="${cls}${widths.length ? ' fixed' : ''}"${dir ? ` dir="${dir}"` : ''}>${cols}<thead><tr>${headers.map((h, i) => cell(h, i, 'th')).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value, i) => cell(value, i, 'td')).join('')}</tr>`).join('')}</tbody></table>`;
}

// ---- Sections and table of contents ----------------------------------------------------------------------------

export const toc = [];
/** A numbered heading with an invisible marker (@@id@@) that the first render uses to find its page. */
export function h(level, number, id, title) {
  toc.push({ level, number, id, title });
  const tag = level === 1 ? 'h2' : 'h3';
  return `<${tag} id="${id}" class="${level === 1 ? 'sec' : 'sub'}"><span class="secno" dir="ltr">${number}</span><span class="sectitle">${iso(title)}</span><span class="mk">@@${id}@@</span></${tag}>`;
}
export function tocHtml(pages) {
  return `<nav class="toc" aria-label="المحتويات"><h2 class="toc-title">المحتويات</h2><ol>${toc.map((item) => `<li class="l${item.level}"><a href="#${item.id}"><span class="tno" dir="ltr">${item.number}</span><span class="tt">${iso(item.title)}</span><span class="dots"></span><span class="tp" dir="ltr">${pages[item.id] ?? '·'}</span></a></li>`).join('')}</ol></nav>`;
}

