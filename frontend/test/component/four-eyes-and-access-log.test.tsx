/**
 * Review queue: a person's own change request shows "Waiting for another reviewer" and no approve/reject, unless they
 * are a system administrator. Security log: the "role, area and permission changes" filter asks the API for the
 * access category and shows the target, the actor and what was added and removed.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReviewPage from '@/components/console/assessments/ReviewPage';
import SecurityLogPage from '@/components/console/access/SecurityLogPage';
import type { PageProps } from '@/components/console/AdminConsole';
import { translate } from '@/i18n/translate';
import { route } from '../support/api';
import { userFor } from '../support/fixtures';
import { renderSignedIn } from '../support/render';
import { server } from '../support/server';

const ME = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const en = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) => translate('en', key, values);

const row = (id: string, authorId: string, name: string) => ({
  id,
  kind: 'DATA_EDIT' as const,
  entityType: 'building' as const,
  entityId: `b-${id}`,
  status: 'SUBMITTED' as const,
  district: 'Al-Jdayde',
  changes: { name: 'Khan' },
  baseline: { name: 'Old khan' },
  rejectionReason: null,
  submittedAt: '2026-12-19T10:00:00Z',
  reviewedAt: null,
  updatedAt: '2026-12-19T10:00:00Z',
  author: { id: authorId, name },
  reviewer: null,
  building: { id: `b-${id}`, name: `Building ${id}`, nameAr: null, externalId: null, district: 'Al-Jdayde', damagePercent: null },
});

function renderReview(roles: { key: string; nameAr: string; nameEn: string }[]) {
  const rows = [row('a1', ME, 'Me'), row('a2', OTHER, 'Someone else')];
  server.use(
    route('get', '/assessments', () => ({ data: rows, meta: { page: 1, limit: 25, total: rows.length, pages: 1 } })),
    route('get', '/assessments/{id}', ({ params }) => ({ ...rows.find((item) => item.id === params.id)!, record: { name: 'Old khan' } })),
  );
  const user = userFor('reviewer', { id: ME, roles, permissions: ['buildings.view', 'edits.submit', 'assessments.approve'] });
  const props = { user, notify: vi.fn(), refreshCounts: vi.fn(), select: vi.fn(), navigate: vi.fn(), can: () => true } as unknown as PageProps;
  return renderSignedIn('en', user, (request) => <ReviewPage {...props} request={request} />);
}

describe('review queue: no self-approval for non-admins', () => {
  it('shows "Waiting for another reviewer" on the own request, with no approve or reject', async () => {
    const { user } = renderReview([
      { key: 'data_editor', nameAr: 'محرر', nameEn: 'Data editor' },
      { key: 'reviewer', nameAr: 'مراجع', nameEn: 'Reviewer' },
    ]);
    const own = (await screen.findByText('Building a1')).closest('tr')!;
    expect(within(own).getByText(en('access.review.waitingOther'))).toBeInTheDocument();
    expect(within(own).queryByRole('button', { name: en('access.review.open') })).not.toBeInTheDocument();
    const other = screen.getByText('Building a2').closest('tr')!;
    expect(within(other).queryByText(en('access.review.waitingOther'))).not.toBeInTheDocument();
    expect(within(other).getByRole('button', { name: en('access.review.open') })).toBeInTheDocument();

    await user.click(within(own).getByRole('button', { name: en('access.review.view') }));
    expect(await screen.findByText(en('access.review.waitingOtherBody'), { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en('access.review.approve') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en('access.review.reject') })).not.toBeInTheDocument();
  });

  it('lets a system administrator decide their own request', async () => {
    const { user } = renderReview([{ key: 'system_admin', nameAr: 'مدير النظام', nameEn: 'System administrator' }]);
    const own = (await screen.findByText('Building a1')).closest('tr')!;
    expect(within(own).queryByText(en('access.review.waitingOther'))).not.toBeInTheDocument();
    await user.click(within(own).getByRole('button', { name: en('access.review.open') }));
    expect(await screen.findByText(en('access.review.ownAdmin'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en('access.review.approve') })).toBeEnabled();
    expect(screen.getByRole('button', { name: en('access.review.reject') })).toBeEnabled();
  });
});

describe('security log: role, area and permission changes', () => {
  it('filters by the access category and shows target, actor, added and removed', async () => {
    const queries: URLSearchParams[] = [];
    const event = {
      id: 'e1',
      type: 'USER_ROLES_CHANGED',
      actorEmail: 'people.manager@test.aleppo.local',
      actorRole: 'people_manager',
      email: 'flow.user@test.aleppo.local',
      ipAddress: '127.0.0.1',
      createdAt: '2026-12-20T09:00:00Z',
      details: {
        change: {
          kind: 'roles',
          target: { kind: 'user', id: OTHER, email: 'flow.user@test.aleppo.local', name: 'Flow user' },
          added: [{ id: 'r2', key: 'field_engineer', nameAr: 'مهندس', nameEn: 'Field engineer' }],
          removed: [{ id: 'r1', key: 'reviewer', nameAr: 'مراجع', nameEn: 'Reviewer' }],
          before: [{ id: 'r1', key: 'reviewer', nameAr: 'مراجع', nameEn: 'Reviewer' }],
          after: [{ id: 'r2', key: 'field_engineer', nameAr: 'مهندس', nameEn: 'Field engineer' }],
        },
      },
    };
    const roleEvent = {
      ...event,
      id: 'e2',
      type: 'ROLE_PERMISSIONS_CHANGED',
      actorEmail: null,
      email: null,
      details: {
        change: {
          kind: 'permissions',
          cause: 'ACCESS_GRANT',
          target: { kind: 'role', id: 'r9', key: 'custom', nameAr: 'دور', nameEn: 'Custom role' },
          added: [{ key: 'towers.view', nameAr: 'الأبراج', nameEn: 'View towers' }],
          removed: [],
          before: [],
          after: [{ key: 'towers.view', nameAr: 'الأبراج', nameEn: 'View towers' }],
        },
      },
    };
    const renamed = {
      ...event,
      id: 'e3',
      type: 'ROLE_UPDATED',
      email: null,
      details: {
        before: { key: 'custom', nameAr: 'دور', nameEn: 'Old name', landing: 'dashboard' },
        after: { key: 'custom', nameAr: 'دور', nameEn: 'New name', landing: 'dashboard' },
      },
    };
    server.use(
      route('get', '/admin/security-events', ({ url }) => {
        queries.push(url.searchParams);
        const access = url.searchParams.get('category') === 'access';
        return { data: access ? [event, roleEvent, renamed] : [], meta: { page: 1, total: access ? 3 : 0, pages: 1 } };
      }),
    );
    const admin = userFor('system_admin');
    const { user } = renderSignedIn('en', admin, (request) => <SecurityLogPage {...({} as PageProps)} request={request} />);
    await screen.findByText(en('access.security.empty'));
    await user.click(screen.getByLabelText(en('access.security.type')));
    await user.click(await screen.findByRole('option', { name: en('access.security.accessChanges'), hidden: true }));
    await waitFor(() => expect(queries.at(-1)?.get('category')).toBe('access'));
    expect(queries.at(-1)?.get('type')).toBeNull();

    const userRow = (await screen.findByText('flow.user@test.aleppo.local')).closest('tr')!;
    expect(within(userRow).getAllByText('Field engineer').length).toBeGreaterThan(0);
    expect(within(userRow).getByText('people.manager@test.aleppo.local')).toBeInTheDocument();
    expect(within(userRow).getByText(en('access.security.added'))).toBeInTheDocument();
    expect(within(userRow).getAllByText('Reviewer').length).toBeGreaterThan(0);
    expect(within(userRow).getByText(en('access.security.removed'))).toBeInTheDocument();

    // A role's own fields: only the changed ones, before → after.
    const renamedRow = screen.getByText(en('access.roles.nameEn')).closest('tr')!;
    expect(within(renamedRow).getByText('New name')).toBeInTheDocument();
    expect(within(renamedRow).getByText(/Old name/)).toBeInTheDocument();
    expect(within(renamedRow).queryByText(en('access.roles.landing'))).not.toBeInTheDocument();

    const roleRow = screen.getByText('Custom role').closest('tr')!;
    expect(within(roleRow).getByText(en('access.security.system'))).toBeInTheDocument();
    expect(within(roleRow).getByText(en('access.security.cause.ACCESS_GRANT' as Parameters<typeof translate>[1]))).toBeInTheDocument();
  });
});
