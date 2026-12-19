'use client';
/**
 * /admin/assets: the asset console (DESIGN.md §9 to §12). The shell, the session, URL-driven sections and the map frame
 * live here; each page registers itself in PAGES. What a person may open comes from one helper (src/lib/access.ts):
 * the sidebar lists only those sections, and a direct URL to any other quietly goes to the person's home section (no
 * message). After sign-in each role lands on its own page (dashboard, buildings, review queue, cost or heritage work
 * list). The API enforces all of it again (403).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import styles from './shell.module.css';
import ConsoleShell, { type Crumb, type NavId } from './Shell';
import BuildingPanel from './buildings/BuildingPanel';
import type { Selection } from './register/RegisterPage';
import { BuildingsRegister, NetworksPage, RoadsRegister } from './register/registers';
import { recordTitle, type Building } from './buildings/fields';
import { API_BASE, accessFor, useConsoleSession, type Access, type Can, type ConsoleUser, type Request } from './session';
import { SECTIONS } from '@/lib/access';
import TowersPage from './telecom/TowersPage';
import OperatorsPage from './telecom/OperatorsPage';
import DashboardPage from './dashboard/DashboardPage';
import SignIn from './login/SignIn';
import PasswordUpdate from './login/PasswordUpdate';
import ChangeLogPage from './audit/ChangeLogPage';
import UsersPage from './users/UsersPage';
import RolesPage from './access/RolesPage';
import SecurityLogPage from './access/SecurityLogPage';
import SettingsPage from './access/SettingsPage';
import ReviewPage from './assessments/ReviewPage';
import SubmissionsPage from './assessments/SubmissionsPage';
import EditsPage from './edits/EditsPage';
import AssessmentSheet, { type AssessmentTarget } from './assessments/AssessmentSheet';
import { CostsPage, HeritagePage } from './worklists/Worklists';
import ReportsPage from './reports/ReportsPage';
import ProfilePage from './profile/ProfilePage';
import { Banner, Icon } from './ui';
import type { PaletteBuilding } from './CommandPalette';
import { useDocumentTitle, useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';

export type PageProps = {
  request: Request;
  user: ConsoleUser | null;
  /** True for anyone who manages accounts (kept for pages that only distinguish administrators). */
  admin: boolean;
  /** The signed-in user's permissions; the UI hides what they cannot do, the API refuses it again. */
  can: Can;
  /** Utility scope, towers and sections (src/lib/access.ts). */
  access: Access;
  /** Go to a section; params become the page's own query string (filters, sort, page). */
  navigate: (id: NavId, params?: Record<string, string>) => void;
  notify: (message: string) => void;
  selection: Selection;
  select: (selection: Selection) => void;
  /**
   * Open the 3D map in the console, flown to a building when its external ID is given; with `edit` (data editors) the
   * building's footprint or the road's line opens ready to edit.
   */
  openMap: (focus?: string, edit?: MapEdit) => void;
  /** Fetch an authenticated file from the API and save it (exports). */
  download: (path: string, filename: string) => Promise<void>;
  /** The signed-in user changed their own account; a new token arrives after a password change. */
  updateSession: (user: ConsoleUser, token?: string) => void;
  /** Start a damage assessment (field engineers); without a target the sheet asks for the building. */
  assess: (target?: AssessmentTarget) => void;
  /** Counts for the sidebar badges changed (an assessment was submitted or reviewed). */
  refreshCounts: () => void;
};
export type MapEdit = { entity: 'building' | 'road'; id: string };
type Summary = { buildings: number; roads: number; networks: number };
type TowerCounts = { total: number };
type Counts = { pending: number; mine: Record<'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED', number> };

/** The registered pages (the map is the framed 3D viewer below). */
const PAGES: Partial<Record<NavId, ComponentType<PageProps>>> = {
  dashboard: DashboardPage,
  buildings: BuildingsRegister,
  roads: RoadsRegister,
  networks: NetworksPage,
  towers: TowersPage,
  operators: OperatorsPage,
  review: ReviewPage,
  submissions: SubmissionsPage,
  edits: EditsPage,
  costs: CostsPage,
  heritage: HeritagePage,
  reports: ReportsPage,
  audit: ChangeLogPage,
  users: UsersPage,
  roles: RolesPage,
  security: SecurityLogPage,
  settings: SettingsPage,
  profile: ProfilePage,
};

export const SECTION_LABEL: Record<NavId, MessageKey> = {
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

const readSection = (): NavId | null => {
  const value = new URLSearchParams(window.location.search).get('section') as NavId | null;
  return value && SECTIONS.includes(value) ? value : null;
};

export default function AdminConsole() {
  const { t, language } = useI18n();
  const { token, user, ready, ended, request, signIn, signOut, refresh } = useConsoleSession();
  useDocumentTitle(ready && !token ? 'meta.loginTitle' : 'meta.adminTitle');
  const access = useMemo(() => accessFor(user), [user]);
  const can = access.can;
  const landing: NavId = access.home(user?.landing);
  const [requested, setRequested] = useState<NavId | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [assessing, setAssessing] = useState<AssessmentTarget | null | false>(false);
  /** Bumped when an assessment is saved, so the open page reloads its list. */
  const [dataVersion, setDataVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const [mapFocus, setMapFocus] = useState('');
  const [mapEdit, setMapEdit] = useState('');
  const [mapError, setMapError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const admin = can('users.manage');
  const section: NavId = requested ?? landing;

  useEffect(() => {
    const sync = () => {
      setRequested(readSection());
      const query = new URLSearchParams(window.location.search);
      setMapFocus(query.get('focus') ?? '');
      setMapEdit(query.get('edit') && query.get('id') ? `&edit=${encodeURIComponent(query.get('edit')!)}&id=${encodeURIComponent(query.get('id')!)}` : '');
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  const passwordBlocked = Boolean(user?.mustChangePassword);
  useEffect(() => {
    if (!token || passwordBlocked) return;
    request<Summary>('/assets/summary')
      .then(setSummary)
      .catch(() => setSummary(null));
  }, [request, token, passwordBlocked]);
  const [towers, setTowers] = useState<TowerCounts | null>(null);
  useEffect(() => {
    if (!token || passwordBlocked || !access.canSeeTowers) {
      setTowers(null);
      return;
    }
    request<TowerCounts>('/telecom/towers')
      .then(setTowers)
      .catch(() => setTowers(null));
  }, [access.canSeeTowers, request, token, passwordBlocked]);
  // A section the person cannot open (a typed or shared URL): go to their home section, without a message.
  const forbidden = Boolean(user?.permissions && requested && !access.canOpen(requested));
  useEffect(() => {
    if (!forbidden) return;
    const query = new URLSearchParams(window.location.search);
    query.set('section', landing);
    query.delete('focus');
    window.history.replaceState(null, '', `${window.location.pathname}?${query}`);
    setRequested(landing);
  }, [forbidden, landing]);
  const refreshCounts = useCallback(() => {
    if (!token || passwordBlocked || !(can('assessments.approve') || can('assessments.submit') || can('edits.submit'))) {
      setCounts(null);
      return;
    }
    request<Counts>('/assessments/counts')
      .then(setCounts)
      .catch(() => setCounts(null));
  }, [can, passwordBlocked, request, token]);
  useEffect(() => {
    refreshCounts();
  }, [refreshCounts]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const navigate = useCallback((id: NavId, params: Record<string, string> = {}) => {
    setRequested(id);
    setSelection(null);
    setMapFocus(params.focus ?? '');
    setMapEdit(params.edit && params.id ? `&edit=${encodeURIComponent(params.edit)}&id=${encodeURIComponent(params.id)}` : '');
    const query = new URLSearchParams(params);
    query.set('section', id);
    query.sort();
    window.history.pushState(null, '', `${window.location.pathname}?${query}`);
    window.scrollTo({ top: 0 });
  }, []);
  const openMap = useCallback(
    (focus?: string, edit?: MapEdit) => navigate('map', { ...(focus ? { focus } : {}), ...(edit ? { edit: edit.entity, id: edit.id } : {}) }),
    [navigate],
  );
  const download = useCallback(
    async (path: string, filename: string) => {
      const response = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null);
      if (!response?.ok) throw new Error(t(response?.status === 403 ? 'access.error.forbidden' : 'console.dashboard.exportError'));
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    },
    [t, token],
  );

  const openBuilding = useCallback(
    (building: PaletteBuilding) => {
      if (section !== 'buildings' && section !== 'map') navigate('buildings');
      setSelection({ building: building as Building, edit: false });
    },
    [navigate, section],
  );

  // The framed map asks the console to open a building (the same message the previous console handled).
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== 'ALEPPO_BUILDING_EDIT_REQUEST')
        return;
      const path =
        typeof event.data.buildingId === 'string' && event.data.buildingId
          ? `/assets/buildings/${encodeURIComponent(event.data.buildingId)}`
          : typeof event.data.externalId === 'string'
            ? `/assets/buildings/lookup?externalId=${encodeURIComponent(event.data.externalId)}`
            : '';
      if (!path) return;
      request<Building>(path)
        .then((building) => {
          setMapError('');
          setSelection({ building, edit: false });
        })
        .catch((reason) => setMapError(reason instanceof Error ? reason.message : t('admin.error.loadBuilding')));
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [request, t]);

  const updateSession = useCallback((nextUser: ConsoleUser, nextToken?: string) => signIn(nextToken ?? token, nextUser), [signIn, token]);
  // "Change password" in the account menu: the profile's Security section, with the cursor in its first field.
  const openSecurity = useCallback(() => {
    navigate('profile', { part: 'security' });
    window.setTimeout(() => {
      const field = document.getElementById('profile-current-password');
      field?.scrollIntoView({ block: 'center' });
      field?.focus({ preventScroll: true });
    }, 0);
  }, [navigate]);
  const assess = useCallback((target?: AssessmentTarget) => setAssessing(target ?? null), []);

  if (!ready) return null;
  if (!token)
    return (
      <SignIn
        ended={ended}
        onSignedIn={(nextToken, nextUser) => {
          signIn(nextToken, nextUser);
          setRequested(readSection());
        }}
      />
    );
  if (passwordBlocked)
    return (
      <PasswordUpdate
        user={user}
        request={request}
        onChanged={(nextUser, nextToken) => {
          signIn(nextToken, nextUser);
          void refresh();
        }}
        onSignOut={() => signOut()}
      />
    );
  if (!user?.permissions) return null; // the first /auth/me answer is still on its way

  const allowed = access.canOpen(section);
  const Page = allowed ? PAGES[section] : null;
  const props: PageProps = {
    request,
    user,
    admin,
    can,
    access,
    navigate,
    notify: setNotice,
    selection,
    select: setSelection,
    openMap,
    download,
    updateSession,
    assess,
    refreshCounts,
  };
  const crumbs: Crumb[] = [{ label: t('console.crumbs.root'), onClick: () => navigate(landing) }];
  crumbs.push({ label: t(SECTION_LABEL[section]), onClick: selection ? () => setSelection(null) : undefined });
  if (selection && (section === 'buildings' || section === 'map'))
    crumbs.push({ label: recordTitle(selection.building, language, t('map.info.unnamedBuilding')) });

  return (
    <>
      <ConsoleShell
        user={user}
        request={request}
        can={can}
        access={access}
        active={allowed ? section : landing}
        onNavigate={(id) => navigate(id)}
        counts={{
          buildings: summary?.buildings,
          roads: summary?.roads,
          networks: summary?.networks,
          towers: towers?.total,
          review: counts?.pending,
          submissions: counts?.mine.REJECTED,
          edits: counts?.mine.REJECTED,
        }}
        crumbs={crumbs}
        onChangePassword={openSecurity}
        onSignOut={() => signOut()}
        onOpenBuilding={openBuilding}
      >
        {!allowed ? null : section === 'map' ? (
          <div className={styles.mapSection}>
            <iframe
              ref={frame}
              src={mapFocus ? `/aleppo-3d?focus=${encodeURIComponent(mapFocus)}${mapEdit}` : '/aleppo-3d'}
              title={t('admin.mapFrame')}
              allowFullScreen
            />
            {mapError && (
              <div className={styles.mapError}>
                <Banner tone="danger" onDismiss={() => setMapError('')}>
                  {mapError}
                </Banner>
              </div>
            )}
            {selection && (
              <BuildingPanel
                key={`${selection.building.id}-map`}
                building={selection.building}
                request={request}
                can={can}
                docked={false}
                startInEdit={selection.edit}
                onAssess={assess}
                onEditShape={(building) => {
                  // The map is already open: it starts editing this footprint.
                  setSelection(null);
                  frame.current?.contentWindow?.postMessage(
                    { type: 'ALEPPO_MAP_EDIT_SHAPE', entity: 'building', id: building.id, externalId: building.externalId ?? null },
                    window.location.origin,
                  );
                }}
                onClose={() => setSelection(null)}
                onSaved={(_, message) => {
                  setNotice(message);
                  frame.current?.contentWindow?.location.reload();
                }}
                onRemoved={(_, message) => {
                  setNotice(message);
                  setSelection(null);
                }}
              />
            )}
          </div>
        ) : Page ? (
          <Page key={`${section}-${dataVersion}`} {...props} />
        ) : null}
      </ConsoleShell>

      {assessing !== false && (
        <AssessmentSheet
          target={assessing}
          request={request}
          onClose={() => setAssessing(false)}
          onSaved={(message) => {
            setAssessing(false);
            setNotice(message);
            refreshCounts();
            setDataVersion((value) => value + 1);
          }}
        />
      )}

      {notice && (
        <div className={styles.toast} role="status">
          <Icon name="check" />
          {notice}
        </div>
      )}
    </>
  );
}
