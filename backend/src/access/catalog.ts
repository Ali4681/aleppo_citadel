/**
 * The access catalog: every permission the API checks, grouped by area for the roles page, and the twelve system
 * roles (eight staff roles and four utility companies) with their default permissions. Guards check permission keys, never role keys. The catalog is written to the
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
  // Utility networks: which networks a role sees and works on (networks.view and networks.edit apply to these only)
  { key: 'utilities.all', area: 'utilities', en: 'Every utility network', ar: 'كل شبكات المرافق' },
  { key: 'utility.water', area: 'utilities', en: 'Water network', ar: 'شبكة المياه' },
  { key: 'utility.electricity', area: 'utilities', en: 'Electricity network', ar: 'شبكة الكهرباء' },
  { key: 'utility.wastewater', area: 'utilities', en: 'Wastewater and stormwater networks', ar: 'شبكتا الصرف الصحي ومياه الأمطار' },
  { key: 'utility.telecom', area: 'utilities', en: 'Telecommunications network', ar: 'شبكة الاتصالات' },
  { key: 'towers.view', area: 'utilities', en: 'View telecom towers and coverage', ar: 'عرض أبراج الاتصالات والتغطية' },
  { key: 'towers.edit', area: 'utilities', en: 'Add, edit and move telecom towers', ar: 'إضافة أبراج الاتصالات وتعديلها ونقلها' },
  {
    key: 'operators.manage',
    area: 'utilities',
    en: 'Manage telecom operators (names, colours, logos, status)',
    ar: 'إدارة مشغّلي الاتصالات (الأسماء والألوان والشعارات والحالة)',
  },
  // Field fields
  { key: 'costs.edit', area: 'fields', en: 'Edit repair cost fields', ar: 'تعديل حقول تكلفة الإصلاح' },
  { key: 'heritage.edit', area: 'fields', en: 'Edit heritage fields', ar: 'تعديل حقول التراث' },
  // Workflow
  { key: 'assessments.submit', area: 'workflow', en: 'Submit damage assessments', ar: 'تقديم كشوفات الأضرار' },
  { key: 'assessments.approve', area: 'workflow', en: 'Approve or reject assessments', ar: 'اعتماد الكشوفات أو رفضها' },
  {
    key: 'edits.submit',
    area: 'workflow',
    en: 'Propose edits to building and road data and shapes (reviewed before they apply)',
    ar: 'اقتراح تعديلات على بيانات المباني والطرق وأشكالها (تُراجَع قبل تطبيقها)',
  },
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
export const PERMISSION_AREAS = ['overview', 'data', 'utilities', 'fields', 'workflow', 'reports', 'admin'] as const;

export const SYSTEM_ADMIN = 'system_admin';

/** Where a role lands after sign-in (a console section id). */
export type Landing = 'dashboard' | 'buildings' | 'review' | 'costs' | 'heritage' | 'map' | 'edits';

const VIEW_ALL: Permission[] = ['dashboard.view', 'map.view', 'buildings.view', 'roads.view', 'networks.view', 'utilities.all', 'areas.all'];

/** The utility types each utility permission opens (stormwater goes with wastewater). utilities.all opens every type. */
export const UTILITY_PERMISSIONS = {
  'utility.water': ['WATER'],
  'utility.electricity': ['ELECTRICITY'],
  'utility.wastewater': ['WASTEWATER', 'STORMWATER'],
  'utility.telecom': ['TELECOMMUNICATIONS'],
} as const satisfies Partial<Record<Permission, readonly string[]>>;
export const ALL_UTILITY_TYPES = ['WATER', 'WASTEWATER', 'STORMWATER', 'ELECTRICITY', 'TELECOMMUNICATIONS'] as const;
export type UtilityTypeKey = (typeof ALL_UTILITY_TYPES)[number];

/**
 * The utility types a set of permissions may see: every type with utilities.all, otherwise the types of its
 * utility.* permissions, otherwise none. A role without any utility permission sees no network (fail closed).
 */
export function utilityTypesOf(permissions: readonly string[]): UtilityTypeKey[] {
  if (permissions.includes('utilities.all')) return [...ALL_UTILITY_TYPES];
  const types = new Set<string>();
  for (const [permission, list] of Object.entries(UTILITY_PERMISSIONS)) if (permissions.includes(permission)) for (const type of list) types.add(type);
  return ALL_UTILITY_TYPES.filter((type) => types.has(type));
}

/** A utility company works on its own network only: no buildings register, damage, costs, heritage or accounts. */
const COMPANY: Permission[] = ['dashboard.view', 'map.view', 'networks.view', 'networks.edit', 'audit.view_own'];

export const SYSTEM_ROLES: {
  key: string;
  id?: string;
  nameAr: string;
  nameEn: string;
  descriptionEn: string;
  descriptionAr: string;
  landing: Landing;
  permissions: Permission[];
}[] = [
  {
    key: SYSTEM_ADMIN,
    nameAr: 'مدير النظام',
    nameEn: 'System administrator',
    landing: 'dashboard',
    descriptionEn: 'Everything, including users, roles, neighbourhoods, the security log and settings.',
    descriptionAr: 'كل شيء، بما في ذلك المستخدمون والأدوار والأحياء وسجل الأمان والإعدادات.',
    permissions: PERMISSION_KEYS,
  },
  {
    key: 'director',
    nameAr: 'مدير / صاحب قرار',
    nameEn: 'Director',
    landing: 'dashboard',
    descriptionEn: 'Sees all data, telecom towers and coverage, approves or rejects assessments, exports reports and reads the change log.',
    descriptionAr: 'يطّلع على كل البيانات وأبراج الاتصالات والتغطية، ويعتمد الكشوفات أو يرفضها، ويصدّر التقارير ويقرأ سجل التغييرات.',
    permissions: [...VIEW_ALL, 'towers.view', 'notes.view', 'assessments.approve', 'export', 'export.costs', 'audit.view'],
  },
  {
    key: 'field_engineer',
    nameAr: 'مهندس كشف ميداني',
    nameEn: 'Field engineer',
    landing: 'buildings',
    descriptionEn: 'Submits damage assessments for records in their neighbourhoods; changes wait for review.',
    descriptionAr: 'يقدّم كشوفات الأضرار لسجلات أحيائه؛ وتنتظر التغييرات المراجعة.',
    permissions: [
      'dashboard.view',
      'map.view',
      'buildings.view',
      'roads.view',
      'networks.view',
      'utilities.all',
      'notes.view',
      'assessments.submit',
      'audit.view_own',
    ],
  },
  {
    key: 'reviewer',
    nameAr: 'مراجع / مدقق',
    nameEn: 'Reviewer',
    landing: 'review',
    descriptionEn: 'Reads all data and approves or rejects submitted assessments (a reason is required to reject).',
    descriptionAr: 'يقرأ كل البيانات ويعتمد الكشوفات المقدّمة أو يرفضها (مع سبب إلزامي للرفض).',
    permissions: [...VIEW_ALL, 'notes.view', 'assessments.approve', 'audit.view'],
  },
  {
    key: 'cost_estimator',
    nameAr: 'مقدّر تكاليف',
    nameEn: 'Cost estimator',
    landing: 'costs',
    descriptionEn: 'Reads all data and edits only the repair cost fields; exports cost reports.',
    descriptionAr: 'يقرأ كل البيانات ويعدّل حقول تكلفة الإصلاح فقط؛ ويصدّر تقارير التكاليف.',
    permissions: [...VIEW_ALL, 'notes.view', 'costs.edit', 'export.costs'],
  },
  {
    key: 'heritage_specialist',
    nameAr: 'خبير آثار وتراث',
    nameEn: 'Heritage specialist',
    landing: 'heritage',
    descriptionEn: 'Reads all data and edits only the heritage fields.',
    descriptionAr: 'يقرأ كل البيانات ويعدّل حقول التراث فقط.',
    permissions: [...VIEW_ALL, 'notes.view', 'heritage.edit'],
  },
  {
    key: 'read_only_official',
    nameAr: 'مسؤول للاطلاع',
    nameEn: 'Read-only official',
    landing: 'dashboard',
    descriptionEn: 'Views the dashboard, the map and the lists. Internal notes are hidden.',
    descriptionAr: 'يطّلع على لوحة المعلومات والخريطة والقوائم. الملاحظات الداخلية مخفية.',
    permissions: [...VIEW_ALL],
  },
  {
    // Fixed id, the same in every database (like the utility companies).
    key: 'data_editor',
    id: 'a8d6c3e2-1f47-4b0a-9c51-7e2d40f1a005',
    nameAr: 'محرّر بيانات',
    nameEn: 'Data editor',
    landing: 'edits',
    descriptionEn:
      'Proposes changes to the data and the shapes of buildings and roads; every change waits for a reviewer. No damage, costs, heritage, networks or accounts.',
    descriptionAr: 'يقترح تعديلات على بيانات المباني والطرق وأشكالها؛ وينتظر كل تعديل المراجع. دون الأضرار والتكاليف والتراث والشبكات والحسابات.',
    // No dashboard.view (the dashboard shows damage and cost figures) and no areas.all (the account's own area flag decides).
    permissions: ['map.view', 'buildings.view', 'roads.view', 'notes.view', 'edits.submit'],
  },
  // Utility companies (fixed ids, the same in every database). Each sees and edits its own network only, and sees
  // buildings only as served by it (name, location, use, service status).
  {
    key: 'water_company',
    id: 'a8d6c3e2-1f47-4b0a-9c51-7e2d40f1a001',
    nameAr: 'شركة المياه',
    nameEn: 'Water company',
    landing: 'dashboard',
    descriptionEn: 'Works on the water network only: its state, what-if breaks, critical pipes and the buildings it serves.',
    descriptionAr: 'تعمل على شبكة المياه فقط: حالتها، ومحاكاة الأعطال، والأنابيب الحرجة، والمباني التي تخدمها.',
    permissions: [...COMPANY, 'utility.water'],
  },
  {
    key: 'electricity_company',
    id: 'a8d6c3e2-1f47-4b0a-9c51-7e2d40f1a002',
    nameAr: 'شركة الكهرباء',
    nameEn: 'Electricity company',
    landing: 'dashboard',
    descriptionEn: 'Works on the electricity network only: its state, what-if breaks, critical lines and the buildings it serves.',
    descriptionAr: 'تعمل على شبكة الكهرباء فقط: حالتها، ومحاكاة الأعطال، والخطوط الحرجة، والمباني التي تخدمها.',
    permissions: [...COMPANY, 'utility.electricity'],
  },
  {
    key: 'wastewater_company',
    id: 'a8d6c3e2-1f47-4b0a-9c51-7e2d40f1a003',
    nameAr: 'شركة الصرف الصحي',
    nameEn: 'Wastewater company',
    landing: 'dashboard',
    descriptionEn: 'Works on the wastewater and stormwater networks only: their state, what-if breaks, critical sewers and the buildings they serve.',
    descriptionAr: 'تعمل على شبكتي الصرف الصحي ومياه الأمطار فقط: حالتهما، ومحاكاة الأعطال، والمجاري الحرجة، والمباني التي تخدمانها.',
    permissions: [...COMPANY, 'utility.wastewater'],
  },
  {
    key: 'telecom_company',
    id: 'a8d6c3e2-1f47-4b0a-9c51-7e2d40f1a004',
    nameAr: 'شركة الاتصالات',
    nameEn: 'Telecom company',
    landing: 'dashboard',
    descriptionEn: 'Works on the telecommunications network, the operators and their towers only: coverage per technology, what-if, critical cables.',
    descriptionAr: 'تعمل على شبكة الاتصالات والمشغّلين وأبراجهم فقط: التغطية لكل تقنية، ومحاكاة الأعطال، والكابلات الحرجة.',
    permissions: [...COMPANY, 'utility.telecom', 'towers.view', 'towers.edit', 'operators.manage'],
  },
];

/**
 * One-time changes to roles that already exist in a database. syncAccessCatalog applies each once and records it in
 * seed_markers, so a permission an administrator removes later is not put back.
 */
export const ACCESS_GRANTS: { id: string; permission: Permission; roleKeys?: string[]; rolesWith?: Permission; unlessAny?: Permission[] }[] = [
  // Before utility scoping, every role with networks.view saw every network: the existing roles keep that.
  {
    id: '2026-12-18:utilities.all',
    permission: 'utilities.all',
    rolesWith: 'networks.view',
    unlessAny: ['utility.water', 'utility.electricity', 'utility.wastewater', 'utility.telecom'],
  },
  { id: '2026-12-18:towers.view:director', permission: 'towers.view', roleKeys: ['director'] },
  { id: '2026-12-19:operators.manage:telecom_company', permission: 'operators.manage', roleKeys: ['telecom_company'] },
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

/**
 * Fields a data editor (edits.submit) may propose in a data edit, per record type: descriptive data and the shape.
 * Never damage, condition, status, costs, heritage protection or inspection fields; anything else is refused with 403.
 * "material" is also a heritage field (HERITAGE_FIELDS), but it is building data the editor maintains.
 */
export const DATA_EDIT_FIELDS: Partial<Record<AssessableType, readonly string[]>> = {
  building: ['name', 'nameAr', 'use', 'material', 'levels', 'heightMeters', 'address', 'district', 'displayColor', 'editorNote', 'geometry'],
  road: ['name', 'nameAr', 'roadClass', 'surface', 'widthMeters', 'lanes', 'oneWay', 'editorNote', 'deadEnd', 'deadEndNote', 'closure', 'geometry'],
};
/** DAMAGE: a damage assessment (assessments.submit). DATA_EDIT: a data and shape edit (edits.submit). */
export const ASSESSMENT_KINDS = ['DAMAGE', 'DATA_EDIT'] as const;
export type AssessmentKindKey = (typeof ASSESSMENT_KINDS)[number];
