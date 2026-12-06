/**
 * Content of docs/priority-algorithm.pdf: a short, beginner-friendly explanation in formal Arabic (right to left).
 * Every formula is followed by what each symbol means; numbers come from the local database on 2026-12-04; every
 * code-map row is verified against its file by build-priority-doc.mjs.
 */
import { c, code, e, f, formula, h, n, note, p, table } from './doc-helpers.mjs';

const B = 'backend/src/priority/';
const MATH = `${B}priority.math.ts`, GEO = `${B}geo.ts`, SVC = `${B}priority.service.ts`, CTL = `${B}priority.controller.ts`;
const FE = 'frontend/src/';
const SCHEMA = 'backend/prisma/schema.prisma', MIGRATION = 'backend/prisma/migrations/20261204120000_intervention_priority/migration.sql';

/** The code map: one row per piece, checked against the file (expect = text on the first line). */
const ENTRIES = [
  { part: 'تحويل المعايير إلى قيم بين 0 و1', file: MATH, fn: 'normalize()', from: 123, to: 129, expect: 'export function normalize' },
  { part: 'جدول أهمية الاستخدام (القيم الافتراضية)', file: MATH, fn: 'DEFAULT_USAGE', from: 35, to: 37, expect: 'export const DEFAULT_USAGE' },
  { part: 'التكلفة تُحتسب بالعملة الافتراضية فقط', file: SVC, fn: 'PriorityService.costIn()', from: 110, to: 113, expect: 'private costIn' },
  { part: 'أعلى تكلفة إصلاح (مرجع كفاءة التكلفة)', file: SVC, fn: 'PriorityService.maxCost()', from: 116, to: 119, expect: 'private async maxCost' },
  { part: 'هل المبنى قرب طريق رئيسي (15 م)؟', file: GEO, fn: 'nearAnyRoad()', from: 95, to: 102, expect: 'export function nearAnyRoad' },
  { part: 'المسافة بين المبنى والطريق بالأمتار', file: GEO, fn: 'footprintToRoadMeters()', from: 72, to: 89, expect: 'export function footprintToRoadMeters' },
  { part: 'بناء مصفوفة المقارنات', file: MATH, fn: 'fullMatrix()', from: 46, to: 52, expect: 'export function fullMatrix' },
  { part: 'حساب الأوزان وλmax وCI وCR', file: MATH, fn: 'ahp()', from: 60, to: 79, expect: 'export function ahp' },
  { part: 'تحديد المقارنات المتناقضة', file: MATH, fn: 'inconsistentPairs()', from: 88, to: 98, expect: 'export function inconsistentPairs' },
  { part: 'رفض الحفظ إذا لم تكن CR أقل من 0.10', file: SVC, fn: 'PriorityService.saveConfig()', from: 86, to: 92, expect: 'const result = ahp' },
  { part: 'حفظ الأوزان وتسجيل التغيير', file: SVC, fn: 'PriorityService.saveConfig()', from: 93, to: 100, expect: 'await this.prisma.$transaction' },
  { part: 'حساب الدرجة النهائية (SAW)', file: MATH, fn: 'saw()', from: 136, to: 142, expect: 'export function saw' },
  { part: 'تجميع قيم المبنى ودرجته', file: SVC, fn: 'PriorityService.scoreData()', from: 128, to: 135, expect: 'private scoreData' },
  { part: 'حفظ درجة مبنى واحد', file: SVC, fn: 'PriorityService.refreshBuildings()', from: 142, to: 156, expect: 'async refreshBuildings' },
  { part: 'إعادة حساب كل المباني (الدفعة)', file: SVC, fn: 'PriorityService.recomputeAll()', from: 179, to: 191, expect: 'async recomputeAll' },
  { part: 'تشغيل الدفعة مرة واحدة في كل وقت', file: SVC, fn: 'PriorityService.schedule()', from: 159, to: 174, expect: 'schedule(reason' },
  { part: 'التحديث بعد اعتماد كشف ضرر', file: 'backend/src/assessments/assessments.service.ts', fn: 'AssessmentsService.approve()', from: 123, to: 139, expect: 'async approve' },
  { part: 'التحديث بعد تعديل مبنى (تكلفة، تراث، استخدام…)', file: 'backend/src/assets/assets.service.ts', fn: 'create/update/delete/restoreBuilding()', from: 307, to: 365, expect: 'async createBuilding' },
  { part: 'التحديث بعد تغيير العملة الافتراضية', file: 'backend/src/admin/admin.service.ts', fn: 'AdminService.updateSettings()', from: 271, to: 283, expect: 'async updateSettings' },
  { part: 'عناوين الواجهة البرمجية وصلاحياتها', file: CTL, fn: 'PriorityController', from: 16, to: 55, expect: "@ApiTags('Priority')" },
  { part: 'جدول الدرجات في قاعدة البيانات', file: SCHEMA, fn: 'model PriorityScore', from: 552, to: 581, expect: 'model PriorityScore' },
  { part: 'جدول إعدادات الأوزان', file: SCHEMA, fn: 'model PriorityConfig', from: 530, to: 549, expect: 'model PriorityConfig' },
  { part: 'جدول نتائج التقييم', file: SCHEMA, fn: 'model PriorityEvaluation', from: 584, to: 604, expect: 'model PriorityEvaluation' },
  { part: 'إنشاء الجداول والأوزان الافتراضية', file: MIGRATION, fn: 'migration.sql', from: 1, to: 92, expect: '-- CreateTable' },
  { part: 'بطاقة لوحة المعلومات (أعلى 20)', file: `${FE}components/console/priority/PriorityCard.tsx`, fn: 'PriorityCard', from: 21, to: 82, expect: 'export default function PriorityCard' },
  { part: 'عمود الأولوية في جدول المباني', file: `${FE}components/console/register/registers.tsx`, fn: "column 'priority'", from: 60, to: 60, expect: "key: 'priority'" },
  { part: 'شرح الدرجة في لوحة المبنى', file: `${FE}components/console/priority/PrioritySection.tsx`, fn: 'PrioritySection', from: 18, to: 40, expect: 'export default function PrioritySection' },
  { part: 'تلوين الخريطة بحسب الأولوية', file: `${FE}lib/map/reference-tools.ts`, fn: 'priorityBatches', from: 163, to: 166, expect: 'const priority=t.building' },
  { part: 'مفتاح الخريطة (الضرر / الأولوية)', file: `${FE}lib/map/reference-tools.ts`, fn: 'legend (priority mode)', from: 192, to: 203, expect: 'for(const [color,batch] of priorityBatches)' },
  { part: 'صفحة إعدادات الأوزان', file: `${FE}components/console/priority/PrioritySettings.tsx`, fn: 'PrioritySettings', from: 31, to: 160, expect: 'export default function PrioritySettings' },
  { part: 'أداة التقييم (الواجهة)', file: `${FE}components/console/priority/PriorityEvaluation.tsx`, fn: 'PriorityEvaluation', from: 21, to: 119, expect: 'export default function PriorityEvaluation' },
  { part: 'حساب Precision@10 وحفظه', file: SVC, fn: 'PriorityService.evaluate()', from: 279, to: 295, expect: 'async evaluate' },
  { part: 'صيغة Precision@10', file: MATH, fn: 'precisionAtK()', from: 150, to: 154, expect: 'export function precisionAtK' },
  { part: 'تصدير priorities.csv', file: SVC, fn: 'PriorityService.exportCsv()', from: 253, to: 263, expect: 'async exportCsv' },
  { part: 'البيانات التجريبية: الإضافة', file: 'backend/prisma/seed-priority-demo.ts', fn: 'seed branch', from: 46, to: 78, expect: '} else {' },
  { part: 'البيانات التجريبية: الإزالة (--remove)', file: 'backend/prisma/seed-priority-demo.ts', fn: '--remove branch', from: 34, to: 43, expect: "process.argv.includes('--remove')" },
];

const MERMAID = `flowchart TB
  A["اعتماد كشف ضرر"]:::src --> R["حساب درجة<br/>هذا المبنى فقط"]
  E["تعديل التكلفة أو التراث<br/>أو الاستخدام"]:::src --> R
  W["تغيير الأوزان"]:::src --> J["إعادة حساب<br/>كل المباني"]
  K["تعديل طريق رئيسي<br/>أو تغيير العملة"]:::src --> J
  R --> T[("جدول الدرجات<br/>priority_scores")]:::db
  J --> T
  T --> API["GET /priorities"]
  API --> D["لوحة المعلومات"]:::ui
  API --> M["الخريطة"]:::ui
  API --> L["جدول المباني<br/>ولوحة المبنى"]:::ui
  API --> X["ملف CSV"]:::ui
  classDef src fill:#FFFFFF,stroke:#888C94,color:#0C0D10
  classDef db fill:#1B1C1F,stroke:#1B1C1F,color:#F6F7F8
  classDef ui fill:#EFF6DF,stroke:#59720F,color:#0C0D10`;

const ex = (title, html) => `<div class="example"><div class="ex-title">${title}</div>${html}</div>`;

function body({ svg }) {
  const usageRows = [['HEALTHCARE', 'منشأة صحية', '1.00'], ['EDUCATIONAL', 'تعليمي (مدرسة)', '0.90'], ['RELIGIOUS', 'ديني', '0.80'], ['GOVERNMENT', 'حكومي', '0.70'], ['CULTURAL', 'ثقافي', '0.70'], ['RESIDENTIAL', 'سكني', '0.60'], ['MIXED_USE', 'متعدد الاستخدام', '0.55'], ['COMMERCIAL', 'تجاري', '0.50'], ['INDUSTRIAL', 'صناعي', '0.30'], ['STORAGE', 'مستودع', '0.20'], ['OTHER', 'غير محدد', '0.20']];
  const mapRows = ENTRIES.map((entry) => [entry.part, entry.file, entry.fn, String(entry.from), String(entry.to)]);

  return `
<section class="cover">
  <div class="grid"></div>
  <div class="inner">
    <div class="brand"><span class="mark">ح</span><span>مدينة ذكية افتراضية · أطلس حلب</span></div>
    <div class="kicker">دليل مبسّط للمبتدئين</div>
    <h1>كيف نختار المبنى<br>الذي نُصلحه أولًا؟</h1>
    <p class="lead">شرح بسيط لخوارزمية «أولوية التدخّل» في المشروع: خمسة معايير، وأوزان تُحسب بطريقة ${e('AHP')}، ودرجة تُجمع بطريقة ${e('SAW')}. كل معادلة مشروحة رمزًا رمزًا، مع مثال بأرقام حقيقية.</p>
    <div class="formula-chip">priority = Σ w<sub>i</sub> × v<sub>i</sub> × 100</div>
    <div class="meta">
      <div><strong>الجامعة</strong><span class="big">جامعة إيبلا الخاصة</span><br>كلية الهندسة المعلوماتية والاتصالات</div>
      <div><strong>التاريخ</strong><span class="big" dir="ltr" style="unicode-bidi:isolate">2026-12-04</span></div>
      <div><strong>إعداد</strong><span class="big">ليليان شماع · آلاء المعيوف</span></div>
      <div><strong>إشراف</strong><span class="big">هنادي جاديبا · علا إبراهيم</span></div>
    </div>
  </div>
  <div class="band"></div>
</section>

<!--TOC-->

${h(1, '1', 's1', 'الفكرة ببساطة')}
<p>في مدينة متضررة لا نستطيع إصلاح كل المباني معًا، فنحتاج إلى ترتيب: <strong>بأيّ مبنى نبدأ؟</strong></p>
<p>يعطي النظام كل مبنى <strong>درجة من ${n('0')} إلى ${n('100')}</strong>. كلما ارتفعت الدرجة كان إصلاح المبنى أكثر إلحاحًا. تُحسب الدرجة في ثلاث خطوات:</p>
<ol class="plain">
<li><span class="step">الخطوة 1</span>نقيس المبنى على <strong>خمسة معايير</strong>، ونحوّل كل قياس إلى رقم بين ${n('0')} و${n('1')}.</li>
<li><span class="step">الخطوة 2</span>نقرر <strong>أهمية كل معيار</strong> (وزنه) بطريقة ${e('AHP')}.</li>
<li><span class="step">الخطوة 3</span>نضرب كل قيمة في وزنها، ونجمع، ثم نضرب في ${n('100')}. هذه طريقة ${e('SAW')}.</li>
</ol>
${note('تذكّر', `<p>الدرجة <strong>اقتراح</strong> وليست قرارًا. هي تساعد المهندس على رؤية السبب، والقرار النهائي للمختصّين.</p>`, 'key')}
<p>تشبيه بسيط: كأنك تختار طالبًا لمنحة. تنظر إلى معدله وظروفه ونشاطه، وتعطي المعدل أهمية أكبر من النشاط، ثم تجمع كل شيء في رقم واحد. هذا ما نفعله مع المباني.</p>

${h(1, '2', 's2', 'الرموز والمصطلحات')}
<p>هذه كل الرموز التي ستراها في الملف. لا تحفظها؛ ارجع إليها عند الحاجة.</p>
${table(['الرمز', 'يُقرأ', 'معناه ببساطة'], [
    [f('i'), 'آي', 'رقم المعيار: 1 الضرر، 2 الاستخدام، 3 التراث، 4 خطر الانهيار، 5 التكلفة'],
    [f('n'), 'إن', 'عدد المعايير، وهو 5'],
    [f('v<sub>i</sub>'), 'في آي', 'قيمة المبنى على المعيار i بعد تحويلها إلى رقم بين 0 و1'],
    [f('w<sub>i</sub>'), 'دبليو آي', 'وزن المعيار i، أي أهميته. مجموع الأوزان الخمسة = 1'],
    [f('Σ'), 'سيغما', 'اجمع كل الحدود: Σ w = w1 + w2 + w3 + w4 + w5'],
    [f('× 100'), 'ضرب في مئة', 'يحوّل الناتج من 0..1 إلى 0..100 ليسهل قراءته'],
    [f('clamp'), 'كلامب', 'تمنع الرقم من الخروج عن 0..1: ما تحت 0 يصبح 0، وما فوق 1 يصبح 1'],
    [f('A'), 'المصفوفة', 'جدول المقارنات بين المعايير، حجمه 5 × 5'],
    [f('a<sub>ij</sub>'), 'أ آي جي', 'خانة في المصفوفة: كم مرة المعيار i أهم من المعيار j'],
    [f('λ<sub>max</sub>'), 'لامدا ماكس', 'رقم يُحسب من المصفوفة؛ يساوي 5 إذا كانت الإجابات متسقة تمامًا'],
    [f('CI'), 'مؤشر الاتساق', 'مقدار التناقض في الإجابات'],
    [f('RI'), 'المؤشر العشوائي', 'مقدار التناقض لو كانت الإجابات عشوائية؛ قيمته 1.12 لخمسة معايير'],
    [f('CR'), 'نسبة الاتساق', 'CI ÷ RI. إذا كانت أقل من 0.10 فالإجابات مقبولة'],
    [e('SAW'), 'الجمع الموزون البسيط', 'طريقة حساب الدرجة: قيمة × وزن، ثم الجمع'],
    [e('AHP'), 'التحليل الهرمي', 'طريقة حساب الأوزان من مقارنات بين كل معيارين'],
  ], { ltr: [0], widths: ['16%', '22%', '62%'] })}

${h(1, '3', 's3', 'الخطوة 1: المعايير الخمسة')}
<p>كل معيار يتحوّل إلى رقم ${f('v')} بين ${n('0')} و${n('1')}، و<strong>الرقم الأكبر يعني دائمًا حاجة أكبر للإصلاح</strong>. نستعمل القيم المعتمدة فقط، والمبنى الذي ليس له نسبة ضرر معتمدة لا يأخذ درجة.</p>

${h(2, '3.1', 's3-1', 'الضرر')}
${formula(`damage = damagePercent / 100`, '', [['damagePercent', 'نسبة الضرر المعتمدة للمبنى، من 0 إلى 100'], ['damage', 'الناتج، رقم بين 0 و1']])}
${ex('مثال', `<p>مبنى ضرره ${n('75%')}، فقيمته ${f('75 / 100 = 0.75')}.</p>`)}

${h(2, '3.2', 's3-2', 'أهمية الاستخدام')}
<p>لا معادلة هنا: نأخذ الرقم من جدول ثابت يمكن تعديله من صفحة الإعدادات. المستشفى أهم من المستودع لأنه يخدم عددًا أكبر من الناس.</p>
${table(['الرمز في الشيفرة', 'الاستخدام', 'الأهمية'], usageRows, { ltr: [0, 2], widths: ['32%', '43%', '25%'] })}

${h(2, '3.3', 's3-3', 'القيمة التراثية')}
${formula(`heritage = 1   (protected heritage building)
heritage = 0   (otherwise)`, '', [['heritage', '1 للمبنى التراثي المحمي، و0 لغيره']])}

${h(2, '3.4', 's3-4', 'خطر الانهيار')}
<p>المبنى المتضرر قرب طريق رئيسي أخطر، لأنه قد يسقط على المارّة ويقطع الطريق.</p>
${formula(`collapseRisk = damage × 1     (near a main road)
collapseRisk = damage × 0.5   (otherwise)`, '', [['damage', 'قيمة الضرر من الفقرة 3.1'], ['near', 'المسافة بين حافة المبنى وأقرب طريق رئيسي لا تزيد على 15 مترًا'], ['× 0.5', 'المبنى البعيد يأخذ نصف الخطر فقط']])}
${ex('مثال', `<p>ضرر ${n('0.85')} والمبنى بعيد عن الطرق، فقيمته ${f('0.85 × 0.5 = 0.425')}.</p>`)}

${h(2, '3.5', 's3-5', 'كفاءة التكلفة')}
<p>بالميزانية نفسها نصلح مباني أكثر إذا كانت أرخص، لذلك يأخذ المبنى الأرخص قيمة أعلى.</p>
${formula(`cost = 1 − repairCost / maxCost
cost = 0.5   (cost unknown)`, '', [['repairCost', 'تكلفة إصلاح هذا المبنى'], ['maxCost', 'أغلى تكلفة إصلاح بين كل المباني المقيَّمة (حاليًا 314,400 دولار)'], ['0.5', 'قيمة محايدة عند الجهل بالتكلفة: لا تكافئ ولا تعاقب']])}
${ex('مثال', `<p>تكلفة ${n('7,700')} دولار، فقيمتها ${f('1 − 7700 / 314400 = 0.9755')}. أما المبنى الأغلى نفسه فيأخذ ${n('0')}.</p>`)}

${h(1, '4', 's4', 'الخطوة 2: الأوزان بطريقة AHP')}
<p>بدلًا من كتابة الأوزان مباشرة (وهذا صعب)، نجيب عن أسئلة بسيطة: <strong>«كم مرة المعيار الأول أهم من الثاني؟»</strong>. عندنا خمسة معايير، فهناك ${n('10')} أسئلة، سؤال لكل معيارين.</p>
${h(2, '4.1', 's4-1', 'مقياس الإجابة (مقياس ساعاتي)')}
${table(['القيمة', 'المعنى'], [['1', 'متساويان'], ['3', 'الأول أهم باعتدال'], ['5', 'الأول أهم بقوة'], ['7', 'الأول أهم بقوة كبيرة'], ['9', 'الأول أهم بشكل مطلق'], ['1/3 ، 1/5 …', 'العكس: الثاني هو الأهم']], { ltr: [0], widths: ['25%', '75%'] })}
${h(2, '4.2', 's4-2', 'مصفوفة المقارنات')}
<p>نضع الإجابات في جدول ${f('5 × 5')}. القطر كله ${n('1')} لأن المعيار يساوي نفسه، والنصف السفلي مقلوب النصف العلوي.</p>
${formula(`a<sub>ii</sub> = 1
a<sub>ji</sub> = 1 / a<sub>ij</sub>`, '', [['a<sub>ii</sub> = 1', 'المعيار يساوي نفسه في الأهمية'], ['1 / a<sub>ij</sub>', 'إذا كان الضرر أهم من التكلفة 5 مرات، فالتكلفة بالنسبة إلى الضرر 1/5']])}
<p>الإجابات المحفوظة حاليًا في المشروع:</p>
${table(['A', 'damage', 'usage', 'heritage', 'collapse', 'cost'], [['damage', '1', '3', '2', '2', '5'], ['usage', '1/3', '1', '2', '2', '1'], ['heritage', '1/2', '1/2', '1', '1', '2'], ['collapse', '1/2', '1/2', '1', '1', '2'], ['cost', '1/5', '1', '1/2', '1/2', '1']], { ltr: [0, 1, 2, 3, 4, 5], dir: 'ltr', cls: 'matrix' })}
<p>اقرأ الصف الأول: الضرر أهم من الاستخدام ${n('3')} مرات، ومن التراث مرتين، ومن خطر الانهيار مرتين، ومن التكلفة ${n('5')} مرات.</p>

${h(2, '4.3', 's4-3', 'من المصفوفة إلى الأوزان')}
<p>الفكرة: نبحث عن أوزان تجعل كل خانة قريبة من «وزن الأول ÷ وزن الثاني». تفعل الشيفرة ذلك هكذا:</p>
<ol class="plain">
<li>نبدأ بأوزان متساوية: ${n('0.2')} لكل معيار.</li>
<li>نضرب المصفوفة في الأوزان، ثم نقسم الناتج على مجموعه ليصبح مجموعه ${n('1')}.</li>
<li>نكرر الخطوة الثانية حتى تتوقف الأوزان عن التغير.</li>
</ol>
${formula(`w<sub>new</sub> = A·w / Σ(A·w)`, '', [['A·w', 'ضرب المصفوفة في الأوزان: نضرب كل صف في الأوزان ونجمع'], ['Σ(A·w)', 'مجموع النواتج؛ نقسم عليه حتى يصبح مجموع الأوزان 1'], ['w<sub>new</sub>', 'الأوزان الجديدة؛ نعيد بها الحساب حتى تثبت']])}
<p>النتيجة في المشروع:</p>
${table(['المعيار', 'الوزن', 'بالنسبة المئوية'], [['الضرر', '0.398', '39.8%'], ['أهمية الاستخدام', '0.197', '19.7%'], ['القيمة التراثية', '0.152', '15.2%'], ['خطر الانهيار', '0.152', '15.2%'], ['كفاءة التكلفة', '0.100', '10.0%'], ['المجموع', '1.000', '100%']], { ltr: [1, 2], widths: ['50%', '25%', '25%'] })}

${h(2, '4.4', 's4-4', 'هل الإجابات متسقة؟ (CR)')}
<p>قد نتناقض دون أن ننتبه: «الضرر أهم من الاستخدام، والاستخدام أهم من التراث، لكن التراث أهم بكثير من الضرر!». نسبة الاتساق ${e('CR')} تكشف ذلك.</p>
${formula(`λ<sub>max</sub> = average of (A·w)<sub>i</sub> / w<sub>i</sub>
CI = (λ<sub>max</sub> − n) / (n − 1)
CR = CI / RI        (RI = 1.12)
accept if CR < 0.10`, '', [['λ<sub>max</sub>', 'متوسط «ناتج الضرب ÷ الوزن» للصفوف؛ يساوي 5 تمامًا إذا لم يوجد أي تناقض'], ['n', 'عدد المعايير = 5'], ['CI', 'كم زاد λmax على 5، أي مقدار التناقض'], ['RI = 1.12', 'التناقض المتوقع لو أجبنا عشوائيًا (رقم ثابت معروف لخمسة معايير)'], ['CR < 0.10', 'تناقضنا أقل من 10% من تناقض العشوائية، فالإجابات مقبولة']])}
${ex('بأرقام المشروع', `<div dir="ltr" class="ltrblock">λmax = 5.2736<br>CI = (5.2736 − 5) / 4 = 0.0684<br>CR = 0.0684 / 1.12 = 0.0611 &lt; 0.10</div><p>إذن الإجابات متسقة ومقبولة.</p>`)}
${note('ماذا لو كانت CR من 0.10 فأكثر؟', `<p>يرفض النظام الحفظ، ويُظهر المقارنات الأكثر تناقضًا مع قيمة مقترحة لكل منها. لا يمكن أن يعمل النظام بأوزان متناقضة.</p>`, 'warn')}

${h(1, '5', 's5', 'الخطوة 3: الدرجة بطريقة SAW')}
${formula(`priority = (w<sub>1</sub>×v<sub>1</sub> + w<sub>2</sub>×v<sub>2</sub> + w<sub>3</sub>×v<sub>3</sub> + w<sub>4</sub>×v<sub>4</sub> + w<sub>5</sub>×v<sub>5</sub>) × 100`, 'المعادلة الأساسية', [['w<sub>i</sub> × v<sub>i</sub>', 'أهمية المعيار × قيمة المبنى عليه'], ['+', 'نجمع المعايير الخمسة'], ['× 100', 'لتصبح الدرجة من 0 إلى 100، ثم تُقرَّب إلى منزلة عشرية واحدة']])}
<p>كل حدّ ${f('w × v × 100')} نسميه <strong>مساهمة</strong> المعيار، أي عدد النقاط التي أضافها إلى الدرجة. هذه المساهمات تظهر شريطًا ملونًا في لوحة المعلومات.</p>

${h(1, '6', 's6', 'مثال كامل بأرقام حقيقية')}
<p>المبنى ${p('12345643')} «علي» في حي الأعظمية، من السجل الحقيقي: سكني، ضرره ${n('58%')}، غير تراثي، بعيد عن الطرق الرئيسية، تكلفة إصلاحه ${n('5,465')} دولار.</p>
${table(['المعيار', 'القيمة v', 'الوزن w', 'المساهمة = w × v × 100'], [
    ['الضرر', '58 / 100 = 0.58', '0.3982', '23.09'],
    ['أهمية الاستخدام', 'RESIDENTIAL = 0.60', '0.1970', '11.82'],
    ['القيمة التراثية', '0', '0.1522', '0.00'],
    ['خطر الانهيار', '0.58 × 0.5 = 0.29', '0.1522', '4.41'],
    ['كفاءة التكلفة', '1 − 5465 / 314400 = 0.9826', '0.1004', '9.86'],
    ['<strong>الدرجة</strong>', '', '', '<strong>49.2</strong>'],
  ], { ltr: [1, 2, 3], widths: ['24%', '38%', '14%', '24%'] })}
${formula(`23.09 + 11.82 + 0 + 4.41 + 9.86 = 49.18  (rounded: 49.2)`, 'الجمع')}
<p>وللمقارنة، المبنى الأول في الترتيب (${p('way/1148940614')}، من البيانات التجريبية): ثقافي، ضرره ${n('75%')}، تراثي، قرب طريق رئيسي، وتكلفته ${n('7,700')} دولار:</p>
${formula(`29.86 + 13.79 + 15.22 + 11.42 + 9.79 = 80.1`, '', [['29.86', 'الضرر: 0.3982 × 0.75 × 100'], ['13.79', 'الاستخدام (ثقافي): 0.1970 × 0.70 × 100'], ['15.22', 'التراث: 0.1522 × 1 × 100'], ['11.42', 'خطر الانهيار (قرب طريق): 0.1522 × 0.75 × 100'], ['9.79', 'التكلفة: 0.1004 × 0.9755 × 100']])}
<p>تقدّم هذا المبنى لأنه تراثي وقرب طريق رئيسي وأشد ضررًا، وهذا ما يراه المهندس في لوحة التفصيل.</p>

${h(1, '7', 's7', 'متى تتحدّث الدرجات؟')}
<p>تُخزَّن الدرجات في جدول ${c('priority_scores')}، وتتحدث تلقائيًا:</p>
<ul>
<li><strong>مبنى واحد</strong> عند اعتماد كشف ضرر له، أو تعديل تكلفته أو تراثه أو استخدامه.</li>
<li><strong>كل المباني</strong> عند تغيير الأوزان، أو تعديل طريق رئيسي، أو تغيير العملة، أو تغيّر أغلى تكلفة.</li>
</ul>
<div class="figure">${svg}<div class="figcap">من الحدث إلى الشاشة.</div></div>
<p>وتظهر الدرجات في: بطاقة «أولويات التدخّل» (أعلى ${n('20')} مبنى)، وعمود «الأولوية» في جدول المباني، ولوحة المبنى، والخريطة ثلاثية الأبعاد (لون بنفسجي، والأغمق أعلى أولوية)، وملف ${p('priorities.csv')}. وكل مستخدم يرى مباني أحيائه فقط.</p>

${h(1, '8', 's8', 'أين نجد ذلك في الشيفرة؟')}
<p>الجدول التالي يدل على مكان كل جزء: الملف، والدالة، وسطر البداية والنهاية. المسارات تبدأ من جذر المشروع، وكل سطر في الجدول فُحص آليًا مقابل الملف الحقيقي عند بناء هذا الملف.</p>
${table(['الجزء', 'الملف', 'الدالة', 'من سطر', 'إلى سطر'], mapRows, { cls: 'map long', ltr: [1, 2, 3, 4], widths: ['25%', '37%', '24%', '7%', '7%'] })}
<p>وهذه أهم ثلاثة مقاطع كما هي في الشيفرة، بأرقام أسطرها الحقيقية:</p>
${code(MATH, 123, 129, 'تحويل المعايير إلى 0..1')}
${code(MATH, 73, 78, 'حساب λmax وCI وCR')}
${code(MATH, 136, 142, 'الدرجة والمساهمات (SAW)')}
<p>واختبارات الوحدة في ${p('backend/src/priority/')} تتحقق من كل معادلة في هذا الملف، ومنها مصفوفة متناقضة يجب رفضها، وتحديث الترتيب بعد اعتماد كشف.</p>

${h(1, '9', 's9', 'كيف نعرف أن الترتيب جيد؟')}
<p>نقارن النظام بخبير: نختار ${n('30')} مبنى عشوائيًا ونعرضها على الخبير دون درجات، فيختار أهم ${n('10')}. ثم نعدّ كم منها موجود في أعلى ${n('10')} عند النظام.</p>
${formula(`Precision@10 = (buildings in both lists) / 10`, '', [['Precision@10', 'نسبة الاتفاق بين النظام والخبير على أهم 10 مبانٍ'], ['0.70', 'مثلًا: 7 مبانٍ مشتركة من 10'], ['0.33', 'ما نتوقعه تقريبًا لو كان الترتيب عشوائيًا']])}
${note('النتيجة الحالية', `<p>لا توجد نتيجة محفوظة بعد. الخطوة التالية جلسة تقييم مع مهندس مختص.</p>`, 'info')}

${h(1, '10', 's10', 'أسئلة شائعة')}
<div class="qa"><div class="q">لماذا ${e('SAW')}؟</div><div>لأنها أبسط طريقة وأوضحها: الدرجة مجموع أجزاء، ونستطيع عرض كل جزء وشرحه.</div></div>
<div class="qa"><div class="q">لماذا ${e('AHP')} للأوزان؟</div><div>لأن المقارنة بين شيئين أسهل على الإنسان من كتابة أوزان مباشرة، و${e('AHP')} يكشف التناقض في الإجابات.</div></div>
<div class="qa"><div class="q">لماذا هذه الأوزان؟</div><div>المطلوب كان تقريبًا: الضرر ${n('40%')}، الاستخدام ${n('20%')}، التراث ${n('15%')}، خطر الانهيار ${n('15%')}، التكلفة ${n('10%')}. اخترنا مقارنات متسقة تعطي ذلك، ويمكن تغييرها من الإعدادات.</div></div>
<div class="qa"><div class="q">ماذا تعني ${f('CR = 0.061')}؟</div><div>أن التناقض في إجاباتنا نحو ${n('6%')} من تناقض الإجابات العشوائية، وهو أقل من الحد ${n('10%')}.</div></div>
<div class="qa"><div class="q">ما حدود هذه الطريقة، وما التالي؟</div><div>الأوزان رأي بشري، والبيانات الحقيقية قليلة حتى الآن (${n('8')} مبانٍ حقيقية و${n('80')} مبنى تجريبيًا للعرض)، والقرب من الطريق إما «قريب» أو «بعيد» دون تدرّج. والخطوة التالية: تعلّم الأوزان من قرارات المهندسين الفعلية، وترتيب ثانٍ لأولوية <strong>الكشف</strong> الميداني في تطبيق الهاتف.</div></div>
`;
}

export const CONTENT = { entries: ENTRIES, mermaid: MERMAID, body };
