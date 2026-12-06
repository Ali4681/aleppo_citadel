/**
 * The access catalog: every permission the API checks, grouped by area for the roles page, and the seven system
 * roles with their default permissions. Guards check permission keys, never role keys. The catalog is written to the
 * permissions / roles / role_permissions tables by the RBAC migration and kept in sync at startup (AccessService):
 * new permissions are added, the system_admin role always holds every permission, and roles created in the console
 * are never touched.
 */
export const PERMISSIONS = [
  // Overview
  { key: 'dashboard.view', area: 'overview', en: 'View the dashboard', ar: 'عرض لوحة المعلومات' },
  { key: 'map.view', area: 'overview', en: 'View the 3D map', ar: 'عرض الخريطة ثلاثية الأبعاد' },
  // Data
  { key: 'buildings.view', area: 'data', en: 'View buildings', ar: 'عرض المباني' },
  { key: 'buildings.edit', area: 'data', en: 'Create and edit buildings (all fields)', ar: 'إنشاء المباني وتعديلها (كل الحقول)' },
  { key: 'roads.view', area: 'data', en: 'View roads', ar: 'عرض الطرق' },
  { key: 'roads.edit', area: 'data', en: 'Create and edit roads', ar: 'إنشاء الطرق وتعديلها' },
  { key: 'networks.view', area: 'data', en: 'View utility networks', ar: 'عرض شبكات المرافق' },
  { key: 'networks.edit', area: 'data', en: 'Create and edit networks, nodes and segments', ar: 'إنشاء الشبكات والعقد والمقاطع وتعديلها' },
  { key: 'notes.view', area: 'data', en: 'See internal notes', ar: 'رؤية الملاحظات الداخلية' },
  { key: 'records.delete', area: 'data', en: 'Delete and restore records', ar: 'حذف السجلات واستعادتها' },
  { key: 'areas.all', area: 'data', en: 'Every neighbourhood (no area limit)', ar: 'كل الأحياء (دون تقييد بالمنطقة)' },
  // Field fields
  { key: 'costs.edit', area: 'fields', en: 'Edit repair cost fields', ar: 'تعديل حقول تكلفة الإصلاح' },
  { key: 'heritage.edit', area: 'fields', en: 'Edit heritage fields', ar: 'تعديل حقول التراث' },
  // Workflow
  { key: 'assessments.submit', area: 'workflow', en: 'Submit damage assessments', ar: 'تقديم كشوفات الأضرار' },
  { key: 'assessments.approve', area: 'workflow', en: 'Approve or reject assessments', ar: 'اعتماد الكشوفات أو رفضها' },
  // Reports
  { key: 'export', area: 'reports', en: 'Export data (CSV, GeoJSON)', ar: 'تصدير البيانات (CSV وGeoJSON)' },
  { key: 'export.costs', area: 'reports', en: 'Export cost reports', ar: 'تصدير تقارير التكاليف' },
  { key: 'audit.view', area: 'reports', en: 'View the whole change log', ar: 'عرض سجل التغييرات كاملًا' },
  { key: 'audit.view_own', area: 'reports', en: 'View own changes in the change log', ar: 'عرض تغييراتي في سجل التغييرات' },
  // Administration
  { key: 'users.manage', area: 'admin', en: 'Manage users', ar: 'إدارة المستخدمين' },
  { key: 'roles.manage', area: 'admin', en: 'Manage roles and permissions', ar: 'إدارة الأدوار والصلاحيات' },
  { key: 'security.view', area: 'admin', en: 'View the security log', ar: 'عرض سجل الأمان' },
  { key: 'settings.manage', area: 'admin', en: 'Manage system settings and neighbourhoods', ar: 'إدارة إعدادات النظام والأحياء' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];
export const PERMISSION_KEYS = PERMISSIONS.map((permission) => permission.key) as Permission[];
export const PERMISSION_AREAS = ['overview', 'data', 'fields', 'workflow', 'reports', 'admin'] as const;

export const SYSTEM_ADMIN = 'system_admin';

/** Where a role lands after sign-in (a console section id). */
export type Landing = 'dashboard' | 'buildings' | 'review' | 'costs' | 'heritage' | 'map';

const VIEW_ALL: Permission[] = ['dashboard.view', 'map.view', 'buildings.view', 'roads.view', 'networks.view', 'areas.all'];

export const SYSTEM_ROLES: { key: string; nameAr: string; nameEn: string; descriptionEn: string; descriptionAr: string; landing: Landing; permissions: Permission[] }[] = [
  {
    key: SYSTEM_ADMIN, nameAr: 'مدير النظام', nameEn: 'System administrator', landing: 'dashboard',
    descriptionEn: 'Everything, including users, roles, neighbourhoods, the security log and settings.',
    descriptionAr: 'كل شيء، بما في ذلك المستخدمون والأدوار والأحياء وسجل الأمان والإعدادات.',
    permissions: PERMISSION_KEYS,
  },
  {
    key: 'director', nameAr: 'مدير / صاحب قرار', nameEn: 'Director', landing: 'dashboard',
    descriptionEn: 'Sees all data, approves or rejects assessments, exports reports and reads the change log.',
    descriptionAr: 'يطّلع على كل البيانات، ويعتمد الكشوفات أو يرفضها، ويصدّر التقارير ويقرأ سجل التغييرات.',
    permissions: [...VIEW_ALL, 'notes.view', 'assessments.approve', 'export', 'export.costs', 'audit.view'],
  },
  {
    key: 'field_engineer', nameAr: 'مهندس كشف ميداني', nameEn: 'Field engineer', landing: 'buildings',
    descriptionEn: 'Submits damage assessments for records in their neighbourhoods; changes wait for review.',
    descriptionAr: 'يقدّم كشوفات الأضرار لسجلات أحيائه؛ وتنتظر التغييرات المراجعة.',
    permissions: ['dashboard.view', 'map.view', 'buildings.view', 'roads.view', 'networks.view', 'notes.view', 'assessments.submit', 'audit.view_own'],
  },
  {
    key: 'reviewer', nameAr: 'مراجع / مدقق', nameEn: 'Reviewer', landing: 'review',
    descriptionEn: 'Reads all data and approves or rejects submitted assessments (a reason is required to reject).',
    descriptionAr: 'يقرأ كل البيانات ويعتمد الكشوفات المقدّمة أو يرفضها (مع سبب إلزامي للرفض).',
    permissions: [...VIEW_ALL, 'notes.view', 'assessments.approve', 'audit.view'],
  },
  {
    key: 'cost_estimator', nameAr: 'مقدّر تكاليف', nameEn: 'Cost estimator', landing: 'costs',
    descriptionEn: 'Reads all data and edits only the repair cost fields; exports cost reports.',
    descriptionAr: 'يقرأ كل البيانات ويعدّل حقول تكلفة الإصلاح فقط؛ ويصدّر تقارير التكاليف.',
    permissions: [...VIEW_ALL, 'notes.view', 'costs.edit', 'export.costs'],
  },
  {
    key: 'heritage_specialist', nameAr: 'خبير آثار وتراث', nameEn: 'Heritage specialist', landing: 'heritage',
    descriptionEn: 'Reads all data and edits only the heritage fields.',
    descriptionAr: 'يقرأ كل البيانات ويعدّل حقول التراث فقط.',
    permissions: [...VIEW_ALL, 'notes.view', 'heritage.edit'],
  },
  {
    key: 'read_only_official', nameAr: 'مسؤول للاطلاع', nameEn: 'Read-only official', landing: 'dashboard',
    descriptionEn: 'Views the dashboard, the map and the lists. Internal notes are hidden.',
    descriptionAr: 'يطّلع على لوحة المعلومات والخريطة والقوائم. الملاحظات الداخلية مخفية.',
    permissions: [...VIEW_ALL],
  },
];

/**
 * Fields each permission may change on PATCH /assets/buildings/:id. buildings.edit may change every field.
 * A body with any other field is refused with 403 and the list of refused fields.
 */
export const COST_FIELDS = ['repairCost', 'costCurrency'] as const;
export const HERITAGE_FIELDS = ['heritageProtected', 'constructionYear', 'material', 'heritageNotes'] as const;

/** Fields a field engineer may propose in an assessment, per record type. "geometry" is the location. */
export const ASSESSMENT_FIELDS: Record<'building' | 'road' | 'networkNode' | 'networkSegment', readonly string[]> = {
  building: ['damagePercent', 'condition', 'status', 'damageNotes', 'inspectionDate', 'photos', 'geometry', 'levels'],
  road: ['condition', 'status', 'lastInspectedAt'],
  networkNode: ['condition', 'status', 'lastInspectedAt'],
  networkSegment: ['condition', 'status', 'lastInspectedAt'],
};
export type AssessableType = keyof typeof ASSESSMENT_FIELDS;
export const ASSESSABLE_TYPES = Object.keys(ASSESSMENT_FIELDS) as AssessableType[];
