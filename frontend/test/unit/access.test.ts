/**
 * The console's one permission helper (src/lib/access.ts), checked against the backend's real role catalog.
 * SIDEBARS is the readable table of what each role sees: a change to a role in backend/src/access/catalog.ts that
 * changes its sidebar fails here until the table is updated on purpose.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERMISSION_KEYS } from '../../../backend/src/access/catalog';
import { SECTIONS, UTILITY_TYPES, accessOf, type NavId } from '@/lib/access';
import { ROLE_KEYS, landingOf, rolePermissions } from '../support/roles';

const ALL_UTILITIES = 'WATER WASTEWATER STORMWATER ELECTRICITY TELECOMMUNICATIONS';
const STAFF_DATA = 'dashboard map buildings roads networks';
/** role → [landing section, utility types, sidebar sections in order]. */
const SIDEBARS: Record<string, [NavId, string, string]> = {
  system_admin: ['dashboard', ALL_UTILITIES, `${STAFF_DATA} towers operators review reports audit users roles security settings profile`],
  director: ['dashboard', ALL_UTILITIES, `${STAFF_DATA} towers review reports audit profile`],
  field_engineer: ['buildings', ALL_UTILITIES, `${STAFF_DATA} submissions audit profile`],
  reviewer: ['review', ALL_UTILITIES, `${STAFF_DATA} review audit profile`],
  cost_estimator: ['costs', ALL_UTILITIES, `${STAFF_DATA} costs reports profile`],
  heritage_specialist: ['heritage', ALL_UTILITIES, `${STAFF_DATA} heritage profile`],
  read_only_official: ['dashboard', ALL_UTILITIES, `${STAFF_DATA} profile`],
  // Buildings, roads, the map and its own edits only: no dashboard (damage and cost figures), no networks.
  data_editor: ['edits', '', 'map buildings roads edits profile'],
  water_company: ['dashboard', 'WATER', 'dashboard map networks audit profile'],
  electricity_company: ['dashboard', 'ELECTRICITY', 'dashboard map networks audit profile'],
  wastewater_company: ['dashboard', 'WASTEWATER STORMWATER', 'dashboard map networks audit profile'],
  telecom_company: ['dashboard', 'TELECOMMUNICATIONS', 'dashboard map networks towers operators audit profile'],
};

describe('access per role (backend catalog)', () => {
  const permissions = rolePermissions();

  it('has a sidebar row for every system role, and no row for a role that does not exist', () => {
    expect(Object.keys(SIDEBARS).sort()).toEqual([...ROLE_KEYS].sort());
  });

  it.each(Object.entries(SIDEBARS))('%s: landing, utilities and sidebar', (role, [home, utilities, sidebar]) => {
    const access = accessOf(permissions[role]);
    expect(access.home(landingOf(role))).toBe(home);
    expect(access.utilityTypes.join(' ')).toBe(utilities);
    expect(SECTIONS.filter(access.inSidebar).join(' ')).toBe(sidebar);
  });

  it('companies are limited to their own network and never see building records', () => {
    for (const role of ['water_company', 'electricity_company', 'wastewater_company', 'telecom_company']) {
      const access = accessOf(permissions[role]);
      expect(access.utilityOnly, role).toBe(true);
      expect(access.canSeeBuildings, role).toBe(false);
      for (const section of ['buildings', 'roads', 'review', 'costs', 'heritage', 'users', 'settings'] as NavId[])
        expect(access.canOpen(section), `${role} ${section}`).toBe(false);
    }
  });

  it('the data editor proposes edits and sees no damage, cost or network data', () => {
    const access = accessOf(permissions.data_editor);
    expect(access.proposesEdits).toBe(true);
    expect(access.seesDamage).toBe(false);
    for (const section of [
      'dashboard',
      'networks',
      'towers',
      'review',
      'submissions',
      'costs',
      'heritage',
      'reports',
      'audit',
      'users',
      'roles',
      'security',
      'settings',
    ] as NavId[])
      expect(access.canOpen(section), section).toBe(false);
    for (const role of ['system_admin', 'director', 'field_engineer', 'reviewer', 'cost_estimator', 'heritage_specialist', 'read_only_official'])
      expect(accessOf(permissions[role]).seesDamage, role).toBe(true);
    expect(accessOf(permissions.system_admin).proposesEdits).toBe(false);
  });

  it('every permission key the console checks exists in the backend catalog, and the other way round', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../src/lib/access.ts'), 'utf8');
    const union = /export type Permission =([\s\S]*?);/.exec(source)![1];
    const frontend = [...union.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
    expect(frontend).toEqual([...PERMISSION_KEYS].sort());
  });
});

describe('accessOf', () => {
  it('no permissions: only the profile', () => {
    const access = accessOf(null);
    expect(SECTIONS.filter(access.canOpen)).toEqual(['profile']);
    expect(access.home('dashboard')).toBe('profile');
    expect(access.utilityTypes).toEqual([]);
    expect(access.utilityOnly).toBe(false);
  });

  it('ignores unknown keys and checks any-of', () => {
    const access = accessOf(['made.up', 'export.costs']);
    expect(access.can('export')).toBe(false);
    expect(access.canAny('export', 'export.costs')).toBe(true);
    expect(access.canOpen('reports')).toBe(true);
  });

  it('wastewater covers stormwater; utilities.all covers every type; no type is not a utility', () => {
    expect(accessOf(['utility.wastewater']).utilityTypes).toEqual(['WASTEWATER', 'STORMWATER']);
    expect(accessOf(['utilities.all', 'utility.water']).utilityTypes).toEqual(UTILITY_TYPES);
    const water = accessOf(['utility.water']);
    expect(water.canSeeUtility('WATER')).toBe(true);
    expect(water.canSeeUtility('ELECTRICITY')).toBe(false);
    expect(water.canSeeUtility(null)).toBe(false);
    expect(water.canSeeUtility('')).toBe(false);
  });

  it('networks need networks.view and at least one network type', () => {
    expect(accessOf(['networks.view']).canOpen('networks')).toBe(false);
    expect(accessOf(['networks.view', 'utility.water']).canOpen('networks')).toBe(true);
  });

  it('towers need towers.view and the telecom network; operators also need operators.manage', () => {
    expect(accessOf(['towers.view']).canSeeTowers).toBe(false);
    expect(accessOf(['towers.view', 'utility.telecom']).canSeeTowers).toBe(true);
    expect(accessOf(['towers.view', 'utility.telecom']).canOpen('operators')).toBe(false);
    expect(accessOf(['towers.view', 'utility.telecom', 'operators.manage']).canOpen('operators')).toBe(true);
    expect(accessOf(['operators.manage']).canOpen('operators')).toBe(false);
  });

  it('worklists leave the sidebar for people who edit every building field, but stay open', () => {
    const editor = accessOf(['assessments.submit', 'costs.edit', 'heritage.edit', 'buildings.edit']);
    for (const section of ['submissions', 'costs', 'heritage'] as NavId[]) {
      expect(editor.canOpen(section)).toBe(true);
      expect(editor.inSidebar(section)).toBe(false);
    }
    expect(accessOf(['costs.edit']).inSidebar('costs')).toBe(true);
  });

  it('home: the landing when allowed, else the first section allowed; an unknown landing is ignored', () => {
    const access = accessOf(['map.view', 'costs.edit']);
    expect(access.home('costs')).toBe('costs');
    expect(access.home('dashboard')).toBe('map');
    expect(access.home('settings')).toBe('map');
    expect(access.home(undefined)).toBe('map');
    expect(accessOf(['dashboard.view', 'costs.edit']).home('costs')).toBe('costs');
  });
});
