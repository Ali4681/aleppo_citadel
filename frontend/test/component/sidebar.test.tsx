/**
 * The console sidebar for each of the 12 roles, rendered by the real shell with the role's permissions from the
 * backend catalog: every section the role may use is a link, and nothing else is (no locked or disabled items).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ConsoleShell from '@/components/console/Shell';
import { SECTIONS, accessOf, type NavId } from '@/lib/access';
import { translate, type MessageKey } from '@/i18n/translate';
import { route } from '../support/api';
import { emptyPage, userFor } from '../support/fixtures';
import { renderSignedIn } from '../support/render';
import { server } from '../support/server';
import { ROLE_KEYS } from '../support/roles';

/** The sidebar label of each section (src/components/console/Shell.tsx). */
const LABEL: Record<NavId, MessageKey> = {
  dashboard: 'console.nav.dashboard',
  map: 'console.nav.map3d',
  buildings: 'admin.section.buildings',
  roads: 'console.nav.roads',
  networks: 'console.nav.networks',
  towers: 'telecom.nav.towers',
  operators: 'telecom.nav.operators',
  review: 'access.nav.review',
  submissions: 'access.nav.submissions',
  edits: 'edits.nav',
  costs: 'access.nav.costs',
  heritage: 'access.nav.heritage',
  reports: 'access.nav.reports',
  audit: 'admin.section.audit',
  users: 'admin.section.users',
  roles: 'access.nav.roles',
  security: 'access.nav.security',
  settings: 'access.nav.settings',
  profile: 'console.profile.title',
};

describe.each(ROLE_KEYS)('sidebar: %s', (role) => {
  it('shows exactly the sections the role may use', async () => {
    server.use(route('get', '/assets/audit', () => emptyPage));
    const person = userFor(role);
    const access = accessOf(person.permissions);
    const onNavigate = vi.fn();
    renderSignedIn('en', person, (request) => (
      <ConsoleShell
        user={person}
        request={request}
        can={access.can}
        access={access}
        active="profile"
        onNavigate={onNavigate}
        counts={{}}
        crumbs={[]}
        onChangePassword={vi.fn()}
        onSignOut={vi.fn()}
        onOpenBuilding={vi.fn()}
      >
        <p>page</p>
      </ConsoleShell>
    ));
    const nav = await screen.findByRole('navigation', { name: translate('en', 'admin.nav.sections') });
    for (const section of SECTIONS) {
      const label = translate('en', LABEL[section]);
      const item = within(nav).queryByRole('button', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
      if (access.inSidebar(section)) expect(item, `${role} should see ${section}`).toBeInTheDocument();
      else expect(item, `${role} should not see ${section}`).toBeNull();
    }
    const first = SECTIONS.find((section) => section !== 'profile' && access.inSidebar(section))!;
    within(nav)
      .getByRole('button', { name: new RegExp(`^${translate('en', LABEL[first])}`) })
      .click();
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(first));
  });
});
