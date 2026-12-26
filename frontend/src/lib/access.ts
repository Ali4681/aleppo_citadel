/**
 * The one place the interface decides what a signed-in person may see and use, from the permission keys the API
 * sends with /auth/me (backend src/access/catalog.ts). The console sidebar, every page, the command palette and the
 * 3D map read it; nothing else checks permission keys. A section or action the person cannot use is not rendered at
 * all (no locked or disabled items, no "no permission" screens); the API refuses it again with 403.
 */

/** Every permission key the API checks. */
export type Permission =
  | 'dashboard.view'
  | 'map.view'
  | 'buildings.view'
  | 'buildings.edit'
  | 'roads.view'
  | 'roads.edit'
  | 'networks.view'
  | 'networks.edit'
  | 'notes.view'
  | 'records.delete'
  | 'areas.all'
  | 'costs.edit'
  | 'heritage.edit'
  | 'assessments.submit'
  | 'assessments.approve'
  | 'edits.submit'
  | 'export'
  | 'export.costs'
  | 'audit.view'
  | 'audit.view_own'
  | 'users.manage'
  | 'roles.manage'
  | 'security.view'
  | 'settings.manage'
  | 'utilities.all'
  | 'utility.water'
  | 'utility.electricity'
  | 'utility.wastewater'
  | 'utility.telecom'
  | 'towers.view'
  | 'towers.edit'
  | 'operators.manage';

export type UtilityType = 'WATER' | 'WASTEWATER' | 'STORMWATER' | 'ELECTRICITY' | 'TELECOMMUNICATIONS';
export const UTILITY_TYPES: UtilityType[] = ['WATER', 'WASTEWATER', 'STORMWATER', 'ELECTRICITY', 'TELECOMMUNICATIONS'];
/** The same mapping as the API (wastewater covers stormwater too). */
const UTILITY_PERMISSIONS: Record<string, UtilityType[]> = {
  'utility.water': ['WATER'],
  'utility.electricity': ['ELECTRICITY'],
  'utility.wastewater': ['WASTEWATER', 'STORMWATER'],
  'utility.telecom': ['TELECOMMUNICATIONS'],
};

/** Console sections (the `section` URL parameter). */
export type NavId =
  | 'dashboard'
  | 'map'
  | 'buildings'
  | 'roads'
  | 'networks'
  | 'towers'
  | 'operators'
  | 'review'
  | 'submissions'
  | 'edits'
  | 'costs'
  | 'heritage'
  | 'reports'
  | 'audit'
  | 'users'
  | 'roles'
  | 'security'
  | 'settings'
  | 'profile';
export const SECTIONS: NavId[] = [
  'dashboard',
  'map',
  'buildings',
  'roads',
  'networks',
  'towers',
  'operators',
  'review',
  'submissions',
  'edits',
  'costs',
  'heritage',
  'reports',
  'audit',
  'users',
  'roles',
  'security',
  'settings',
  'profile',
];

export type Access = {
  can: (permission: Permission) => boolean;
  canAny: (...permissions: Permission[]) => boolean;
  /** The utility networks the person works with (every type with utilities.all; none without a utility permission). */
  utilityTypes: UtilityType[];
  canSeeUtility: (type: string | null | undefined) => boolean;
  /** Telecom towers and coverage: towers.view and the telecommunications network. */
  canSeeTowers: boolean;
  /** Building records (damage, costs, heritage): a utility company sees only buildings affected by its network. */
  canSeeBuildings: boolean;
  /** Only one utility company's networks (not every type). */
  utilityOnly: boolean;
  /**
   * Damage, condition and cost figures belong to the person's work: everyone who reads buildings except a data editor,
   * whose job is the buildings' data and shapes only (the map, panels and lists leave them out).
   */
  seesDamage: boolean;
  /** Proposes data and shape edits that a reviewer approves (data editors). */
  proposesEdits: boolean;
  /** Changes a road's line on the map and saves it at once, in the change log (administrators, roads.edit). */
  savesRoadLines: boolean;
  canOpen: (section: NavId) => boolean;
  inSidebar: (section: NavId) => boolean;
  /** Where the person lands: their role's landing section if they may open it, else the first section they may. */
  home: (landing?: string | null) => NavId;
};

const LANDINGS: NavId[] = ['dashboard', 'buildings', 'review', 'costs', 'heritage', 'map', 'edits'];

export function accessOf(permissions: readonly string[] | null | undefined): Access {
  const keys = new Set(permissions ?? []);
  const can = (permission: Permission) => keys.has(permission);
  const canAny = (...list: Permission[]) => list.some(can);
  const utilityTypes = can('utilities.all')
    ? [...UTILITY_TYPES]
    : UTILITY_TYPES.filter((type) => Object.entries(UTILITY_PERMISSIONS).some(([key, types]) => keys.has(key) && types.includes(type)));
  const canSeeUtility = (type: string | null | undefined) => Boolean(type) && (utilityTypes as string[]).includes(type!);
  const canSeeTowers = can('towers.view') && canSeeUtility('TELECOMMUNICATIONS');
  const rules: Record<NavId, () => boolean> = {
    dashboard: () => can('dashboard.view'),
    map: () => can('map.view'),
    buildings: () => can('buildings.view'),
    roads: () => can('roads.view'),
    networks: () => can('networks.view') && utilityTypes.length > 0,
    towers: () => canSeeTowers,
    operators: () => canSeeTowers && can('operators.manage'),
    review: () => can('assessments.approve'),
    submissions: () => can('assessments.submit'),
    edits: () => can('edits.submit'),
    costs: () => can('costs.edit'),
    heritage: () => can('heritage.edit'),
    reports: () => canAny('export', 'export.costs'),
    audit: () => canAny('audit.view', 'audit.view_own'),
    users: () => can('users.manage'),
    roles: () => can('roles.manage'),
    security: () => can('security.view'),
    settings: () => can('settings.manage'),
    profile: () => true,
  };
  const canOpen = (section: NavId) => rules[section]?.() ?? false;
  /**
   * Work lists made for one job: "My submissions" and "My edits" for people who send changes for review, cost and heritage lists for
   * people who may change only those fields. Someone who edits every field (an administrator) works in the registers.
   */
  const inSidebar = (section: NavId) =>
    canOpen(section) && !((section === 'submissions' || section === 'edits' || section === 'costs' || section === 'heritage') && can('buildings.edit'));
  const home = (landing?: string | null) => {
    const wanted = LANDINGS.find((id) => id === landing);
    if (wanted && canOpen(wanted)) return wanted;
    return SECTIONS.find((id) => id !== 'profile' && canOpen(id)) ?? 'profile';
  };
  return {
    can,
    canAny,
    utilityTypes,
    canSeeUtility,
    canSeeTowers,
    canSeeBuildings: can('buildings.view'),
    utilityOnly: utilityTypes.length > 0 && utilityTypes.length < UTILITY_TYPES.length,
    seesDamage: can('buildings.view') && canAny('dashboard.view', 'assessments.submit', 'assessments.approve', 'costs.edit', 'heritage.edit', 'buildings.edit'),
    proposesEdits: can('edits.submit') && !can('buildings.edit'),
    savesRoadLines: can('roads.edit'),
    canOpen,
    inSidebar,
    home,
  };
}
