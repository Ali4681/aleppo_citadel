# موجز عرض مشروع التخرّج — أطلس حلب (Aleppo Atlas)

> أُعدّ هذا الموجز في 28 نوفمبر 2026 من قراءة الكود وقاعدة البيانات وملفات GIS مباشرةً. كل رقم هنا مأخوذ من الملفات أو من استعلام على قاعدة البيانات المحلية. ما لم يظهر في الملفات موضوع تحت عنوان **«للتأكيد»**.

---

## 1. المشروع

### الاسم الرسمي

الاسم المستخدم في واجهة التطبيق: **«أطلس حلب — المدينة القديمة»** (Aleppo Atlas — Old City)، من `frontend/src/i18n/messages/ar.json` (`meta.siteTitle`).

أسماء أخرى موجودة في الكود:

| المكان | الاسم |
|---|---|
| عنوان Swagger للـ API | `Aleppo City Assets API` |
| اسم حزمة الواجهة | `old-aleppo-3d` |
| ترخيص نموذج القلعة | `Aleppo Voxel Atlas` |
| لوحة الإدارة | «إدارة الأصول · أطلس حلب» |

**للتأكيد:** الاسم الرسمي المسجّل لدى الجامعة (العنوان العربي والإنجليزي على الغلاف).

### ملخص في فقرة

أطلس حلب منصة ويب لتوثيق حالة المباني والبنية التحتية في حلب القديمة ومحيط القلعة. تجمع المنصة بين خريطة ثلاثية الأبعاد للمدينة، مبنية بالـ voxels من بيانات OpenStreetMap بعد معالجتها في QGIS وPython، وبين سجلّ إداري للأصول (المباني والطرق وشبكات الخدمات) محفوظ في PostgreSQL. يسجّل المحرّر لكل مبنى نسبة الضرر وكلفة إعادة التأهيل وتاريخ الكشف وملاحظاته، فتنعكس القراءة فورًا بلون الضرر على النموذج ثلاثي الأبعاد. تعرض لوحة المعلومات توزيع الضرر وتقدّم التقييم وأكثر المباني تضررًا والكلفة التقديرية. يُحفظ كل تعديل في سجلّ تغييرات يذكر الفاعل والوقت والقيم قبل التعديل وبعده، ويمكن تصدير السجلّ إلى CSV. الواجهة كاملة بالعربية والإنجليزية، باتجاهي RTL وLTR، وبوضعين فاتح وداكن.

### المشكلة التي يحلّها

- **غياب سجلّ موحّد للضرر.** بيانات الضرر في حلب القديمة متفرقة بين تقارير ورقية وصور ومسوحات جزئية. لا يوجد سجلّ رقمي واحد تعتمد عليه الجهات الحكومية لمعرفة ما قُيِّم وما تضرّر وكم تكلّف إعادة التأهيل.
- **صعوبة قراءة الضرر مكانيًا.** الجداول وحدها لا تُظهر أين يتركّز الضرر. ربط كل سجلّ بمبناه على نموذج ثلاثي الأبعاد يجعل الصورة مقروءة لصانع القرار.
- **المساءلة.** كل تعديل مسجّل باسم من أجراه ووقته وعنوان IP، فيمكن تتبّع أي رقم إلى مصدره.
- **الأولويات والميزانية.** ترتيب المباني حسب نسبة الضرر وجمع كلفة الإصلاح يساعدان على توزيع الموارد.
- **الجهة المستفيدة:** الدولة، أي مجلس المدينة ومديرية الآثار والجهات المعنية بإعادة الإعمار. حساب المدير الأول في الكود اسمه الافتراضي `City administrator`.

**للتأكيد:** اسم الجهة الحكومية المستهدفة بالتحديد (مجلس مدينة حلب؟ المديرية العامة للآثار والمتاحف DGAM؟).

---

## 2. التقنيات المستخدمة

الإصدارات أدناه هي **المثبّتة فعليًا** في `node_modules` وبيئات Python، وبين قوسين النطاق المكتوب في `package.json` عند الاختلاف.

### الواجهة الأمامية (`frontend/`)

| التقنية | الإصدار | الاستخدام |
|---|---|---|
| Next.js | 16.4.6 | App Router، والبناء بـ `next build --webpack` |
| React / React DOM | 19.3.0 | |
| Three.js | 0.160.0 | محرّك العرض ثلاثي الأبعاد (`@types/three` 0.160.0) |
| TypeScript | 5.9.3 (`^5.9.0`) | strict |
| tsx | 4.23.15 | تشغيل سكربتات بناء البيانات |
| Playwright | 1.64.1 | اختبارات المتصفح ولقطات الشاشة |
| Node.js | ‎>= 20.9 مطلوب (المثبّت محليًا v24.18.0) | |
| i18n | مكتبة داخلية (`src/i18n`) | عربي وإنجليزي، 1,142 مفتاحًا لكل لغة |
| التصميم | CSS tokens داخلية (`src/app/tokens.css`) | نظام «Graphite & Olive»، بدون Tailwind |

### الخادم (`backend/`)

| التقنية | الإصدار | الاستخدام |
|---|---|---|
| NestJS (`@nestjs/core`, `common`, `platform-express`) | 12.6.0 (`^12.0.1`) | إطار الـ API، ESM |
| Express | 5.3.0 | محوّل HTTP |
| `@nestjs/swagger` | 12.1.2 | توثيق OpenAPI على `/api/docs` |
| `@nestjs/throttler` | 6.8.0 | تحديد معدّل الطلبات |
| Prisma (`prisma`, `@prisma/client`, `@prisma/adapter-pg`) | 7.10.1 | ORM والـ migrations |
| pg | 8.23.1 | مشغّل PostgreSQL |
| class-validator / class-transformer | 0.15.1 / 0.5.1 | التحقق من المدخلات |
| dotenv | `^18.0.10` | |
| TypeScript | 6.0.3 (`^6.0.2`) | |
| Vitest | 4.1.12 (`^4.1.2`) | اختبارات الوحدات وE2E، مع supertest `^7.0.0` |
| oxlint / prettier | `^1.58.0` / `^3.4.2` | الفحص والتنسيق |

### قاعدة البيانات

| التقنية | الإصدار |
|---|---|
| PostgreSQL | **18.4** (التثبيت المحلي على Windows، من `select version()`). يوفّر `docker-compose.yml` صورة `postgres:18-alpine` كبديل. |

> ملاحظة للنقاش: الأشكال الهندسية مخزّنة في عمود `JsonB` (GeoJSON) مع أعمدة حدود (bbox) من نوع `Decimal` عليها فهرس، **وليس PostGIS**. البحث المكاني يعمل بتقاطع الـ bbox.

### المصادقة والأمان

| العنصر | التنفيذ |
|---|---|
| رمز الدخول | JWT بخوارزمية HS256، **مكتوب يدويًا** بـ `node:crypto` (`createHmac`) دون مكتبة passport أو jsonwebtoken. صلاحيته 8 ساعات (`expiresIn: 28800`). |
| كلمات المرور | `scrypt` مع ملح عشوائي بطول 16 بايت ومقارنة `timingSafeEqual` |
| إلغاء الجلسات | حقل `tokenVersion` يزداد عند تغيير كلمة المرور أو الدور أو التعطيل، فتسقط كل الرموز القديمة |
| الحماية من الإغراق | 120 طلبًا في الدقيقة عامًّا، و5 محاولات دخول في الدقيقة |
| CORS | قائمة مصادر مسموحة من `CORS_ORIGIN` |
| التحقق | `ValidationPipe` بخيارات `whitelist` و`forbidNonWhitelisted` |
| أول مدير | يُنشأ تلقائيًا من `ADMIN_EMAIL` و`ADMIN_PASSWORD` في `.env` |

### GIS والمعالجة ثلاثية الأبعاد

| الأداة | الإصدار | الاستخدام |
|---|---|---|
| QGIS | 4.2.3 «Belém do Pará» (من ملفات `.qmd` و`lilian.qgz`) | القصّ والتنظيف وإضافة الارتفاع والتصدير |
| QuickOSM (إضافة QGIS) | للتأكيد | جلب بيانات OSM (أسماء الملفات `OsmQuery_*` ووسم `quickosm_query` في المشروع) |
| VoxCity | **1.7.0** (في `D:\lilian\aleppo_voxel\voxenv`) | تحويل OBJ إلى voxels بدقة 2 م |
| Python | 3.13 (من ملفات `cpython-313.pyc`) | |
| geopandas / shapely / pyproj | 1.2.0 / 2.2.0 / 3.8.0 | |
| numpy / pyarrow / pytest | 2.5.4 / 26.0.0 / 9.1.1 | خط voxels داخل المشروع (`processing/requirements.txt`) |
| trimesh | 5.2.0 في المشروع، و5.1.1 في بيئة VoxCity | قراءة OBJ وGLTF |
| mapbox-earcut / pillow / scipy / networkx | 2.1.0 / 13.0.0 / 1.18.1 / 3.7 | نموذج القلعة (`processing/citadel/requirements.txt`) |

### خط معالجة البيانات

```
OSM ──QuickOSM──▶ QGIS ──قصّ/تنظيف/h_m──▶ GeoJSON ──make_obj.py──▶ OBJ ──VoxCity──▶ voxels (.pkl/.h5) ──▶ عارض الويب
```

في الملفات **مساران** يجب التمييز بينهما أثناء الدفاع:

1. **المسار A، تجربة VoxCity** (`D:\lilian`، من 7 إلى 24 أكتوبر). هو المطابق تمامًا للتسلسل أعلاه: QuickOSM ← QGIS ← GeoJSON بحقل `h_m` ← OBJ بوحدة المتر ← VoxCity 1.7.0 بدقة 2 م ← شبكة voxels بأبعاد 1021×948×11 ← عارض HTML ثابت (`aleppo-site`) قابل للنشر على Vercel أو Render.
2. **المسار B، المنصة الحالية** (`D:\aleppo_citadel`). يبدأ بتصديرات QuickOSM نفسها من QGIS (`frontend/qgis/01..04`)، ثم يمرّ بخط voxels **مكتوب داخل المشروع** بـ Python (`processing/run.py` مع geopandas وshapely وEPSG:32637). هذا الخط ينتج نماذج بدقة 1 و2 و5 م على شكل ملفات ثنائية يعرضها Three.js، ويستورد المباني والطرق إلى PostgreSQL. **التطبيق الحالي لا يستدعي VoxCity**؛ المسار B يطبّق المنهج نفسه ويضيف عليه ربط كل voxel بمعرّف المبنى في قاعدة البيانات.

التفاصيل الكاملة خطوة بخطوة في القسم 9.

---

## 3. البنية المعمارية

> حُدّث هذا القسم في 28 نوفمبر 2026 بعد إضافة الأدوار والصلاحيات، والأحياء، وسياسة كلمات المرور، ونقل الشبكات إلى قاعدة البيانات. كل ما تغيّر معلَّم بـ **(جديد)**.

### ما الذي تغيّر باختصار (جديد)

| قبل | الآن |
|---|---|
| الخريطة ثلاثية الأبعاد و`/map/assets.geojson` متاحتان للزائر دون حساب | **لا وصول دون تسجيل دخول (جديد).** كل مسار في الـ API يرفض الطلب بـ 401 دون رمز، ما عدا `POST /auth/login`. وكل صفحة وملف في الواجهة يحتاج جلسة، بما في ذلك `/aleppo-3d` وملفات النموذج في `public/` |
| دوران ثابتان في enum (`ADMIN` و`EDITOR`) وحارس `RolesGuard` يفحص اسم الدور | **صلاحيات مخزّنة كبيانات (جديد):** 23 صلاحية و7 أدوار في جداول، وحارس عام واحد `AccessGuard` يفحص **مفتاح الصلاحية** لا اسم الدور. يمكن إنشاء دور جديد من صفحة «الأدوار والصلاحيات» دون تعديل الكود |
| كل محرّر يرى كل السجلّات | **تقييد بالحي (جديد):** كل استعلام (القوائم، السجلّ الواحد، لوحة المعلومات، الخريطة، التصدير، طابور المراجعة) يقتصر على أحياء المستخدم ما لم يملك `areas.all` |
| المحرّر يكتب التقييم مباشرة على المبنى | **سير اعتماد (جديد):** مسودة ← مقدَّم ← معتمد (يُطبَّق على السجلّ) أو مرفوض بسبب إلزامي |
| الشبكات مولّدة في المتصفح (`src/lib/map/simulation.ts`) | **الشبكات في PostgreSQL (جديد):** بذرة ثابتة تكتب الهندسة نفسها بـ `source = "simulated"`، وتقرؤها الخريطة من `GET /networks/geojson`. حُذف `simulation.ts` |
| كلمة مرور من 8 أحرف | **سياسة كلمات المرور (جديد):** 12 حرفًا على الأقل، ورفض الكلمات الشائعة، وقفل الحساب 15 دقيقة بعد 5 محاولات فاشلة |

### الطبقات

| الطبقة | المكوّن | المسؤولية |
|---|---|---|
| العميل (Client) | Next.js على `127.0.0.1:3000` | لوحة الإدارة `/admin/assets` (SPA بأقسام تُحدَّد من الرابط `?section=`)، والخريطة ثلاثية الأبعاد `/aleppo-3d` التي تُعرض داخل اللوحة. **المسار `/` يحوّل الآن إلى `/admin/assets` (جديد)** |
| **حارس الواجهة (جديد)** | `src/proxy.ts` (بديل middleware في Next 16) و`src/lib/server-session.ts` | يتحقق من كوكي الجلسة `aleppo_session` (httpOnly) بسؤال الـ API ‏`GET /auth/me`، مع تخزين النتيجة 60 ثانية. الصفحة دون جلسة تحوَّل إلى شاشة الدخول، والملف دون جلسة يُرفض بـ 401. المفتوح فقط: شاشة الدخول و`/session` وملفات البناء `_next/static` |
| **مسار الجلسة (جديد)** | `src/app/session/route.ts` | ‏`POST` يضع الكوكي بعد الدخول و`DELETE` يحذفه، مع رفض أي طلب من مصدر آخر (مقارنة Origin بـ Host) |
| الملفات الثابتة | `frontend/public/` | نماذج voxels والقلعة والجامع الأموي وطبقات الألوان. **صارت محمية بالجلسة (جديد)** |
| الـ API | NestJS على المنفذ 8000، بالبادئة `/api/v1` | REST وSwagger |
| **المصادقة والتفويض (جديد)** | `AccessGuard` عام (APP_GUARD) مع المزخرفات `@Public` و`@SignedIn` و`@Requires` و`@RequiresAny` | يحمّل المستخدم وأدواره وصلاحياته وأحياءه من القاعدة **في كل طلب**، فيسري أي تغيير في الصلاحيات فورًا. أي مسار بلا سياسة مكتوبة يُرفض. من عليه تغيير كلمة المرور يتلقّى 403 `PASSWORD_CHANGE_REQUIRED` في كل مكان عدا شاشة التغيير |
| البيانات | PostgreSQL 18 عبر Prisma 7 | **16 جدولًا، و11 enum، و8 migrations (جديد)** |
| GeoJSON | `GET /map/assets.geojson?bbox=&includePending=` (**يحتاج `map.view` الآن، جديد**) و`GET /assets/geojson` (يحتاج `export`) | يرسم الضرر والألوان من القاعدة فوق النموذج، مقيّدًا بأحياء المستخدم |
| **الشبكات (جديد)** | `GET /networks/geojson?bbox=&types=` و`GET /networks/export.geojson` | الشبكات والعقد والمقاطع من القاعدة، مع شارة «بيانات تجريبية» في الخريطة ومفتاحها |
| بلاطات الخريطة (tiles) | **لا يوجد خادم بلاطات في التطبيق.** طبقتا OSM Standard وEsri Satellite مستخدمتان داخل QGIS فقط. | |

### كيف تتواصل الطبقات

1. يفتح المستخدم `/admin/assets` فيرى شاشة الدخول. يرسل `POST /auth/login` فيحصل على Bearer token وعلى بيانات حسابه: أدواره وصلاحياته وأحياؤه وصفحة الهبوط. **(جديد)** تضع الواجهة الرمز في كوكي httpOnly عبر `POST /session` حتى يستطيع `proxy.ts` حماية الصفحات والملفات الثابتة.
2. **(جديد)** إن كانت كلمة المرور أقصر من السياسة الحالية أو أعاد المدير تعيينها، تظهر شاشة «حدّث كلمة المرور» قبل أي شيء آخر.
3. **(جديد)** تبني الواجهة القائمة الجانبية من الصلاحيات (`SECTION_ACCESS` في `AdminConsole.tsx`)، وتفتح صفحة الهبوط الخاصة بالدور. أي رابط مباشر لقسم غير مسموح يعرض صفحة «لا تملك صلاحية».
4. يحمّل المتصفح النموذج ثلاثي الأبعاد من `public/` (بعد التحقق من الكوكي)، ثم يطلب `GET /map/assets.geojson?bbox=…` بالرمز، و**(جديد)** `GET /networks/geojson?bbox=…&types=…` لرسم الشبكات من القاعدة.
5. كل عملية كتابة تجري داخل `prisma.$transaction` وتضيف سطرًا في `AuditEvent` **مع معرّف الفاعل ودوره (جديد)**. الدخول والقفل وإدارة الحسابات تُسجَّل في `security_events` **(جديد)**.

```mermaid
flowchart LR
  subgraph Browser["المتصفح"]
    ADMIN["/admin/assets<br/>Admin console SPA<br/>sidebar from permissions"]
    MAP["/aleppo-3d<br/>Three.js voxel city<br/>(iframe in the console)"]
  end
  subgraph Next["Next.js 16 (port 3000)"]
    PROXY["proxy.ts (جديد)<br/>cookie aleppo_session<br/>checked via /auth/me, 60 s cache"]
    SESSION["/session route (جديد)<br/>POST sets / DELETE clears cookie"]
    STATIC["public/<br/>aleppo-model-1m/2m/5m *.bin<br/>citadel-scan, grand-mosque.glb<br/>map-overlays"]
  end
  subgraph API["NestJS 12 API (port 8000, /api/v1)"]
    GUARD["AccessGuard (جديد, global)<br/>+ ThrottlerGuard 240/min"]
    AUTH["AuthModule<br/>login, lockout, /me"]
    ADM["AdminModule (جديد)<br/>users, roles, neighborhoods,<br/>settings, security log"]
    ASSETS["AssetsModule<br/>registers, dashboard, export,<br/>worklists, audit, /map"]
    ASM["AssessmentsModule (جديد)<br/>draft → submit → approve/reject"]
    NET["NetworksModule (جديد)<br/>/networks/geojson, export"]
    SEC["SecurityLogService (جديد)"]
    PRISMA["PrismaModule"]
  end
  DB[("PostgreSQL 18<br/>16 tables")]
  subgraph Offline["المعالجة خارج الخادم"]
    PY["processing/run.py"]
    IMP["scripts/import-existing-map.ts"]
    SEED["prisma/seed-networks.ts (جديد)<br/>prisma/seed-test-users.ts (جديد)"]
  end

  ADMIN -->|"POST /auth/login → JWT"| AUTH
  ADMIN -->|"POST /session"| SESSION
  ADMIN -->|"Bearer JWT"| GUARD
  MAP -->|"GET *.bin (cookie)"| PROXY
  PROXY --> STATIC
  PROXY -.->|"GET /auth/me"| AUTH
  MAP -->|"GET /map/assets.geojson (map.view)"| GUARD
  MAP -->|"GET /networks/geojson (networks.view)"| GUARD
  GUARD --> AUTH
  GUARD --> ADM
  GUARD --> ASSETS
  GUARD --> ASM
  GUARD --> NET
  AUTH --> SEC
  ADM --> SEC
  AUTH --> PRISMA
  ADM --> PRISMA
  ASSETS --> PRISMA
  ASM --> PRISMA
  NET --> PRISMA
  SEC --> PRISMA
  PRISMA --> DB
  PY -->|"*.bin, manifest.json"| STATIC
  IMP --> DB
  SEED --> DB
```

### وحدات الخادم ونقاط النهاية

البادئة لكل المسارات `/api/v1`. المجموع **78 handler (جديد، كان 52)**: ‏43 في `assets.controller.ts` (منها `/map`)، و19 في `admin.controller.ts`، و9 في `assessments.controller.ts`، و3 في `me.controller.ts`، و2 في `auth.controller.ts`، و2 في `networks.controller.ts`. حُذف `app.controller.ts` ومسار `GET /assets/overview`. يفحص اختبار e2e (`test/app.e2e-spec.ts`) كل المسارات: كلها تعيد 401 دون رمز عدا `POST /auth/login`.

| الوحدة | الملف | الدور |
|---|---|---|
| `AppModule` | `src/app.module.ts` | الجذر، ويسجّل `ThrottlerGuard` (240 طلبًا في الدقيقة) و**`AccessGuard` (جديد)** عامّين |
| `PrismaModule` | `src/prisma/` | اتصال قاعدة البيانات |
| **`AccessService` و`AccessGuard` (جديد)** | `src/access/` | كتالوج الصلاحيات والأدوار (`catalog.ts`)، ومزامنته مع القاعدة عند الإقلاع، وبناء «الفاعل» في كل طلب، ودوال التقييد بالحي (`districtWhere` و`areaScope`) |
| `AuthModule` | `src/auth/` | الدخول، و**القفل بعد المحاولات الفاشلة (جديد)**، و**سياسة كلمات المرور `password-policy.ts` (جديد)**، والملف الشخصي |
| **`AdminModule` (جديد)** | `src/admin/` | المستخدمون، والأدوار، والأحياء، والإعدادات، وسجلّ الأمان، وقواعد منع القفل الذاتي |
| `AssetsModule` | `src/assets/` | المباني والطرق والشبكات والعقد والمقاطع، ولوحة المعلومات، والتصدير، وسجلّ التغييرات، والخريطة، و**قوائم العمل للتكاليف والتراث (جديد)** |
| **`AssessmentsModule` (جديد)** | `src/assessments/` | سير اعتماد الكشوفات |
| **`NetworksModule` (جديد)** | `src/networks/` | GeoJSON الشبكات حسب النافذة والنوع، والتصدير |
| **`SecurityLogService` (جديد)** | `src/security/` | كتابة أحداث الأمان |

**Authentication** (`/auth`)

| الطريقة | المسار | الصلاحية |
|---|---|---|
| POST | `/auth/login` | عام. **10 محاولات في الدقيقة (جديد)**، و**بعد 5 محاولات فاشلة يُقفل الحساب 15 دقيقة ويرد بـ 423 `ACCOUNT_LOCKED` (جديد)** |
| GET | `/auth/me` | أي مستخدم مسجّل (حتى أثناء إلزام تغيير كلمة المرور) |

> **(جديد)** انتقلت مسارات `/auth/users` إلى `/admin/users`، وحُذف `PATCH /auth/password` لصالح `POST /me/change-password`.

**Profile** (`/me`) لأي مستخدم مسجّل، ولا يغيّر إلا سجلّه هو

| الطريقة | المسار |
|---|---|
| GET | `/me` |
| PATCH | `/me` (الاسم، أو البريد بشرط كلمة المرور الحالية؛ 10 في الدقيقة) |
| POST | `/me/change-password` (يطبّق سياسة 12 حرفًا (جديد)، ويُنهي إلزام التغيير (جديد)، ويسجّل خروج الجلسات الأخرى؛ 5 في الدقيقة) |

**Admin** (`/admin`) **(جديد)**

| المجموعة | المسارات | الصلاحية |
|---|---|---|
| المستخدمون | `GET/POST users`، و`PATCH users/:id` (الاسم، الأدوار، الأحياء، «كل الأحياء»)، و`POST users/:id/suspend` و`reactivate` و`reset-password` (يعيد كلمة مؤقتة مرة واحدة) و`unlock` | `users.manage` |
| الأدوار | `GET permissions` و`GET roles` | `roles.manage` أو `users.manage` |
| | `POST roles` و`PATCH roles/:id` و`DELETE roles/:id` | `roles.manage` |
| الأحياء | `POST/PATCH/DELETE neighborhoods/:id` (إعادة التسمية تنتقل إلى نص `district` في السجلّات؛ الحذف مرفوض ما دام في الحي سجلّات) | `settings.manage` |
| الإعدادات | `PATCH settings` (العملة الافتراضية، إظهار شارة البيانات التجريبية) | `settings.manage` |
| سجلّ الأمان | `GET security-events` | `security.view` |
| مرجعي | `GET /neighborhoods` (كلها للمدير، وإلا أحياء المستخدم) و`GET /settings` | أي مستخدم مسجّل |

**Assets** (`/assets`): كل مسار يحتاج صلاحية محددة، وكل نتيجة مقيّدة بأحياء المستخدم

| المجموعة | المسارات | الصلاحية |
|---|---|---|
| لوحة المعلومات | `GET summary`، و`GET dashboard?includePending=` (**الأرقام المعتمدة افتراضيًا، و`includePending` لمن يعتمد فقط، جديد**) | `dashboard.view` |
| **قوائم العمل (جديد)** | `GET worklists/costs` (مبانٍ متضرّرة بلا كلفة) و`GET worklists/heritage` | `costs.edit` / `heritage.edit` |
| التصدير | `GET export/buildings.csv` و`GET geojson` | `export` |
| | **`GET export/costs.csv` (جديد)** | `export` أو `export.costs` |
| المباني | `GET buildings` و`facets` و`lookup` و`:id` | `buildings.view` |
| | `POST buildings` | `buildings.edit` |
| | `PATCH buildings/:id`: **صلاحيات على مستوى الحقل (جديد).** `buildings.edit` يعدّل كل الحقول، و`costs.edit` حقلي `repairCost` و`costCurrency` فقط، و`heritage.edit` حقول `heritageProtected` و`constructionYear` و`material` و`heritageNotes` فقط. أي حقل آخر يُرفض بـ 403 مع قائمة الحقول المرفوضة | أحد الثلاثة |
| | `DELETE buildings/:id` و`PATCH buildings/:id/restore` | **`records.delete` (جديد)** |
| الطرق والشبكات والعقد والمقاطع | `GET` | `roads.view` / `networks.view` |
| | `POST` و`PATCH` | `roads.edit` / `networks.edit` |
| | `DELETE` و`restore` | `records.delete` |
| سجلّ التغييرات | `GET audit` | `audit.view` (الكل) أو **`audit.view_own` (تغييراتي فقط، جديد)** |

> **(جديد)** الملاحظة الداخلية `editorNote` تُحذف من كل مبنى يغادر الـ API لمن لا يملك `notes.view`. والسجلّ خارج أحياء المستخدم يظهر «غير موجود».

**Assessments** (`/assessments`) **(جديد)**

| الطريقة | المسار | الصلاحية |
|---|---|---|
| GET | `/assessments?status=` و`/assessments/counts` و`/assessments/:id` | `assessments.submit` (كشوفاتي) أو `assessments.approve` (طابور الحي) |
| POST | `/assessments` (مسودة، أو تقديم مباشر) | `assessments.submit` |
| PATCH | `/assessments/:id` (مسودتي أو كشفي المرفوض) | `assessments.submit` |
| POST | `/assessments/:id/submit` | `assessments.submit` |
| DELETE | `/assessments/:id` (حذف مسودتي) | `assessments.submit` |
| POST | `/assessments/:id/approve` (تُطبَّق التغييرات على السجلّ) | `assessments.approve` |
| POST | `/assessments/:id/reject` (السبب إلزامي) | `assessments.approve` |

**Networks** (`/networks`) **(جديد)**

| الطريقة | المسار | الصلاحية |
|---|---|---|
| GET | `/networks/geojson?bbox=minLon,minLat,maxLon,maxLat&types=WATER,…` | `networks.view` |
| GET | `/networks/export.geojson` | `networks.view` و`export` معًا |

**Map**: `GET /map/assets.geojson?bbox=…&includePending=` **يحتاج `map.view` الآن (جديد، كان عامًّا)**.

---

## 4. الأدوار والصلاحيات

### النموذج (جديد)

- **لا يوجد زائر عام بعد الآن (جديد).** كل صفحة وكل مسار يحتاج حسابًا.
- الصلاحيات **بيانات** في الجداول `permissions` و`roles` و`role_permissions` و`user_roles` و`user_areas`. المصدر الأول هو `backend/src/access/catalog.ts`، ويُزامَن مع القاعدة عند الإقلاع.
- الحرّاس يفحصون **مفاتيح الصلاحيات** لا أسماء الأدوار، فدور جديد يُنشأ من صفحة «الأدوار والصلاحيات» يعمل دون تعديل الكود.
- يمكن أن يحمل المستخدم أكثر من دور (حتى 10)، وصلاحياته اتحاد صلاحيات أدواره.
- **الأحياء:** من لا يملك `areas.all` يرى سجلّات أحيائه المسندة إليه فقط (`user_areas`). يوجد أيضًا علَم `allAreas` على المستخدم لمن يرى كل الأحياء، وأُعطي للمحرّرين المنقولين.
- **نقل الحسابات القديمة:** ‏`ADMIN` ← `system_admin`، و`EDITOR` ← `field_engineer` مع «كل الأحياء».

### الصلاحيات الـ 23 (جديد)

| المجموعة | المفتاح | المعنى |
|---|---|---|
| نظرة عامة | `dashboard.view` | عرض لوحة المعلومات |
| | `map.view` | عرض الخريطة ثلاثية الأبعاد |
| البيانات | `buildings.view` / `buildings.edit` | عرض المباني / إنشاؤها وتعديل كل حقولها |
| | `roads.view` / `roads.edit` | عرض الطرق / إنشاؤها وتعديلها |
| | `networks.view` / `networks.edit` | عرض الشبكات / إنشاء الشبكات والعقد والمقاطع وتعديلها |
| | `notes.view` | رؤية الملاحظات الداخلية |
| | `records.delete` | حذف السجلّات واستعادتها |
| | `areas.all` | كل الأحياء دون تقييد |
| الحقول | `costs.edit` | تعديل حقول كلفة الإصلاح |
| | `heritage.edit` | تعديل حقول التراث |
| سير العمل | `assessments.submit` | تقديم كشوفات الأضرار |
| | `assessments.approve` | اعتماد الكشوفات أو رفضها |
| التقارير | `export` | تصدير البيانات (CSV وGeoJSON) |
| | `export.costs` | تصدير تقارير التكاليف |
| | `audit.view` / `audit.view_own` | سجلّ التغييرات كاملًا / تغييراتي فقط |
| الإدارة | `users.manage` | إدارة المستخدمين |
| | `roles.manage` | إدارة الأدوار والصلاحيات |
| | `security.view` | سجلّ الأمان |
| | `settings.manage` | الإعدادات والأحياء |

### الأدوار السبعة: ما يراه كل دور وما يفعله (جديد)

| الدور (المفتاح) | صفحة الهبوط | القائمة الجانبية | عدد الصلاحيات |
|---|---|---|:-:|
| مدير النظام (`system_admin`) | لوحة المعلومات | لوحة المعلومات، الخريطة، المباني، الطرق، الشبكات، بانتظار المراجعة، التقارير والتصدير، سجلّ التغييرات، المستخدمون، الأدوار والصلاحيات، سجلّ الأمان، الإعدادات، الملف الشخصي | 23 (كلها) |
| مدير / صاحب قرار (`director`) | لوحة المعلومات | لوحة المعلومات، الخريطة، المباني، الطرق، الشبكات، بانتظار المراجعة، التقارير والتصدير، سجلّ التغييرات، الملف الشخصي | 11 |
| مهندس كشف ميداني (`field_engineer`) | المباني | لوحة المعلومات، الخريطة، المباني، الطرق، الشبكات، كشوفاتي، سجلّ التغييرات (تغييراتي)، الملف الشخصي | 8 |
| مراجع / مدقق (`reviewer`) | بانتظار المراجعة | لوحة المعلومات، الخريطة، المباني، الطرق، الشبكات، بانتظار المراجعة، سجلّ التغييرات، الملف الشخصي | 9 |
| مقدّر تكاليف (`cost_estimator`) | قائمة عمل التكاليف | لوحة المعلومات، الخريطة، المباني، الطرق، الشبكات، قائمة عمل التكاليف، التقارير والتصدير، الملف الشخصي | 9 |
| خبير آثار وتراث (`heritage_specialist`) | قائمة عمل التراث | لوحة المعلومات، الخريطة، المباني، الطرق، الشبكات، قائمة عمل التراث، الملف الشخصي | 8 |
| مسؤول للاطلاع (`read_only_official`) | لوحة المعلومات | لوحة المعلومات، الخريطة، المباني، الطرق، الشبكات، الملف الشخصي | 6 |

القوائم الجانبية أعلاه مأخوذة من تسجيل دخول فعلي بحساب اختبار لكل دور (`.browser-test/roles-check.mjs`).

**مصفوفة القدرات** (✅ مسموح، ◐ مقيّد، ❌ ممنوع):

| القدرة | system_admin | director | field_engineer | reviewer | cost_estimator | heritage_specialist | read_only_official |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| عرض لوحة المعلومات والخريطة والمباني والطرق والشبكات | ✅ | ✅ | ◐ أحياؤه فقط | ✅ | ✅ | ✅ | ✅ |
| كل الأحياء (`areas.all`) | ✅ | ✅ | ❌ (إلا بعلَم `allAreas`) | ✅ | ✅ | ✅ | ✅ |
| رؤية الملاحظات الداخلية | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| إنشاء المباني وتعديل كل حقولها | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| تعديل حقلي الكلفة (`repairCost` و`costCurrency`) | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| تعديل حقول التراث (`heritageProtected` و`constructionYear` و`material` و`heritageNotes`) | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |
| إنشاء الطرق والشبكات والعقد والمقاطع وتعديلها | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| حذف السجلّات واستعادتها | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| تقديم كشف أضرار (ضرر، حالة، ملاحظات، تاريخ الكشف، صور، موقع) | ❌ (يعدّل مباشرة) | ❌ | ✅ لأحيائه | ❌ | ❌ | ❌ | ❌ |
| اعتماد الكشوفات أو رفضها | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |
| مفتاح «تضمين غير المعتمد» في لوحة المعلومات والخريطة | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |
| تصدير CSV المباني وGeoJSON وتصدير الشبكات | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| تصدير تقرير التكاليف CSV | ✅ | ✅ | ❌ | ❌ | ✅ | ❌ | ❌ |
| سجلّ التغييرات | ✅ الكل | ✅ الكل | ◐ تغييراته فقط | ✅ الكل | ❌ | ❌ | ❌ |
| إدارة المستخدمين (إنشاء، أدوار، أحياء، تعليق، إعادة تعيين كلمة المرور، فك القفل) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| إدارة الأدوار والصلاحيات | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| سجلّ الأمان | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| الإعدادات والأحياء | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| الملف الشخصي وتغيير كلمة المرور | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

**في الواجهة:** القائمة الجانبية تعرض الأقسام المسموحة فقط. الرابط المباشر لقسم آخر يعرض صفحة «لا تملك صلاحية». في لوحة المبنى تظهر الحقول التي لا يملك الدور تعديلها للقراءة فقط. الحماية الفعلية كلها في الخادم.

### قواعد الحماية (جديد)

| القاعدة | الرمز في الـ API |
|---|---|
| يبقى دائمًا مدير نظام فعّال واحد على الأقل | `LAST_ADMIN` |
| لا يستطيع أحد إزالة دور مدير النظام عن نفسه | `OWN_ADMIN_ROLE` |
| لا تُنقص صلاحيات دور `system_admin`، فهو يحمل كل الصلاحيات دائمًا | `ADMIN_ROLE_LOCKED` |
| لا يعلّق المستخدم حسابه ولا يعيد تعيين كلمة مروره من صفحة المستخدمين | `OWN_ACCOUNT` |
| الأدوار السبعة المبنية لا تُحذف، والدور المسند لمستخدمين لا يُحذف | `SYSTEM_ROLE` / `ROLE_IN_USE` |
| لا يراجع أحد كشفه | `OWN_ASSESSMENT` |
| الحي الذي فيه سجلّات لا يُحذف | `NEIGHBORHOOD_IN_USE` |
| التعليق وإعادة تعيين كلمة المرور يلغيان جلسات المستخدم (`tokenVersion`). تغيير الأدوار أو الأحياء يسري من الطلب التالي، لأن الصلاحيات تُقرأ من القاعدة في كل طلب | |

### سياسة كلمات المرور (جديد)

| البند | القيمة |
|---|---|
| الطول الأدنى | 12 حرفًا |
| الكلمات الشائعة | مرفوضة (قائمة في `password-policy.ts`)، وكذلك الكلمة التي تحوي اسم المستخدم أو بريده |
| الحسابات القديمة | من كلمة مروره أقصر من السياسة يُلزَم بتغييرها عند الدخول التالي (`mustChangePassword`) |
| القفل | 5 محاولات فاشلة ← قفل 15 دقيقة (HTTP 423)، ويُسجَّل في سجلّ الأمان؛ ويستطيع المدير فك القفل |
| إعادة التعيين | المدير يولّد كلمة مؤقتة تظهر مرة واحدة، ويُلزَم المستخدم بتغييرها |

---

## 5. حالات الاستخدام

### الفاعلون وحالاتهم (جديد)

| الفاعل | حالات الاستخدام |
|---|---|
| **كل مستخدم مسجّل** | تسجيل الدخول؛ تغيير كلمة المرور الإلزامي عند الحاجة **(جديد)**؛ عرض لوحة المعلومات؛ عرض الخريطة ثلاثية الأبعاد مع الشبكات من القاعدة **(جديد)**؛ البحث والتصفية في المباني والطرق والشبكات ضمن أحيائه **(جديد)**؛ تعديل الملف الشخصي وتغيير كلمة المرور؛ تبديل اللغة والوضع؛ تسجيل الخروج |
| **مهندس كشف ميداني** | **(جديد)** إنشاء كشف أضرار لمبنى أو طريق أو عقدة أو مقطع في أحيائه؛ حفظه كمسودة أو تقديمه؛ إرفاق حتى 6 صور؛ تعديل مسودته أو كشفه المرفوض وإعادة تقديمه؛ حذف مسودته؛ متابعة «كشوفاتي»؛ رؤية تغييراته في سجلّ التغييرات |
| **مراجع / مدقق** | **(جديد)** فتح طابور «بانتظار المراجعة» (مع شارة العدد في القائمة)؛ مقارنة القيمة الحالية بالمقترحة ورؤية الصور؛ **اعتماد** الكشف أو **رفضه بسبب إلزامي**؛ تبديل «تضمين غير المعتمد»؛ قراءة سجلّ التغييرات |
| **مدير / صاحب قرار** | كل ما يفعله المراجع، إضافةً إلى: صفحة التقارير والتصدير (CSV المباني، وGeoJSON، والشبكات، والتكاليف) **(جديد)** |
| **مقدّر تكاليف** | **(جديد)** قائمة عمل بالمباني المتضرّرة التي لا كلفة لها؛ تعديل حقلي الكلفة فقط؛ تصدير تقرير التكاليف |
| **خبير آثار وتراث** | **(جديد)** قائمة عمل المباني المحمية أو الناقصة حقول التراث؛ تعديل حقول التراث فقط |
| **مسؤول للاطلاع** | **(جديد)** القراءة فقط: لوحة المعلومات والخريطة والقوائم، دون الملاحظات الداخلية |
| **مدير النظام** | كل ما سبق، والتعديل المباشر لكل الحقول، والحذف والاستعادة، و**(جديد)**: إدارة المستخدمين (الأدوار والأحياء من لوحة جانبية، تعليق، إعادة تعيين كلمة المرور، فك القفل)؛ إنشاء دور جديد بقائمة صلاحيات مجمّعة حسب المجال؛ إدارة الأحياء والإعدادات؛ قراءة سجلّ الأمان |
| **النظام** | مزامنة كتالوج الصلاحيات عند الإقلاع **(جديد)**؛ تطبيق التقييد بالحي على كل استعلام **(جديد)**؛ قفل الحساب بعد 5 محاولات **(جديد)**؛ تسجيل كل تعديل مع دور الفاعل في `AuditEvent` **(جديد)**؛ تسجيل أحداث الأمان **(جديد)**؛ إلغاء الجلسات عبر `tokenVersion`؛ تحديد المعدّل |

> **(جديد)** «الزائر العام» لم يعد فاعلًا: لا شيء متاح دون حساب.

```mermaid
flowchart LR
  FE(["👤 مهندس كشف ميداني"])
  RV(["👤 مراجع / مدقق"])
  DR(["👤 مدير / صاحب قرار"])
  CE(["👤 مقدّر تكاليف"])
  HS(["👤 خبير تراث"])
  RO(["👤 مسؤول للاطلاع"])
  SA(["👤 مدير النظام"])

  subgraph SYS["أطلس حلب"]
    UC1(["تسجيل الدخول<br/>+ تغيير كلمة المرور الإلزامي"])
    UC2(["عرض لوحة المعلومات والخريطة والقوائم<br/>(ضمن الأحياء)"])
    UC3(["تقديم كشف أضرار"])
    UC4(["متابعة كشوفاتي / إعادة التقديم"])
    UC5(["مراجعة الكشف"])
    UC6(["اعتماد الكشف"])
    UC7(["رفض الكشف بسبب"])
    UC8(["تعديل حقول الكلفة"])
    UC9(["تعديل حقول التراث"])
    UC10(["التصدير والتقارير"])
    UC11(["سجلّ التغييرات"])
    UC12(["إدارة المستخدمين والأدوار والأحياء"])
    UC13(["سجلّ الأمان والإعدادات"])
    UC14(["تعديل مباشر وحذف واستعادة"])
  end

  FE --> UC1
  RV --> UC1
  DR --> UC1
  CE --> UC1
  HS --> UC1
  RO --> UC1
  SA --> UC1
  RO --> UC2
  FE --> UC2
  FE --> UC3
  FE --> UC4
  FE -->|"تغييراته فقط"| UC11
  RV --> UC5
  DR --> UC5
  SA --> UC5
  UC5 -. "extend" .-> UC6
  UC5 -. "extend" .-> UC7
  RV --> UC11
  DR --> UC11
  DR --> UC10
  CE --> UC8
  CE -->|"التكاليف فقط"| UC10
  HS --> UC9
  SA --> UC12
  SA --> UC13
  SA --> UC14
  UC3 -. "include: AuditEvent SUBMIT" .-> UC11
  UC6 -. "include: تطبيق على السجلّ + AuditEvent APPROVE" .-> UC11
```

> كل الأدوار تصل إلى «عرض لوحة المعلومات والخريطة والقوائم» (UC2)؛ حُذفت الأسهم المكرّرة من المخطط للوضوح.

### سير اعتماد الكشوفات (جديد)

1. يفتح المهندس الميداني سجلًّا في أحيائه ويضغط «كشف جديد». الحقول المسموحة: للمبنى `damagePercent` و`condition` و`status` و`damageNotes` و`inspectionDate` و`photos` (حتى 6 صور JPEG أو PNG أو WebP) و`geometry` (الموقع)؛ وللطريق والعقدة والمقطع `condition` و`status` و`lastInspectedAt`.
2. يحفظه **مسودة** (`DRAFT`) أو **يقدّمه** مباشرة (`SUBMITTED`). عند التقديم تُحفظ قيم السجلّ الحالية في `baseline`، والحي في `district`.
3. يظهر الكشف في طابور «بانتظار المراجعة» لمن يملك `assessments.approve` في الحي نفسه، الأقدم أولًا، مع شارة العدد في القائمة الجانبية.
4. يقارن المراجع القيمة الحالية بالمقترحة ثم:
   - **يعتمد** (`APPROVED`): تُطبَّق التغييرات على السجلّ داخل معاملة واحدة، ويُسجَّل `APPROVE` في سجلّ التغييرات.
   - **يرفض** (`REJECTED`) بسبب إلزامي (3 أحرف على الأقل): يرى المهندس السبب في «كشوفاتي»، ويستطيع التعديل وإعادة التقديم.
5. لا يراجع أحد كشفه (`OWN_ASSESSMENT`).
6. لوحة المعلومات والخريطة تعرضان **القيم المعتمدة** افتراضيًا. مفتاح «تضمين غير المعتمد» (لمن يعتمد فقط) يضيف الكشوفات المقدّمة إلى الأرقام وألوان الخريطة.

```mermaid
stateDiagram-v2
  [*] --> DRAFT : مهندس ميداني ينشئ كشفًا
  [*] --> SUBMITTED : إنشاء وتقديم مباشر
  DRAFT --> DRAFT : تعديل المسودة
  DRAFT --> SUBMITTED : تقديم (baseline يُحفظ، AuditEvent SUBMIT)
  DRAFT --> [*] : حذف المسودة
  SUBMITTED --> APPROVED : مراجع/مدير يعتمد\n(التغييرات تُطبَّق على السجلّ، AuditEvent APPROVE)
  SUBMITTED --> REJECTED : مراجع/مدير يرفض\n(السبب إلزامي، AuditEvent REJECT)
  REJECTED --> SUBMITTED : المهندس يعدّل ويعيد التقديم
  APPROVED --> [*]
```

```mermaid
sequenceDiagram
  actor FE as مهندس ميداني
  participant UI as لوحة الإدارة
  participant API as NestJS (AccessGuard)
  participant DB as PostgreSQL
  actor RV as مراجع
  FE->>UI: كشف جديد على مبنى في حيّه
  UI->>API: POST /assessments {submit: true}
  API->>API: assessments.submit؟ المبنى في أحيائه؟ الحقول مسموحة؟
  API->>DB: assessments (SUBMITTED, baseline) + AuditEvent SUBMIT
  RV->>UI: بانتظار المراجعة (الشارة = 1)
  UI->>API: GET /assessments/:id
  RV->>UI: اعتماد
  UI->>API: POST /assessments/:id/approve
  API->>API: assessments.approve؟ ليس كشفه؟ في حيّه؟
  API->>DB: تحديث Building + assessments APPROVED + AuditEvent APPROVE (معاملة واحدة)
  API-->>UI: 200
```

---

## 6. مخطط قاعدة البيانات (ERD)

المصدر: `backend/prisma/schema.prisma` و**8 migrations (جديد)** في `backend/prisma/migrations/`. كل المفاتيح الأساسية من نوع `UUID` تُولَّد بـ `uuid()`، عدا `permissions.key` و`settings.key` (نص) والجداول الوسيطة (مفتاح مركّب). يحوي المخطط **16 جدولًا (جديد، كانت 7)** إضافةً إلى `_prisma_migrations`، و**11 enum (جديد)**: حُذف `UserRole` وأُضيف `AssessmentStatus`.

### الجداول الجديدة (جديد)

**`permissions`**

| العمود | النوع | قيد |
|---|---|---|
| key | text | **PK** (مثل `buildings.view`) |
| area | text | overview, data, fields, workflow, reports, admin |
| nameEn, nameAr | text | |
| sortOrder | int | default 0 |

**`roles`**

| العمود | النوع | قيد |
|---|---|---|
| id | uuid | **PK** (ثابت للأدوار المبنية) |
| key | text | unique (`system_admin`…) |
| nameAr, nameEn | text | |
| descriptionAr, descriptionEn | text? | |
| isSystem | boolean | الأدوار المبنية لا تُحذف |
| landing | text | صفحة الهبوط، default `dashboard` |
| createdAt / updatedAt | timestamp | |

**`role_permissions`** (جدول ربط N–M)

| العمود | النوع | قيد |
|---|---|---|
| roleId | uuid | **PK مركّب، FK ← roles.id** (Cascade) |
| permissionKey | text | **PK مركّب، FK ← permissions.key** (Cascade) |

**`user_roles`** (جدول ربط N–M، النموذج `UserRoleAssignment`)

| العمود | النوع | قيد |
|---|---|---|
| userId | uuid | **PK مركّب، FK ← User.id** (Cascade) |
| roleId | uuid | **PK مركّب، FK ← roles.id** (Restrict) |
| createdAt | timestamp | |

**`neighborhoods`**

| العمود | النوع | قيد |
|---|---|---|
| id | uuid | **PK** |
| name | text | unique، يطابق نص `district` في السجلّات |
| nameEn | text? | |
| createdAt / updatedAt | timestamp | |

**`user_areas`** (جدول ربط N–M)

| العمود | النوع | قيد |
|---|---|---|
| userId | uuid | **PK مركّب، FK ← User.id** (Cascade) |
| neighborhoodId | uuid | **PK مركّب، FK ← neighborhoods.id** (Cascade) |

**`assessments`**

| العمود | النوع | قيد |
|---|---|---|
| id | uuid | **PK** |
| entityType | text | building, road, networkNode, networkSegment |
| entityId | uuid | مرجع متعدد الأشكال |
| buildingId | uuid? | **FK ← Building.id** (Cascade) |
| district | text? | حي السجلّ، لتقييد طابور المراجعة |
| status | enum `AssessmentStatus` (DRAFT, SUBMITTED, APPROVED, REJECTED) | default DRAFT |
| changes | jsonb | الحقول المقترحة |
| baseline | jsonb? | قيم السجلّ عند التقديم |
| authorId | uuid | **FK ← User.id** (Restrict) |
| reviewerId | uuid? | **FK ← User.id** (SetNull) |
| rejectionReason | text? | |
| submittedAt, reviewedAt | timestamp? | |
| createdAt / updatedAt | timestamp | |

فهارس على `(status, submittedAt)` و`(entityType, entityId, status)` و`(authorId, status)` و`district`.

**`security_events`**

| العمود | النوع | قيد |
|---|---|---|
| id | uuid | **PK** |
| type | text | LOGIN_SUCCEEDED, LOGIN_FAILED, LOGIN_BLOCKED, ACCOUNT_LOCKED, ACCOUNT_UNLOCKED… |
| actorId | uuid? | ارتباط منطقي بـ User، بلا FK |
| actorEmail, actorRole, targetId, email | text? | |
| ipAddress, userAgent | text? | |
| details | jsonb? | |
| createdAt | timestamp | |

**`settings`**

| العمود | النوع | قيد |
|---|---|---|
| key | text | **PK** |
| value | jsonb | |
| updatedAt | timestamp | |

### الجداول القائمة وما تغيّر فيها

**`User`**

| العمود | النوع | قيد |
|---|---|---|
| id | uuid | **PK** |
| email | text | unique |
| name | text | |
| passwordHash | text | (`salt:hash` بـ scrypt) |
| ~~role~~ | ~~enum `UserRole`~~ | **حُذف (جديد)**، وحلّ محله `user_roles` |
| isActive | boolean | default true |
| **allAreas** | boolean | default false **(جديد)** |
| **mustChangePassword** | boolean | default false **(جديد)** |
| **failedLoginCount** | int | default 0 **(جديد)** |
| **lockedUntil** | timestamp? | **(جديد)** |
| tokenVersion | int | default 0 |
| lastLoginAt, passwordChangedAt | timestamp? | |
| createdAt / updatedAt | timestamp | |

**`Building`**: الأعمدة كما كانت (المعرّف، والاسم، والاستخدام، والحالة، والوضع، والمادة، والارتفاع، و`district`، و`heritageProtected`، و`damagePercent`، و`repairCost`، و`costCurrency`، و`inspectionDate`، و`geometry`، والـ bbox، و`deletedAt`…)، وأُضيف:

| العمود | النوع | قيد |
|---|---|---|
| **heritageNotes** | text? | **(جديد)** ملاحظات التراث |
| **photos** | jsonb? | **(جديد)** صور الكشف المعتمد `[{dataUrl, name, addedAt}]`، حتى 6 |

**`Road`**: بلا تغيير في الأعمدة. صار `district` يُستعمل للتقييد بالحي **(جديد)**.

**`UtilityNetwork`** و**`NetworkNode`** و**`NetworkSegment`**: الأعمدة كما كانت (العلاقات `networkId` و`fromNodeId` و`toNodeId`، والنوع، والحالة، والهندسة، والـ bbox…)، وأُضيف:

| الجدول | العمود | ملاحظة |
|---|---|---|
| الثلاثة | **source** text? **(جديد)** | `simulated` للبيانات التجريبية المولّدة |
| `NetworkNode` | **district** text? **(جديد)** | للتقييد بالحي |
| الثلاثة | فهرس على `district` **(جديد)** | |

**`AuditEvent`**

| العمود | النوع | قيد |
|---|---|---|
| id | uuid | **PK** |
| action | enum `AuditAction` (CREATE, UPDATE, DELETE, RESTORE، و**SUBMIT, APPROVE, REJECT (جديد)**) | |
| entityType, entityId | text, uuid? | مرجع متعدد الأشكال |
| actor | text? | بريد الفاعل |
| **actorId** | uuid? | **(جديد)** ارتباط منطقي بـ User، مع فهرس `(actorId, createdAt)` لـ «تغييراتي» |
| **actorRole** | text? | **(جديد)** مفاتيح أدوار الفاعل وقت التعديل |
| ipAddress, userAgent | text? | |
| before, after | jsonb? | |
| buildingId, roadId, networkSegmentId | uuid? | **FK** (SetNull) |
| createdAt | timestamp | |

### العلاقات وتعدّدها

| العلاقة | النوع | ملاحظة |
|---|---|---|
| **roles ↔ permissions** | **N – M عبر `role_permissions` (جديد)** | |
| **User ↔ roles** | **N – M عبر `user_roles` (جديد)** | المستخدم قد يحمل أكثر من دور |
| **User ↔ neighborhoods** | **N – M عبر `user_areas` (جديد)** | |
| **User ← assessments (author)** | **1 – N (جديد)** | إلزامي |
| **User ← assessments (reviewer)** | **1 – N اختياري (جديد)** | |
| **Building ← assessments** | **1 – N اختياري (جديد)** | الطرق والعقد والمقاطع عبر `entityType` و`entityId` منطقيًا |
| **neighborhoods ← Building / Road / الشبكات (district)** | **1 – N منطقيًا (جديد)** | بمطابقة النص `district = name`، بلا FK |
| **User ← AuditEvent / security_events (actorId)** | **1 – N منطقيًا (جديد)** | بلا FK |
| UtilityNetwork ← NetworkNode | 1 – N | |
| UtilityNetwork ← NetworkSegment | 1 – N | |
| NetworkNode (fromNode / toNode) ← NetworkSegment | 1 – N اختياري | |
| NetworkNode ↔ NetworkNode | N – M منطقيًا عبر `NetworkSegment` | رسم بياني للشبكة |
| Building / Road / NetworkSegment ← AuditEvent | 1 – N اختياري | |
| `settings` | مستقل | |

صار في المخطط **ثلاثة جداول N – M صريحة (جديد)**: `role_permissions` و`user_roles` و`user_areas`.

```mermaid
erDiagram
  User {
    uuid id PK
    string email UK
    string name
    string passwordHash
    boolean isActive
    boolean allAreas "جديد"
    boolean mustChangePassword "جديد"
    int failedLoginCount "جديد"
    datetime lockedUntil "جديد"
    int tokenVersion
    datetime lastLoginAt
    datetime passwordChangedAt
  }
  permissions {
    string key PK "جديد"
    string area
    string nameEn
    string nameAr
    int sortOrder
  }
  roles {
    uuid id PK "جديد"
    string key UK
    string nameAr
    string nameEn
    boolean isSystem
    string landing
  }
  role_permissions {
    uuid roleId PK,FK "جديد"
    string permissionKey PK,FK
  }
  user_roles {
    uuid userId PK,FK "جديد"
    uuid roleId PK,FK
    datetime createdAt
  }
  neighborhoods {
    uuid id PK "جديد"
    string name UK
    string nameEn
  }
  user_areas {
    uuid userId PK,FK "جديد"
    uuid neighborhoodId PK,FK
  }
  assessments {
    uuid id PK "جديد"
    string entityType
    uuid entityId
    uuid buildingId FK
    string district
    AssessmentStatus status
    jsonb changes
    jsonb baseline
    uuid authorId FK
    uuid reviewerId FK
    string rejectionReason
    datetime submittedAt
    datetime reviewedAt
  }
  security_events {
    uuid id PK "جديد"
    string type
    uuid actorId
    string actorEmail
    string actorRole
    string email
    string ipAddress
    jsonb details
    datetime createdAt
  }
  settings {
    string key PK "جديد"
    jsonb value
  }
  Building {
    uuid id PK
    string externalId UK
    string name
    string nameAr
    BuildingUse use
    AssetStatus status
    AssetCondition condition
    string district
    boolean heritageProtected
    string heritageNotes "جديد"
    jsonb photos "جديد"
    int damagePercent
    decimal repairCost
    string costCurrency
    date inspectionDate
    string editorNote
    jsonb geometry
    datetime deletedAt
  }
  Road {
    uuid id PK
    string externalId UK
    string name
    RoadClass roadClass
    AssetStatus status
    AssetCondition condition
    string district
    decimal lengthMeters
    jsonb geometry
    datetime deletedAt
  }
  UtilityNetwork {
    uuid id PK
    string name
    UtilityType utilityType
    string source "جديد"
    string district
    datetime deletedAt
  }
  NetworkNode {
    uuid id PK
    uuid networkId FK
    NetworkNodeKind nodeKind
    string source "جديد"
    string district "جديد"
    AssetCondition condition
    jsonb geometry
    datetime deletedAt
  }
  NetworkSegment {
    uuid id PK
    uuid networkId FK
    uuid fromNodeId FK
    uuid toNodeId FK
    NetworkAssetKind assetKind
    string source "جديد"
    string district
    decimal lengthMeters
    jsonb geometry
    datetime deletedAt
  }
  AuditEvent {
    uuid id PK
    AuditAction action
    string entityType
    uuid entityId
    string actor
    uuid actorId "جديد"
    string actorRole "جديد"
    jsonb before
    jsonb after
    uuid buildingId FK
    uuid roadId FK
    uuid networkSegmentId FK
    datetime createdAt
  }

  roles ||--o{ role_permissions : "grants"
  permissions ||--o{ role_permissions : "granted by"
  User ||--o{ user_roles : "holds"
  roles ||--o{ user_roles : "assigned"
  User ||--o{ user_areas : "works in"
  neighborhoods ||--o{ user_areas : "assigned"
  User ||--o{ assessments : "authors"
  User |o--o{ assessments : "reviews"
  Building |o--o{ assessments : "assessed"
  neighborhoods ||..o{ Building : "district = name (logical)"
  neighborhoods ||..o{ Road : "district = name (logical)"
  User ||..o{ security_events : "actorId (logical)"
  User ||..o{ AuditEvent : "actorId (logical)"
  UtilityNetwork ||--o{ NetworkNode : "has"
  UtilityNetwork ||--o{ NetworkSegment : "has"
  NetworkNode |o--o{ NetworkSegment : "fromNode"
  NetworkNode |o--o{ NetworkSegment : "toNode"
  Building |o--o{ AuditEvent : "history"
  Road |o--o{ AuditEvent : "history"
  NetworkSegment |o--o{ AuditEvent : "history"
```

> للاختصار يعرض المخطط الأعمدة الأساسية فقط لـ `Building` و`Road` والشبكات. القائمة الكاملة في `schema.prisma`.

### سجلّ الـ migrations

| التاريخ | الاسم | المحتوى |
|---|---|---|
| 2026-11-20 | `init_assets` | الجداول الأساسية |
| 2026-11-20 | `add_user_token_version` | إلغاء الجلسات |
| 2026-11-20 | `enrich_assets` | حقول إضافية للأصول |
| 2026-11-20 | `add_network_anchor_geometry` | هندسة الشبكة |
| 2026-11-20 | `add_building_display_color_note` | `displayColor` و`editorNote` |
| 2026-11-27 | `add_building_damage_assessment` | `damagePercent` و`repairCost` و`costCurrency` مع قيود CHECK |
| 2026-11-28 | `add_user_password_changed_at` | `passwordChangedAt` |
| 2026-11-28 | **`role_based_access` (جديد)** | الجداول الثمانية الجديدة؛ بذر الصلاحيات الـ 23 والأدوار السبعة بمعرّفات ثابتة؛ بذر الأحياء من قيم `district` الموجودة مع «حي الكلاسة» و«حي ابن يعقوب»؛ نقل `ADMIN` ← `system_admin` و`EDITOR` ← `field_engineer` مع «كل الأحياء»؛ ثم حذف `User.role` |

**البذور (جديد):**
- `npm run db:seed-networks` (`prisma/seed-networks.ts`): يكتب الشبكات الأربع بالهندسة نفسها التي كان يولّدها المتصفح (بذرة ثابتة، و`source = "simulated"`). التشغيل المتكرر يعطي النتيجة نفسها، ويدعم `--reset` و`--check`. قورنت النتيجة عنصرًا بعنصر بالمولّد القديم: 0 فروق.
- `npm run db:seed-test-users` (`prisma/seed-test-users.ts`): حساب اختبار لكل دور بكلمة مرور من `TEST_USERS_PASSWORD`، ويدعم `--remove`.

---

## 7. الأرقام

### من قاعدة البيانات (استعلام مباشر على PostgreSQL 18.4، 28 نوفمبر 2026 بعد التحديث) (جديد)

**الأصول**

| المؤشّر | القيمة |
|---|---|
| المباني الفعّالة | **16,017** (منها 16,016 مستوردة من OSM، وسجلّ تجريبي واحد) |
| المباني المحذوفة حذفًا ناعمًا | 0 |
| المباني التي لها حي (`district`) | **1** فقط (جديد) |
| الطرق | **813** (منها 810 من OSM، و3 سجلّات تجريبية)، ومنها 2 لها حي |
| مجموع أطوال الطرق | 132.45 كم |
| المباني المقيّمة (`damagePercent` غير فارغ) | **6** (0.04% من الكل) |
| ضرر شديد (‎≥ 75%) / متوسط (25–49%) / مدمّرة كليًا (100%) | 3 / 3 / 0 |
| متوسط الضرر | 64.2% |
| مجموع كلفة إعادة التأهيل | 12,545.00 USD (مسجّلة لـ 4 مبانٍ) |
| المباني المحمية تراثيًا / بملاحظات تراث / بصور كشف | 0 / 0 / 1 (جديد) |

**الشبكات (جديد، كانت العقد والمقاطع 0)**

| الشبكة | المصدر | العقد | المقاطع | طول المقاطع |
|---|---|--:|--:|--:|
| مياه WATER | simulated | 4,567 | 4,754 | 98.20 كم |
| صرف صحي WASTEWATER | simulated | 4,599 | 4,948 | 102.42 كم |
| كهرباء ELECTRICITY | simulated | 3,869 | 3,754 | 80.05 كم |
| اتصالات TELECOMMUNICATIONS | simulated | 3,856 | 3,750 | 79.58 كم |
| **المجموع** | | **16,891** | **17,206** | **360.25 كم** |

إضافةً إلى ذلك توجد شبكتان قديمتان أُدخلتا يدويًا للتجربة (كهرباء ومياه، دون `source`، ودون عقد أو مقاطع)، فمجموع الشبكات **6**.

**الأحياء (جديد): 7**

| الحي | المباني | الطرق | مستخدمون مسندون |
|---|--:|--:|--:|
| القلعة | 1 | 0 | 1 (مهندس الاختبار الميداني) |
| حي الكلاسة (Kallaseh) | 0 | 0 | 0 |
| حي ابن يعقوب (Ibn Yaqoub) | 0 | 0 | 0 |
| `ds` | 0 | 1 | 0 |
| قلعه | 0 | 1 | 0 |
| ماما | 0 | 0 | 0 |
| يسيسي | 0 | 0 | 0 |

**المستخدمون والأدوار (جديد)**

| المؤشّر | القيمة |
|---|---|
| المستخدمون | **8**، كلهم فعّالون: المدير الحقيقي `admin@aleppo.local`، و7 حسابات اختبار `…@test.aleppo.local` (واحد لكل دور) |
| مُلزَمون بتغيير كلمة المرور | 1 (المدير الحقيقي، كلمة مروره 9 أحرف) |
| حسابات مقفلة الآن | 0 |
| الصلاحيات / الأدوار | 23 / 7 (كلها مبنية `isSystem`) |

| الدور | الصلاحيات | المستخدمون |
|---|--:|--:|
| `system_admin` | 23 | 2 (الحقيقي + الاختبار) |
| `director` | 11 | 1 |
| `field_engineer` | 8 | 1 |
| `reviewer` | 9 | 1 |
| `cost_estimator` | 9 | 1 |
| `heritage_specialist` | 8 | 1 |
| `read_only_official` | 6 | 1 |

**الكشوفات (جديد)**

| الحالة | العدد |
|---|--:|
| DRAFT (مسودة) | 0 |
| SUBMITTED (بانتظار المراجعة) | 0 |
| APPROVED (معتمد) | 1 |
| REJECTED (مرفوض) | 1 |

الكشفان على مبانٍ، وكلاهما من الاختبار الحي للنظام (المرفوض يحمل سببًا يذكر أنه اختبار).

**السجلّات**

| المؤشّر | القيمة |
|---|---|
| أحداث سجلّ التغييرات | **43** (جديد، كانت 32): ‏30 UPDATE، و7 CREATE، و3 SUBMIT، و2 REJECT، و1 APPROVE |
| أحداث سجلّ الأمان (جديد) | **27**: ‏18 دخول ناجح، و5 دخول فاشل، و2 دخول مرفوض لحساب مقفل، و1 قفل، و1 فك قفل |

> ⚠️ **قبل الدفاع (محدّث):**
> - ما زالت السجلّات التجريبية موجودة: مبنى `lilian / ليليان` (مصدره `dsdsd`) وثلاثة طرق مصادرها `edssfd` و`dsdsdsd` و`sddsdds`.
> - **(جديد)** أربعة أحياء قيمها تجريبية (`ds` و`قلعه` و`ماما` و`يسيسي`) أُخذت من نصوص `district` الموجودة. يمكن حذفها من صفحة الإعدادات بعد تفريغ السجلّات التي تستعملها.
> - **(جديد)** 16,016 مبنى بلا حي، فالمهندس الميداني المقيّد بحي «القلعة» يرى مبنى واحدًا فقط. لعرض التقييد بالحي أمام اللجنة يجب إسناد أحياء حقيقية للمباني.
> - **(جديد)** حسابات الاختبار السبعة مفيدة لعرض الفرق بين الأدوار. احذفها بعد العرض بـ `npm run db:seed-test-users -- --remove`.
> - **(جديد)** حساب المدير سيُطلب منه تغيير كلمة المرور عند الدخول التالي، فغيّرها قبل العرض.
> - ما زال من المستحسن إدخال 20–30 تقييمًا واقعيًا، **عبر سير الاعتماد**، حتى لا تبدو نسبة التقييم 0.04%.

> **(جديد)** الشبكات الأربع على الخريطة **مصدرها قاعدة البيانات الآن**، لكنها ما زالت **بيانات تجريبية مولّدة** (`source = "simulated"`) وتظهر عليها شارة «بيانات تجريبية» في القائمة ومفتاح الخريطة.

### من النموذج ثلاثي الأبعاد (`public/aleppo-model-*/manifest.json`)

| المؤشّر | القيمة |
|---|---|
| مضلّعات المصدر | 16,105، استُبعد منها 89 لا تحمل وسم `building` (حدائق، مقابر…) |
| المباني المعالجة | **16,016** |
| مصدر الارتفاع | 5 من وسم `height`، و6 من `building:levels` (3 م لكل طابق)، و16,005 بقيمة افتراضية 6 م |
| الارتفاعات | أدنى 3 م، أقصى 42 م، وسيط 6 م |
| خطوط الطرق | 810 |
| نموذج 2 م | 998,056 voxel، و329,511 عمودًا، و126 جزءًا، و2,384,556 رأسًا، و23 مبنى أصغر من الخلية؛ زمن البناء 17.3 ثانية |
| نموذج 1 م | 5,110,626 رأسًا، ومبنى واحد أصغر من الخلية |
| نموذج 5 م | 793,416 رأسًا، و2,493 مبنى أصغر من الخلية |
| الإسقاط | EPSG:32637 (UTM zone 37N) |

### من الكود

| المؤشّر | القيمة |
|---|---|
| `backend/src` (دون كود Prisma المولّد) | **40 ملفًا، 3,798 سطرًا (جديد)** |
| `backend/prisma/*.ts` (مولّد الشبكات والبذور) | **3 ملفات، 420 سطرًا (جديد)** |
| `frontend/src` | **91 ملفًا، 13,215 سطرًا (جديد)** |
| `frontend/scripts` | **23 ملفًا، 1,976 سطرًا (جديد)** |
| `frontend/processing` (Python) | 31 ملفًا، 3,113 سطرًا |
| **المجموع التقريبي** | **188 ملفًا، نحو 22,500 سطر (جديد)** |
| نقاط النهاية (handlers) | **78 (جديد)**، إضافةً إلى Swagger على `/api/docs` |
| صفحات Next.js | 3 (`/` يحوّل إلى اللوحة، و`/aleppo-3d`، و`/admin/assets`) و**مسار `/session` (جديد)** |
| أقسام لوحة الإدارة | **16 (جديد)**: dashboard، map، buildings، roads، networks، review، submissions، costs، heritage، reports، audit، users، roles، security، settings، profile، إضافةً إلى شاشات الدخول وتحديث كلمة المرور و«لا تملك صلاحية» |
| الجداول / enums / migrations | **16 / 11 / 8 (جديد)** |
| مفاتيح الترجمة | **1,344 عربي = 1,344 إنجليزي (جديد)** |
| الاختبارات | **الخادم: 9 ملفات unit فيها 68 حالة، نجحت كلها عند تشغيلها في 28 نوفمبر (جديد)**، وملف e2e يفحص أن كل المسارات (عدا الدخول) ترفض الطلب دون رمز (جديد). Python: ‏7 ملفات فيها 44 اختبارًا (`processing/tests`). الواجهة: 16 سكربت `scripts/test-*`، وسكربتات `.browser-test/` منها **`roles-check.mjs` الذي يدخل بكل دور ويتحقق من صفحة الهبوط والقائمة والرابط الممنوع (جديد)** |

**للتأكيد:** لم تُشغَّل اختبارات Python أثناء هذا التحديث. شغّل `pytest -c processing/pytest.ini` قبل الدفاع إن أردت ذكر نسبة نجاحها.

---

## 8. لقطات الشاشة

يوجد 316 لقطة. أحدثها وأنسبها للشرائح (عرض 1440 بكسل) في `D:\aleppo_citadel\frontend\.browser-test\rollout\`، ومجلدات `final-*` هي الأحدث (28 نوفمبر، 06:22).

| الشاشة | فاتح | داكن |
|---|---|---|
| لوحة المعلومات | `D:\aleppo_citadel\frontend\.browser-test\rollout\final-dashboard\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\dashboard\ar-dark-1440.png` |
| لوحة المعلومات (إنجليزي) | `D:\aleppo_citadel\frontend\.browser-test\rollout\dashboard\en-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\dashboard\en-dark-1440.png` |
| مقارنة الوضعين جنبًا إلى جنب | `D:\aleppo_citadel\frontend\.browser-test\rollout\dashboard\_pair.png` | |
| سجلّ المباني | `D:\aleppo_citadel\frontend\.browser-test\rollout\final-buildings\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\buildings\ar-dark-1440.png` |
| لوحة تفاصيل مبنى | `D:\aleppo_citadel\frontend\.browser-test\rollout\buildings-panel\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\buildings-panel\ar-dark-1440.png` |
| تعديل تقييم مبنى | مجلد `D:\aleppo_citadel\frontend\.browser-test\rollout\edit-building\` | |
| الخريطة ثلاثية الأبعاد | `D:\aleppo_citadel\frontend\.browser-test\rollout\map3d\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\map3d\ar-dark-1440.png` ⚠️ يظهر فيها مبنى «ليليان» التجريبي |
| الخريطة داخل لوحة الإدارة | مجلد `D:\aleppo_citadel\frontend\.browser-test\rollout\console-map\` | |
| تسجيل الدخول | `D:\aleppo_citadel\frontend\.browser-test\rollout\login\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\login\ar-dark-1440.png` |
| سجلّ التغييرات | `D:\aleppo_citadel\frontend\.browser-test\rollout\audit\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\audit\ar-dark-1440.png` |
| المستخدمون | `D:\aleppo_citadel\frontend\.browser-test\rollout\users\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\users\ar-dark-1440.png` |
| الملف الشخصي | `D:\aleppo_citadel\frontend\.browser-test\rollout\profile\ar-light-1440.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\profile\ar-dark-1440.png` |
| الجوال (375) | `D:\aleppo_citadel\frontend\.browser-test\rollout\dashboard\ar-light-375.png` | `D:\aleppo_citadel\frontend\.browser-test\rollout\map3d\ar-dark-375.png` |
| Full HD للشريحة الافتتاحية | `D:\aleppo_citadel\frontend\.hallmark\shots\127.0.0.1-3000-preview-map-1920x1080.png` | `D:\aleppo_citadel\frontend\.hallmark\shots\127.0.0.1-3000-preview-admin-1920x1080.png` |

كل مجلد في `rollout\` يحوي 12 لقطة: ‏`{ar,en}-{light,dark}-{375,768,1440}.png`.

**لقطات من مرحلة VoxCity** (المسار A):
- `D:\lilian\aleppo_voxel\_cleanup_quarantine_20261023_045227_554631\check_voxel_2m.png`: فحص شبكة voxels بدقة 2 م.
- `D:\lilian\aleppo_voxel\_cleanup_quarantine_20261023_045227_554631\check_voxel.png`: المحاولة الأولى.

**للتأكيد:** أعد التقاط `map3d` بعد حذف السجلّ التجريبي. لا توجد لقطات من داخل QGIS نفسه، ويُنصح بأخذ 2–3 لقطات من `lilian.qgz` (الطبقات فوق Esri Satellite، وحدود المدينة القديمة، وجدول الحقول مع `h_m`).

---

## 9. عمل GIS في QGIS

### الملفات التي عُثر عليها

| المكان | الحالة |
|---|---|
| `D:\aleppo_citadel\frontend\qgis\` | ✅ أربعة تصديرات من QuickOSM |
| `D:\lilian\` | ✅ مشروع QGIS `lilian.qgz`، وملفات GPKG وGeoJSON وSHP وOBJ، وسكربتات VoxCity |
| `C:\Users\*\Desktop\aleppo-map` | ❌ **غير موجود**. سطح مكتب المستخدم الوحيد (`Ali Albayati`) لا يحوي هذا المجلد. |
| `C:\Users\Ali Albayati\Documents\` | ✅ نسخ تشير إليها طبقات في `lilian.qgz`: `aleppo_old_city_buildings.geojson` و`aleppo_old_city_roads.geojson`، ومساران مرجعيان هما `landmarks.shp` و`old_city_boundary.shp` |

### مشروع QGIS `D:\lilian\lilian.qgz`

- **الإصدار:** QGIS 4.2.3 «Belém do Pará».
- **CRS المشروع:** **EPSG:32637** (WGS 84 / UTM zone 37N، بالمتر). كل الطبقات مخزّنة بـ EPSG:4326.
- **الخرائط الأساسية:** `OSM Standard` و`Esri Satellite`، وكلتاهما XYZ بـ EPSG:3857.
- **أثر أدوات المعالجة:** طبقات ذاكرة باسم `Valid output` و`Invalid output` و`Error output` تعني استخدام أداة **Check Validity**. طبقة `Merged` تعني **Merge Vector Layers**. ووجود `quickosm_query` يعني استخدام **QuickOSM**.

| الطبقة في المشروع | المزوّد | المصدر |
|---|---|---|
| `buildings`، `roads`، `highway` (نقطة وخط ومضلّع) | memory | نتائج QuickOSM |
| `old_city_boundary` | ogr | `C:\Users\Ali Albayati\Documents\old_city_boundary.shp` |
| `landmarks` و`landmarks_fixed` (فيه `h_m`) | ogr / memory | `Documents\landmarks.shp` |
| `Souk_Corrected_Point` | memory | |
| `aleppo_old_city_buildings` | ogr | `Documents\aleppo_old_city_buildings.geojson` |
| `aleppo_old_city_roads` (نسختان) | ogr | `./aleppo_voxel/` و`Documents\` |
| `Merged` و`Aleppo_3D_v2` | memory | دمج المباني مع المعالم |
| `aleppo_old_city_3d_ready` | ogr | `./aleppo_voxel/aleppo_old_city_3d_ready.geojson` |
| `aleppo_citadel_boundary` | ogr | `./aleppo_voxel/aleppo_citadel_boundary.geojson` |
| `aleppo_dem_30m` و`aleppo_citadel_clip` و`aleppo_citadel_context` | gdal | `./aleppo_voxel/dem/*.tif` |
| `aleppo_roads_raw_new` و`aleppo_roads_clipped_new` و`aleppo_roads_cleaned_v2` | ogr | الأخيرة عليها فلتر `"highway" IS NOT NULL AND "highway" != 'track'` |
| `aleppo_old_city_complete_REVIEW` (مضلّع وخط) | ogr | `FINAL_SUBMISSION/_review/stage6_…` |

### المسار A: من OSM إلى VoxCity (`D:\lilian`)

التسلسل مرتّب حسب تواريخ الملفات. كل الطبقات بـ **EPSG:4326** ما لم يُذكر غير ذلك.

| # | التاريخ | الخطوة | الملف أو الطبقة | العدد | الحقول والملاحظات |
|---|---|---|---|---|---|
| 1 | 7 أكتوبر 00:22 | جلب مباني حلب كلها بـ QuickOSM | `D:\lilian\building1.gpkg` (طبقة `building`) | **189,046** MultiPolygon | 114 حقلًا من وسوم OSM، منها `building` و`damage` و`ruins:building` و`destroyed:building` و`height` و`building:levels` |
| 1b | 7 أكتوبر 00:22 | جلب الطرق | `D:\lilian\roads.gpkg` و`building.gpkg` (طبقة `highway_aleppo`) | 11 MultiPolygon | الملفان متطابقان؛ يبدو أن الاستعلام أعاد مساحات `highway` فقط. **للتأكيد** |
| 2 | 7 أكتوبر 06:26 | حساب ارتفاع لكل مباني المدينة | `D:\lilian\buildings_all_full.geojson` | **189,046** | **حقول مضافة: `height_m` و`h_vis` و`c`** (مع `fid`). **للتأكيد:** معادلة `height_m` ومعنى `h_vis` و`c` |
| 3 | 22 أكتوبر 17:33 | رسم حدود المدينة القديمة يدويًا | `D:\lilian\old_city_boundary.shp` | 1 مضلّع (`name = Aleppo Old City`) | المساحة **2.515 كم²**، والحدود من 37.14893 إلى 37.16823 شرقًا ومن 36.19007 إلى 36.20559 شمالًا |
| 4 | 22 أكتوبر 17:50 | قصّ المباني بالحدود (Clip أو Extract by location) | `D:\lilian\aleppo_old_city_buildings.geojson` | **9,456** | 56 حقلًا |
| 5 | 22 أكتوبر 17:56 | قصّ الطرق | `D:\lilian\aleppo_old_city_roads.geojson` | 57 LineString | 21 حقلًا |
| 6 | 22 أكتوبر 17:58 | رسم المعالم | `D:\lilian\landmarks.shp` | 2 مضلّع: «الجامع الأموي» و«سوق المدينة» | الحقول `id` و`name` و`type`؛ نسخة `landmarks_fixed` أضافت `h_m` لكنه فارغ |
| 7 | 23 أكتوبر 01:03 | **إضافة حقل الارتفاع `h_m`** ودمج المعالم | `D:\lilian\aleppo_old_city.geojson` | 9,459 | 59 حقلًا: **`h_m`** وحقول أخرى |
| 8 | 23 أكتوبر 01:10 | أول تصدير OBJ | `D:\lilian\aleppo_old_city.obj` (30 MB) و`.mtl` (فارغ) | 423,564 رأسًا، 141,188 وجهًا | **للتأكيد:** أداة التصدير (إضافة QGIS مثل Qgis2threejs أم سكربت؟) وإحداثياته |
| 9 | 23 أكتوبر 02:56 | تنظيف نهائي للنسخة الجاهزة ثلاثية الأبعاد | `D:\lilian\aleppo_voxel\aleppo_old_city_3d_ready.geojson` | **9,456** | **توزيع `h_m`: ‏9,453 مبنى = 10 م، و2 = 20 م، و1 = 14 م.** قيم `building`: ‏`yes` 9,405، و`house` 35، و`residential` 10، و`mosque` 3، و`public` 2، و`commercial` 1 |
| 10 | 23 أكتوبر 03:02 | تحويل GeoJSON إلى OBJ بالمتر (`make_obj.py`: إسقاط إلى **EPSG:32637**، توسيط، استبعاد ما دون 1 م²، رفع كل مبنى بقيمة `h_m`) | `D:\lilian\aleppo_voxel\aleppo_old_city_m.obj` (8.4 MB) | 106,684 رأسًا، 175,608 وجهًا | يرفض التشغيل إذا كان `h_m` مفقودًا أو ‏≤ 0 |
| 11 | 23 أكتوبر 03:10–03:32 | **التحويل إلى voxels بـ VoxCity 1.7.0** (`build_voxel_2m.py`: ‏`get_voxcity` و`add_buildings_from_obj` و`save_voxcity` و`save_h5`)، مع استبدال الغطاء الأرضي ببديل محلي وحجب الشبكة | `D:\lilian\aleppo_voxel\aleppo_old_city_voxel_2m.pkl` (64 MB) و`.h5` (12.8 MB) | شبكة **1021 × 948 × 11** خلية بدقة **2 م** | `D:\lilian\aleppo_voxel\voxel_metrics_2m.json`: ‏9,456 مبنى، وIoU بين بصمة GeoJSON وبصمة OBJ = **0.9426**، وأفضل دوران 1.088°، وفرق الارتفاع المتوسط ≈ 0 |
| 12 | 23 أكتوبر 03:41–04:09 | حدود القلعة ونموذج الارتفاع الرقمي | `aleppo_citadel_boundary.geojson` (مضلّع واحد، 31 حقلًا)، و`dem\aleppo_dem_30m.tif`، و`aleppo_citadel_clip.tif`، و`aleppo_citadel_context.tif` | | **للتأكيد:** مصدر DEM بدقة 30 م (SRTM أم Copernicus؟) وهل استُخدم في الناتج النهائي |
| 13 | 23 أكتوبر 04:31–04:49 | مراحل تدقيق ودمج | `FINAL_SUBMISSION\_review\stage4_merge…` (9,515)، و`stage6_landmarks…` (9,516)، و`stage7_corrected_souk…` (9,516)، و`release_…\aleppo_old_city.geojson` (9,516) | | **حقول مضافة: `feature_role` و`geometry_source` و`note`.** نقطة السوق صُحّحت (`souk_corrected_final.geojson`، ‏`accuracy = approximate_point`) |
| 14 | 23 أكتوبر 05:28–05:37 | إعادة جلب الطرق وتنظيفها | `aleppo_roads_raw_new.geojson` (**1,146**) ← `aleppo_roads_clipped_new.gpkg` (**674**، مع استبعاد `track`) ← `aleppo_roads_cleaned_v2.geojson` (**673** MultiLineString) | طول **92.08 كم** | الأنواع: residential 365، وfootway 112، وsecondary 53، وtertiary 37، وpedestrian 35، وservice 31، وpath 17، وprimary 9 |
| 15 | 23 أكتوبر 13:58–14:05 | عارض ويب ثابت | `build_aleppo_review.py` و`view_aleppo_web.py` ← `web_viewer\aleppo_review.html` و`aleppo_model.html` ← `aleppo-site\index.html` (67 MB) | | نشر ثابت على Vercel أو Render (`vercel.json` و`render.yaml`) |

### المسار B: خط المنصة الحالية (`D:\aleppo_citadel\frontend`)

| # | الخطوة | الملف | العدد | CRS والحقول |
|---|---|---|---|---|
| 1 | تصدير QuickOSM من QGIS (8 أكتوبر) | `qgis\01_OsmQuery_Point.geojson` | 210 نقطة | CRS84، ‏44 حقلًا (`full_id`، `osm_id`، `osm_type`…) |
| 2 | | `qgis\02_OsmQuery_LineString.geojson` | 860 خطًا | CRS84، ‏29 حقلًا |
| 3 | | `qgis\03_OsmQuery_MultiPolygon.geojson` | 16,105 | CRS84، ‏82 حقلًا |
| 4 | حفظ نسخة المباني من QGIS | `qgis\04_building_MultiPolygon.geojson` | 16,105 | CRS84، ‏83 حقلًا (أُضيف `fid`) |
| 5 | الدمج وإزالة التكرار (`scripts/qgis-source.ts` و`scripts/build.ts`)، مع رفض أي CRS غير CRS84 أو 4326 | `public\old\details.geojson` و`roads.geojson` | **17,175** ميزة بعد إزالة التكرار | حدود المنطقة `BBOX = [36.188, 37.145, 36.206, 37.172]` والقلعة `[37.1613, 36.1992]` في `scripts/config.ts` |
| 6 | خط voxels الداخلي (`processing/run.py`): إسقاط إلى **EPSG:32637** بعد التحقق من نطاق UTM 37، وإصلاح الأشكال بـ `make_valid`، واستبعاد 89 مضلّعًا ليس مبنى، وسياسة ارتفاع (وسم `height` ← `levels` × 3 م ← 6 م افتراضي، بحد أقصى 300 م) | `processing\output-*` (`buildings.parquet` و`voxels-NNNN.npz` و`summary.json`) | 16,016 مبنى | **حقول مضافة: `source_id` و`building_index` و`assigned_height` و`height_source`** |
| 7 | تصدير للمتصفح | `public\aleppo-model-{1,2,5}m\` | انظر القسم 7 | XYZ محلي بالمتر حول مبدأ الـ manifest |
| 8 | الاستيراد إلى القاعدة (`npm run db:import-map` ← `backend/scripts/import-existing-map.ts`) | جدولا `Building` و`Road` | 16,016 مبنى و810 طرق | الوسوم الأصلية في `properties` مع `_importSource` |
| 9 | الخدمات الإضافية | `processing\citadel_scan\` (نموذج القلعة المحلي، من ملف GLTF منزّل من Sketchfab)، و`processing\grand_mosque\`، و`build_reference_overlays.py` | | المصادر والتراخيص في `processing\citadel\SOURCES.md` |

### للتأكيد (خطوات لا تظهر في الملفات)

1. **استعلام QuickOSM الدقيق:** المفتاح والقيمة (`building=*` و`highway=*`؟)، والمنطقة (اسم المدينة أم Canvas extent؟)، والتاريخ. الاستعلام نفسه غير محفوظ في الملفات.
2. **كيف حُسب `h_m`:** القيم ثابتة تقريبًا (10 م لـ 9,453 مبنى)، أي قيمة افتراضية وليست قياسًا. ما مصدر الاستثناءات (20 م و14 م)؟ وهل استُخدم Field Calculator؟ وما التعبير؟
3. **معنى الحقول `height_m` و`h_vis` و`c`** في `buildings_all_full.geojson` والمعادلة التي ولّدتها.
4. **طريقة القصّ في الخطوة 4:** Clip أم Extract by location؟ ولماذا 9,456 مبنى في المسار A مقابل 16,016 في المسار B؟ الاحتمال الأرجح أن حدود المدينة القديمة المرسومة (2.5 كم²) أصغر من `BBOX` المنصة. **يجب توضيح ذلك للجنة.**
5. **أداة تصدير `aleppo_old_city.obj` الأول** (30 MB، مع `.mtl` فارغ).
6. **مصدر DEM** بدقة 30 م وهل دخل في أي ناتج نهائي (VoxCity كان يعمل على أرض مسطّحة).
7. **علاقة المسارين:** هل يُعرض VoxCity كمرحلة نموذج أولي ثم استُبدل بخط داخلي يربط الـ voxels بمعرّفات القاعدة؟ هذا هو الاستنتاج من الملفات، لكن صياغته في العرض قرارك.
8. **محتوى `D:\lilian\smartCity.pdf`** (6 أكتوبر)، ويُرجّح أنه وثيقة المتطلبات. لم يُقرأ في هذا الموجز.
9. **المجلد `C:\Users\*\Desktop\aleppo-map`** غير موجود. هل نُقل أو حُذف، أم المقصود `D:\lilian`؟

---

## ملحق: نقاط قوة للدفاع وأسئلة متوقعة

**نقاط قوة يمكن إبرازها:**
- ربط حقيقي بين السجلّ الإداري والنموذج ثلاثي الأبعاد: تعديل `damagePercent` يغيّر لون المبنى على الخريطة.
- سجلّ تغييرات كامل بالقيم قبل التعديل وبعده، مع حذف ناعم واستعادة، أي بلا فقدان للبيانات.
- أمان مكتوب يدويًا ومفهوم بالكامل: JWT بـ HS256، وscrypt، وإلغاء الجلسات بـ `tokenVersion`، وتحديد المعدّل.
- معالجة GIS قابلة للتكرار وموثّقة الحدود: نسبة المباني ذات الارتفاع المقاس صادقة (11 من 16,016)، والنموذج معلَن أنه ليس مسحًا ميدانيًا.
- ثنائية اللغة (1,142 مفتاحًا) وثنائية الوضع، وتعمل بين عرض 375 و1440.

**أسئلة متوقعة مع إجابات من الكود:**
- *لماذا لم تستخدموا PostGIS؟* الهندسة في JSONB مع فهرس bbox تكفي لحجم 16 ألف مبنى واستعلام نافذة الخريطة. PostGIS خطوة مستقبلية للاستعلامات المكانية المعقدة.
- *الارتفاعات تقديرية؟* نعم، 16,005 من 16,016 بقيمة افتراضية لغياب وسوم الارتفاع في OSM. وهذا موثّق في `processing/README.md` وفي `height_source`.
- *من يعتمد التقييم؟* حاليًا لا يوجد سير اعتماد (القسم 4). المحرّر والمدير يكتبان مباشرة، وكل كتابة مسجّلة في سجلّ التغييرات.
- *هل الشبكات حقيقية؟* لا. الشبكات على الخريطة العامة مولّدة للتجربة ومعلَّمة بذلك. الجداول جاهزة لاستقبال بيانات حقيقية.
