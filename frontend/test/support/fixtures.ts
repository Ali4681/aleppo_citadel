/** Response bodies for the mocked API, typed with the console's own types. Placeholder data, not real people. */
import type { ConsoleUser } from '@/components/console/session';
import { rolePermissions } from './roles';

export const TEST_TOKEN = 'test-token';

export const userFor = (role: string, extra: Partial<ConsoleUser> = {}): ConsoleUser => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: `Test ${role}`,
  email: `${role.replace('_', '.')}@test.aleppo.local`,
  roles: [{ key: role, nameAr: role, nameEn: role }],
  permissions: rolePermissions()[role] as ConsoleUser['permissions'],
  allAreas: true,
  districts: [],
  mustChangePassword: false,
  ...extra,
});

export const gate = (threshold = 0.35) => ({
  available: true,
  threshold,
  defaultThreshold: 0.35,
  limits: { min: 0.05, max: 0.95 },
  modelVersion: 'placeholder-gate',
  acceptPrompts: ['a photo of a building'],
  rejectPrompts: ['a photo of the sky'],
  updatedAt: null,
  updatedBy: null,
});

export const emptyPage = { data: [], meta: { page: 1, limit: 20, total: 0, pages: 0 } };
