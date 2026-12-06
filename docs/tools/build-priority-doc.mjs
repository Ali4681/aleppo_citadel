#!/usr/bin/env node
/**
 * Builds docs/priority-algorithm.html and docs/priority-algorithm.pdf: the Intervention Priority algorithm
 * (AHP + SAW) as implemented in this repository, in Arabic, right to left.
 *
 * Every code excerpt is read from the real file at build time, so its line numbers are the file's own; every
 * entry of the code map is checked before rendering (the file exists, the expected text is on its first line, the
 * range lies inside the file). The table of contents gets its page numbers from a first render (invisible markers
 * found with PyMuPDF), then the PDF is rendered again.
 *
 *   node docs/tools/build-priority-doc.mjs [--mermaid=<path to mermaid.min.js>]
 *
 * Needs: Playwright from frontend/node_modules, Python with PyMuPDF. Fonts: docs/assets/fonts (IBM Plex, OFL).
 * Without --mermaid the diagram is reused from docs/assets/data-flow.svg.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONTENT } from './priority-doc-content.mjs';
import { ROOT, toc, tocHtml, verify } from './doc-helpers.mjs';

const DOCS = join(ROOT, 'docs');
const HTML = join(DOCS, 'priority-algorithm.html');
const PDF = join(DOCS, 'priority-algorithm.pdf');
const SVG = join(DOCS, 'assets', 'data-flow.svg');
const { chromium } = createRequire(join(ROOT, 'frontend', 'package.json'))('@playwright/test');
const flags = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')));

// ---- Styles ----------------------------------------------------------------------------------------------------

const ARABIC_RANGE = 'U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC';
const LATIN_RANGE = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const GREEK_RANGE = 'U+0370-0377,U+037A-037F,U+0384-038A,U+038C,U+038E-03A1,U+03A3-03FF';
const fontFaces = [400, 500, 600, 700].flatMap((weight) => [
  `@font-face{font-family:'Plex Arabic';font-weight:${weight};font-style:normal;font-display:block;src:url('assets/fonts/ibm-plex-sans-arabic-arabic-${weight}-normal.woff2') format('woff2');unicode-range:${ARABIC_RANGE}}`,
  `@font-face{font-family:'Plex Arabic';font-weight:${weight};font-style:normal;font-display:block;src:url('assets/fonts/ibm-plex-sans-arabic-latin-${weight}-normal.woff2') format('woff2');unicode-range:${LATIN_RANGE}}`,
  // Greek (λ, Σ) from IBM Plex Sans, in the same family so Arabic text keeps one family name.
  `@font-face{font-family:'Plex Arabic';font-weight:${weight};font-style:normal;font-display:block;src:url('assets/fonts/ibm-plex-sans-greek-${weight}-normal.woff2') format('woff2');unicode-range:${GREEK_RANGE}}`,
]).concat([400, 500, 600].map((weight) => `@font-face{font-family:'Plex Mono';font-weight:${weight};font-style:normal;font-display:block;src:url('assets/fonts/ibm-plex-mono-latin-${weight}-normal.woff2') format('woff2');unicode-range:${LATIN_RANGE}}`))
  // IBM Plex Mono has no Greek: λ and Σ in code and formulas come from JetBrains Mono (OFL).
  .concat([[400, 400], [500, 500], [600, 500]].map(([weight, file]) => `@font-face{font-family:'Plex Mono';font-weight:${weight};font-style:normal;font-display:block;src:url('assets/fonts/jetbrains-mono-greek-${file}-normal.woff2') format('woff2');unicode-range:${GREEK_RANGE}}`)).join('\n');

const CSS = `${fontFaces}
:root{--ink:#0C0D10;--muted:#62666E;--line:#E3E5E8;--raised:#F3F4F6;--olive:#59720F;--olive-text:#4F660D;--olive-tint:#EFF6DF;--olive-dark:#A7C761;--graphite:#101113;--graphite-2:#1B1C1F;--warn:#A05605;--warn-tint:#FEF1E1;--info:#2D64B5;--info-tint:#EBF3FD}
@page{size:A4;margin:20mm 18mm 20mm 18mm;
  @bottom-left{content:counter(page);font-family:'Plex Mono','Plex Arabic';font-size:8.5pt;color:#62666E;vertical-align:top;padding-top:5mm}
  @bottom-right{content:"أطلس حلب · خوارزمية أولوية التدخّل";font-family:'Plex Arabic';font-size:8pt;color:#888C94;vertical-align:top;padding-top:5mm}
  @top-right{content:"";border-bottom:0.6pt solid #E3E5E8;vertical-align:bottom;margin-bottom:6mm}
  @top-left{content:"";border-bottom:0.6pt solid #E3E5E8;vertical-align:bottom;margin-bottom:6mm}
  @top-center{content:"";border-bottom:0.6pt solid #E3E5E8;vertical-align:bottom;margin-bottom:6mm}}
@page cover{margin:0;@bottom-left{content:none}@bottom-right{content:none}@top-right{content:none;border:0}@top-left{content:none;border:0}@top-center{content:none;border:0}}
*{box-sizing:border-box}
html{font-family:'Plex Arabic',sans-serif;font-size:11pt;line-height:1.8;color:var(--ink);-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:lining-nums}
body{margin:0;text-align:right}
p{margin:0 0 3.2mm;text-wrap:pretty;orphans:3;widows:3}
bdi.lat,bdi.num,bdi.fx{unicode-bidi:isolate;direction:ltr}
bdi.lat{white-space:nowrap}
bdi.code,bdi.path{unicode-bidi:isolate;direction:ltr;font-family:'Plex Mono','Plex Arabic',monospace;font-size:9pt;background:var(--raised);border:0.5pt solid var(--line);border-radius:2pt;padding:0 2.5pt;white-space:nowrap}
bdi.path{white-space:normal;word-break:break-all;color:#3b3f46}
bdi.fx{font-family:'Plex Mono','Plex Arabic',monospace;font-size:9.5pt;white-space:nowrap}
bdi.num{font-variant-numeric:tabular-nums}
.mk{color:transparent;font-size:0.6pt;line-height:0;display:inline}
/* Cover */
.cover{page:cover;break-after:page;height:297mm;width:210mm;background:#08090B;color:#F6F7F8;position:relative;overflow:hidden;padding:26mm 22mm}
.cover .grid{position:absolute;inset:0;background-image:linear-gradient(rgba(167,199,97,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(167,199,97,.07) 1px,transparent 1px);background-size:12mm 12mm}
.cover .band{position:absolute;inset-inline:0;bottom:0;height:9mm;background:linear-gradient(90deg,#421A71,#7941C0 30%,#A7C761 30.2%,#59720F)}
.cover .inner{position:relative;height:100%;display:flex;flex-direction:column}
.cover .brand{display:flex;align-items:center;gap:4mm;font-size:12pt;color:#9FA3AB}
.cover .mark{width:10mm;height:10mm;border:0.8pt solid #3a3d42;border-radius:2mm;display:grid;place-items:center;color:#F6F7F8;font-weight:500;background:#17191B}
.cover .kicker{margin-top:38mm;color:var(--olive-dark);font-size:12pt;font-weight:500;letter-spacing:0}
.cover h1{font-size:30pt;line-height:1.35;margin:4mm 0 5mm;font-weight:600}
.cover .lead{font-size:13pt;color:#C9CCD2;max-width:150mm;line-height:1.8}
.cover .formula-chip{margin-top:10mm;display:inline-block;border:0.8pt solid #2f3237;border-radius:2mm;padding:3mm 5mm;background:#101113;font-family:'Plex Mono','Plex Arabic';font-size:11pt;color:#E5E7EA;direction:ltr;align-self:flex-start}
.cover .meta{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:6mm 10mm;border-top:0.8pt solid #26272A;padding-top:8mm;margin-bottom:14mm}
.cover .meta div{font-size:10.5pt;color:#C9CCD2;line-height:1.7}
.cover .meta strong{display:block;color:#888C94;font-weight:500;font-size:9pt;margin-bottom:1mm}
.cover .meta .big{font-size:12.5pt;color:#F6F7F8;font-weight:500}
/* TOC */
.toc{break-after:page}
.toc-title{font-size:20pt;font-weight:600;margin:0 0 6mm;padding-bottom:3mm;border-bottom:1.2pt solid var(--olive)}
.toc ol{list-style:none;margin:0;padding:0}
.toc li{break-inside:avoid}
.toc li a{display:flex;align-items:baseline;gap:2.5mm;color:inherit;text-decoration:none;padding:1.1mm 0}
.toc li.l1 a{font-weight:600;font-size:11.5pt;margin-top:2.2mm}
.toc li.l2 a{font-size:10pt;color:#33363c;padding-inline-start:9mm}
.toc .tno{font-family:'Plex Mono','Plex Arabic';font-size:9.5pt;color:var(--olive-text);min-width:8mm}
.toc .dots{flex:1;border-bottom:0.8pt dotted #B8BBC1;transform:translateY(-1.2mm)}
.toc .tp{font-family:'Plex Mono','Plex Arabic';font-size:9.5pt;min-width:7mm;text-align:left;color:#33363c}
/* Headings */
h2.sec{font-size:17pt;font-weight:600;line-height:1.5;margin:0 0 5mm;padding:0 0 2.5mm;border-bottom:1.2pt solid var(--olive);display:flex;gap:3mm;align-items:baseline;break-after:avoid;position:relative;margin-top:9mm}
h3.sub{font-size:12.5pt;font-weight:600;line-height:1.5;margin:7mm 0 2.5mm;display:flex;gap:2.5mm;align-items:baseline;break-after:avoid;position:relative;color:#16181c}
.secno{font-family:'Plex Mono','Plex Arabic';font-weight:500;color:var(--olive-text);font-size:.82em}
h4{font-size:11pt;font-weight:600;margin:5mm 0 1.5mm;break-after:avoid}
h2+*,h3+*,h4+*{break-before:avoid}
/* Lists */
ul,ol.plain{margin:0 0 3.5mm;padding:0 6mm 0 0}
li{margin:0 0 1.2mm}
li::marker{color:var(--olive)}
/* Callouts and formulas */
.callout{break-inside:avoid;border:0.8pt solid;border-inline-start-width:3pt;border-radius:2mm;padding:3mm 4.5mm;margin:4mm 0 5mm;font-size:10.3pt;line-height:1.75}
.callout .ctitle{font-weight:600;margin-bottom:1mm}
.callout .cbody p:last-child{margin-bottom:0}
.callout.info{background:var(--info-tint);border-color:#b9d1f2;border-inline-start-color:var(--info)}
.callout.key{background:var(--olive-tint);border-color:#cfe0a8;border-inline-start-color:var(--olive)}
.callout.warn{background:var(--warn-tint);border-color:#f3cf9f;border-inline-start-color:var(--warn)}
.formula{break-inside:avoid;margin:3.5mm 0 4.5mm;border:0.8pt solid #d7e3b9;border-radius:2mm;background:#FAFCF5;overflow:hidden}
.formula .fcap{font-size:9.5pt;color:var(--olive-text);font-weight:600;padding:1.8mm 4mm;background:var(--olive-tint);border-bottom:0.8pt solid #d7e3b9}
.formula .fbody{direction:ltr;text-align:left;font-family:'Plex Mono','Plex Arabic';font-size:9.8pt;line-height:1.85;padding:3mm 5mm;white-space:pre-wrap;color:#14161a}
.formula .fbody .c{color:#6b7280}
.formula .fsyms{border-top:0.8pt solid #d7e3b9;padding:2.5mm 4mm 3mm;background:#fff}
.formula .fsyms-title{font-size:9.5pt;font-weight:600;color:var(--olive-text);margin-bottom:1.2mm}
.formula .fsym{display:grid;grid-template-columns:30mm 1fr;gap:3mm;align-items:baseline;font-size:10pt;line-height:1.7;padding:0.6mm 0;border-bottom:0.5pt dashed #E3E5E8}
.formula .fsym:last-child{border-bottom:0}
.formula .fsym .s{font-family:'Plex Mono','Plex Arabic';font-size:9.5pt;direction:ltr;unicode-bidi:isolate;text-align:right;color:#14161a}
.step{display:inline-block;background:var(--olive);color:#fff;border-radius:1.5mm;padding:0 2.5mm;font-size:9pt;font-weight:500;margin-inline-end:2mm}
.example{break-inside:avoid;border:0.8pt dashed #B8BBC1;border-radius:2mm;padding:2.5mm 4mm;margin:3mm 0 5mm;background:#FBFBFC;font-size:10.3pt}
.ltrblock{direction:ltr;text-align:left;font-family:'Plex Mono','Plex Arabic';font-size:9.5pt;line-height:1.9;margin-bottom:1.5mm}
.example .ex-title{font-weight:600;color:#33363c;margin-bottom:1mm}
sub,sup{font-size:.72em;line-height:0}
/* Tables */
table{width:100%;border-collapse:separate;border-spacing:0;margin:3mm 0 5mm;font-size:9.6pt;line-height:1.6;break-inside:avoid;border:0.8pt solid #d9dce1;border-radius:2mm;overflow:hidden}
table.long{break-inside:auto}
table.fixed{table-layout:fixed}
table.fixed td.ltr{word-break:break-word;overflow-wrap:anywhere}
thead{display:table-header-group}
tr{break-inside:avoid}
th{background:#1B1C1F;color:#F6F7F8;font-weight:500;text-align:right;padding:2mm 2.6mm;font-size:9.2pt}
td{padding:1.7mm 2.6mm;border-top:0.6pt solid #E3E5E8;vertical-align:top}
tbody tr:nth-child(even) td{background:#F5F6F7}
th.lth{text-align:right}
table.matrix th,table.matrix td{text-align:center !important;font-family:'Plex Mono','Plex Arabic';font-size:9pt}
table.matrix th:first-child,table.matrix td:first-child{text-align:left !important}
td.ltr,th.ltr{direction:ltr;text-align:left;font-family:'Plex Mono','Plex Arabic';font-size:8.6pt;word-break:break-word}
td.num,th.num{text-align:left;direction:ltr;font-family:'Plex Mono','Plex Arabic';font-variant-numeric:tabular-nums}
table.map td:nth-child(2){direction:ltr;text-align:left;font-family:'Plex Mono','Plex Arabic';font-size:7.8pt;overflow-wrap:anywhere;word-break:normal}
table.map td:nth-child(3){direction:ltr;text-align:left;font-family:'Plex Mono','Plex Arabic';font-size:8pt}
table.map td:nth-child(4),table.map td:nth-child(5){direction:ltr;text-align:center;font-family:'Plex Mono','Plex Arabic';font-size:8.6pt;white-space:nowrap}
table.map th:nth-child(4),table.map th:nth-child(5){text-align:center}
/* Code */
.codebox{break-inside:avoid;margin:3mm 0 5mm;border:0.8pt solid #2a2c30;border-radius:2mm;overflow:hidden;background:#101113}
.codebox figcaption{display:flex;justify-content:space-between;gap:4mm;align-items:baseline;background:#1B1C1F;color:#C9CCD2;padding:1.6mm 3.5mm;font-size:9pt}
.codebox .cap{font-weight:500;color:#F6F7F8}
.codebox .loc{font-family:'Plex Mono','Plex Arabic';font-size:8pt;color:var(--olive-dark);direction:ltr;unicode-bidi:isolate}
.code-body{direction:ltr;text-align:left;padding:2mm 0;font-family:'Plex Mono','Plex Arabic';font-size:7.9pt;line-height:1.55;color:#E5E7EA}
.cl{display:grid;grid-template-columns:10mm 1fr}
.cl .ln{color:#62666E;text-align:right;padding-right:3mm;user-select:none;border-right:0.6pt solid #26272A}
.cl .src{white-space:pre-wrap;word-break:break-all;padding:0 3.5mm}
/* Map entries */
.entry{break-inside:avoid;border:0.8pt solid var(--line);border-radius:2mm;padding:2.6mm 3.6mm;margin:0 0 3mm;background:#fff}
.entry .where{display:flex;flex-wrap:wrap;gap:1.5mm 3mm;align-items:center;margin-bottom:1.2mm;font-size:9pt}
.entry .lines{font-family:'Plex Mono','Plex Arabic';font-size:8.5pt;color:#fff;background:var(--olive);border-radius:1.5mm;padding:0 2mm}
.entry .why{font-size:10.2pt;line-height:1.75}
.figure{break-inside:avoid;margin:4mm 0;border:0.8pt solid var(--line);border-radius:2mm;padding:4mm;background:#FBFBFC}
.figure svg{display:block;margin:0 auto;width:100% !important;max-width:100% !important;height:auto;max-height:200mm}
.figure .figcap{text-align:center;font-size:9.5pt;color:var(--muted);margin-top:2mm}
.kv{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin:3mm 0 5mm;break-inside:avoid}
.kv div{border:0.8pt solid var(--line);border-radius:2mm;padding:2.5mm 3.5mm;background:#fff}
.kv strong{display:block;font-size:9pt;color:var(--muted);font-weight:500}
.kv span{font-family:'Plex Mono','Plex Arabic';font-size:14pt;font-weight:500;direction:ltr;unicode-bidi:isolate}
.qa{break-inside:avoid;margin:0 0 4mm;border-inline-start:2.5pt solid var(--olive);padding:0.5mm 4mm 0.5mm 0}
.qa .q{font-weight:600;margin-bottom:1mm}
.small{font-size:9.5pt;color:var(--muted)}
`;

// ---- Page ------------------------------------------------------------------------------------------------------

function page(body, pages) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>خوارزمية أولوية التدخّل (AHP + SAW) · أطلس حلب</title>
<meta name="description" content="شرح خوارزمية أولوية التدخّل كما هي منفّذة في شيفرة أطلس حلب">
<style>${CSS}</style>
</head>
<body>
${body.replace('<!--TOC-->', tocHtml(pages))}
</body>
</html>
`;
}

// ---- Mermaid diagram -------------------------------------------------------------------------------------------

async function renderMermaid(browser, source) {
  // A file next to the fonts, so the page may load them (about:blank may not read file: URLs).
  const scratch = join(DOCS, '.mermaid-render.html');
  writeFileSync(scratch, `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>${fontFaces}</style></head><body><div id="out" style="font-family:'Plex Arabic'">نص</div></body></html>`);
  const pageObj = await browser.newPage();
  await pageObj.goto(pathToFileURL(scratch).href);
  await pageObj.evaluate(() => Promise.all([document.fonts.load("15px 'Plex Arabic'"), document.fonts.load("500 15px 'Plex Arabic'")]));
  await pageObj.addScriptTag({ path: flags.mermaid });
  const svg = await pageObj.evaluate(async (text) => {
    window.mermaid.initialize({ startOnLoad: false, securityLevel: 'loose', theme: 'base', fontFamily: 'Plex Arabic',
      themeVariables: { fontFamily: 'Plex Arabic', fontSize: '15px', primaryColor: '#EFF6DF', primaryBorderColor: '#59720F', primaryTextColor: '#0C0D10', lineColor: '#62666E', secondaryColor: '#F3F4F6', tertiaryColor: '#FFFFFF', clusterBkg: '#F9FAFB', clusterBorder: '#C9CCD2', edgeLabelBackground: '#FFFFFF' },
      flowchart: { htmlLabels: true, curve: 'basis', nodeSpacing: 38, rankSpacing: 48, padding: 12 } });
    const { svg } = await window.mermaid.render('flow', text);
    return svg;
  }, source);
  await pageObj.close();
  rmSync(scratch, { force: true });
  return svg;
}

// ---- Build -----------------------------------------------------------------------------------------------------

async function renderPdf(browser, html, out) {
  writeFileSync(HTML, html);
  const pageObj = await browser.newPage();
  await pageObj.goto(pathToFileURL(HTML).href, { waitUntil: 'load' });
  await pageObj.evaluate(() => document.fonts.ready);
  await pageObj.pdf({ path: out, printBackground: true, preferCSSPageSize: true });
  await pageObj.close();
}

function markerPages(pdf) {
  const script = "import pymupdf,sys,json,re\nd=pymupdf.open(sys.argv[1]);r={}\nfor i,pg in enumerate(d):\n  for m in re.findall(r'@@([a-z0-9-]+)@@',pg.get_text()):\n    r.setdefault(m,i+1)\nprint(json.dumps({'pages':len(d),'marks':r}))";
  return JSON.parse(execFileSync('python', ['-c', script, pdf], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }));
}

const problems = CONTENT.entries.flatMap(verify);
if (problems.length) { console.error(`Code map check failed:\n${problems.join('\n')}`); process.exit(1); }
console.log(`code map: ${CONTENT.entries.length} entries verified against the files`);

const browser = await chromium.launch();
try {
  if (flags.mermaid) { writeFileSync(SVG, await renderMermaid(browser, CONTENT.mermaid)); console.log('diagram rendered'); }
  if (!existsSync(SVG)) throw new Error('docs/assets/data-flow.svg is missing: run once with --mermaid=<mermaid.min.js>');
  const body = CONTENT.body({ svg: readFileSync(SVG, 'utf8') });
  await renderPdf(browser, page(body, {}), PDF);
  const first = markerPages(PDF);
  await renderPdf(browser, page(body, first.marks), PDF);
  const second = markerPages(PDF);
  const moved = Object.keys(second.marks).filter((id) => second.marks[id] !== first.marks[id]);
  if (moved.length) await renderPdf(browser, page(body, second.marks), PDF);
  const missing = toc.filter((item) => !second.marks[item.id]).map((item) => item.id);
  console.log(`pdf: ${PDF} · ${second.pages} pages${missing.length ? ` · headings not found: ${missing.join(', ')}` : ''}`);
} finally {
  await browser.close();
}
