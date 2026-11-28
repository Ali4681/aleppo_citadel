'use client';
/**
 * /admin/assets: the asset console (DESIGN.md §9 to §12). The shell, the session, URL-driven sections and the map frame
 * live here; each page registers itself in PAGES. A section opens only with its permission (SECTION_ACCESS): the
 * sidebar lists only those, and a direct URL to any other shows the no-access page. After sign-in each role lands
 * on its own page (dashboard, buildings, review queue, cost or heritage work list). The API enforces all of it again.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import styles from './shell.module.css';
import ConsoleShell, { type Crumb, type NavId } from './Shell';
import BuildingPanel from './buildings/BuildingPanel';
import type { Selection } from './register/RegisterPage';
import { BuildingsRegister, NetworksPage, RoadsRegister } from './register/registers';
import { recordTitle, type Building } from './buildings/fields';
import { API_BASE, permissionsOf, useConsoleSession, type Can, type ConsoleUser, type Permission, type Request } from './session';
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
import AssessmentSheet, { type AssessmentTarget } from './assessments/AssessmentSheet';
import { CostsPage, HeritagePage } from './worklists/Worklists';
import ReportsPage from './reports/ReportsPage';
import NoAccess from './access/NoAccess';
import ProfilePage from './profile/ProfilePage';
import { Banner, Icon } from './ui';
import type { PaletteBuilding } from './CommandPalette';
import { useDocumentTitle, useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';

export type PageProps = {
  request: Request; user: ConsoleUser | null;
  /** True for anyone who manages accounts (kept for pages that only distinguish administrators). */
  admin: boolean;
  /** The signed-in user's permissions; the UI hides what they cannot do, the API refuses it again. */
  can: Can;
  /** Go to a section; params become the page's own query string (filters, sort, page). */
  navigate: (id: NavId, params?: Record<string, string>) => void;
  notify: (message: string) => void;
  selection: Selection; select: (selection: Selection) => void;
  /** Open the 3D map in the console, flown to a building when its external ID is given. */
  openMap: (focus?: string) => void;
  /** Fetch an authenticated file from the API and save it (exports). */
  download: (path: string, filename: string) => Promise<void>;
  /** The signed-in user changed their own account; a new token arrives after a password change. */
  updateSession: (user: ConsoleUser, token?: string) => void;
  /** Start a damage assessment (field engineers); without a target the sheet asks for the building. */
  assess: (target?: AssessmentTarget) => void;
  /** Counts for the sidebar badges changed (an assessment was submitted or reviewed). */
  refreshCounts: () => void;
};
type Summary = { buildings: number; roads: number; networks: number };
type Counts = { pending: number; mine: Record<'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED', number> };

/** The registered pages (the map is the framed 3D viewer below). */
const PAGES: Partial<Record<NavId, ComponentType<PageProps>>> = {
  dashboard: DashboardPage, buildings: BuildingsRegister, roads: RoadsRegister, networks: NetworksPage, review: ReviewPage, submissions: SubmissionsPage,
  costs: CostsPage, heritage: HeritagePage, reports: ReportsPage, audit: ChangeLogPage, users: UsersPage, roles: RolesPage, security: SecurityLogPage, settings: SettingsPage, profile: ProfilePage,
};

export const SECTION_LABEL: Record<NavId, MessageKey> = {
  dashboard: 'console.nav.dashboard', map: 'console.nav.map3d', buildings: 'admin.section.buildings', roads: 'console.nav.roads', networks: 'console.nav.networks',
  review: 'access.nav.review', submissions: 'access.nav.submissions', costs: 'access.nav.costs', heritage: 'access.nav.heritage', reports: 'access.nav.reports',
  audit: 'admin.section.audit', users: 'admin.section.users', roles: 'access.nav.roles', security: 'access.nav.security', settings: 'access.nav.settings', profile: 'console.profile.title',
};

/** Who may open each section: any one of the listed permissions (profile: everyone). */
export const SECTION_ACCESS: Record<NavId, Permission[]> = {
  dashboard: ['dashboard.view'], map: ['map.view'], buildings: ['buildings.view'], roads: ['roads.view'], networks: ['networks.view'],
  review: ['assessments.approve'], submissions: ['assessments.submit'], costs: ['costs.edit'], heritage: ['heritage.edit'], reports: ['export', 'export.costs'],
  audit: ['audit.view', 'audit.view_own'], users: ['users.manage'], roles: ['roles.manage'], security: ['security.view'], settings: ['settings.manage'], profile: [],
};
export const canOpen = (can: Can, id: NavId) => !SECTION_ACCESS[id].length || SECTION_ACCESS[id].some((permission) => can(permission));
/**
 * Work lists made for one job: "My submissions" for people who send changes for review, cost and heritage lists for
 * people who may change only those fields. Someone who edits every field (an administrator) works in the registers.
 */
export const inSidebar = (can: Can, id: NavId) => canOpen(can, id) && !((id === 'submissions' || id === 'costs' || id === 'heritage') && can('buildings.edit'));

const SECTIONS = Object.keys(SECTION_LABEL) as NavId[];
const LANDINGS: Record<string, NavId> = { dashboard: 'dashboard', buildings: 'buildings', review: 'review', costs: 'costs', heritage: 'heritage', map: 'map' };
const readSection = (): NavId | null => { const value = new URLSearchParams(window.location.search).get('section') as NavId | null; return value && SECTIONS.includes(value) ? value : null; };

export default function AdminConsole() {
  const { t, language } = useI18n();
  const { token, user, ready, ended, request, signIn, signOut, refresh } = useConsoleSession();
  useDocumentTitle(ready && !token ? 'meta.loginTitle' : 'meta.adminTitle');
  const can = useMemo(() => permissionsOf(user), [user]);
  const landing: NavId = LANDINGS[user?.landing ?? ''] ?? 'dashboard';
  const [requested, setRequested] = useState<NavId | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [assessing, setAssessing] = useState<AssessmentTarget | null | false>(false);
  /** Bumped when an assessment is saved, so the open page reloads its list. */
  const [dataVersion, setDataVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const [mapFocus, setMapFocus] = useState('');
  const [mapError, setMapError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const admin = can('users.manage');
  const section: NavId = requested ?? landing;

  useEffect(() => {
    const sync = () => { setRequested(readSection()); setMapFocus(new URLSearchParams(window.location.search).get('focus') ?? ''); };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  const passwordBlocked = Boolean(user?.mustChangePassword);
  useEffect(() => { if (!token || passwordBlocked) return; request<Summary>('/assets/summary').then(setSummary).catch(() => setSummary(null)); }, [request, token, passwordBlocked]);
  const refreshCounts = useCallback(() => {
    if (!token || passwordBlocked || !(can('assessments.approve') || can('assessments.submit'))) { setCounts(null); return; }
    request<Counts>('/assessments/counts').then(setCounts).catch(() => setCounts(null));
  }, [can, passwordBlocked, request, token]);
  useEffect(() => { refreshCounts(); }, [refreshCounts]);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 3500); return () => window.clearTimeout(timer); }, [notice]);

  const navigate = useCallback((id: NavId, params: Record<string, string> = {}) => {
    setRequested(id); setSelection(null); setMapFocus(params.focus ?? '');
    const query = new URLSearchParams(params); query.set('section', id);
    query.sort();
    window.history.pushState(null, '', `${window.location.pathname}?${query}`);
    window.scrollTo({ top: 0 });
  }, []);
  const openMap = useCallback((focus?: string) => navigate('map', focus ? { focus } : {}), [navigate]);
  const download = useCallback(async (path: string, filename: string) => {
    const response = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null);
    if (!response?.ok) throw new Error(t(response?.status === 403 ? 'access.error.forbidden' : 'console.dashboard.exportError'));
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, [t, token]);

  const openBuilding = useCallback((building: PaletteBuilding) => {
    if (section !== 'buildings' && section !== 'map') navigate('buildings');
    setSelection({ building: building as Building, edit: false });
  }, [navigate, section]);

  // The framed map asks the console to open a building (the same message the previous console handled).
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== 'ALEPPO_BUILDING_EDIT_REQUEST') return;
      const path = typeof event.data.buildingId === 'string' && event.data.buildingId ? `/assets/buildings/${encodeURIComponent(event.data.buildingId)}` : typeof event.data.externalId === 'string' ? `/assets/buildings/lookup?externalId=${encodeURIComponent(event.data.externalId)}` : '';
      if (!path) return;
      request<Building>(path).then((building) => { setMapError(''); setSelection({ building, edit: false }); }).catch((reason) => setMapError(reason instanceof Error ? reason.message : t('admin.error.loadBuilding')));
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [request, t]);

  const updateSession = useCallback((nextUser: ConsoleUser, nextToken?: string) => signIn(nextToken ?? token, nextUser), [signIn, token]);
  // "Change password" in the account menu: the profile's Security section, with the cursor in its first field.
  const openSecurity = useCallback(() => {
    navigate('profile', { part: 'security' });
    window.setTimeout(() => { const field = document.getElementById('profile-current-password'); field?.scrollIntoView({ block: 'center' }); field?.focus({ preventScroll: true }); }, 0);
  }, [navigate]);
  const assess = useCallback((target?: AssessmentTarget) => setAssessing(target ?? null), []);

  if (!ready) return null;
  if (!token) return <SignIn ended={ended} onSignedIn={(nextToken, nextUser) => { signIn(nextToken, nextUser); setRequested(readSection()); }} />;
  if (passwordBlocked) return <PasswordUpdate user={user} request={request} onChanged={(nextUser, nextToken) => { signIn(nextToken, nextUser); void refresh(); }} onSignOut={() => signOut()} />;
  if (!user?.permissions) return null; // the first /auth/me answer is still on its way

  const allowed = canOpen(can, section);
  const Page = allowed ? PAGES[section] : null;
  const props: PageProps = { request, user, admin, can, navigate, notify: setNotice, selection, select: setSelection, openMap, download, updateSession, assess, refreshCounts };
  const crumbs: Crumb[] = [{ label: t('console.crumbs.root'), onClick: () => navigate(landing) }];
  crumbs.push({ label: t(SECTION_LABEL[section]), onClick: selection ? () => setSelection(null) : undefined });
  if (selection && (section === 'buildings' || section === 'map')) crumbs.push({ label: recordTitle(selection.building, language, t('map.info.unnamedBuilding')) });

  return <>
    <ConsoleShell user={user} request={request} can={can} active={section} onNavigate={(id) => navigate(id)}
      counts={{ buildings: summary?.buildings, roads: summary?.roads, networks: summary?.networks, review: counts?.pending, submissions: counts?.mine.REJECTED }}
      crumbs={crumbs} onChangePassword={openSecurity} onSignOut={() => signOut()} onOpenBuilding={openBuilding}>
      {!allowed ? <NoAccess section={t(SECTION_LABEL[section])} onHome={() => navigate(landing)} />
        : section === 'map' ? <div className={styles.mapSection}>
          <iframe ref={frame} src={mapFocus ? `/aleppo-3d?focus=${encodeURIComponent(mapFocus)}` : '/aleppo-3d'} title={t('admin.mapFrame')} allowFullScreen />
          {mapError && <div className={styles.mapError}><Banner tone="danger" onDismiss={() => setMapError('')}>{mapError}</Banner></div>}
          {selection && <BuildingPanel key={`${selection.building.id}-map`} building={selection.building} request={request} can={can} docked={false} startInEdit={selection.edit} onAssess={assess}
            onClose={() => setSelection(null)} onSaved={(_, message) => { setNotice(message); frame.current?.contentWindow?.location.reload(); }} onRemoved={(_, message) => { setNotice(message); setSelection(null); }} />}
        </div> : Page ? <Page key={`${section}-${dataVersion}`} {...props} /> : null}
    </ConsoleShell>

    {assessing !== false && <AssessmentSheet target={assessing} request={request} onClose={() => setAssessing(false)}
      onSaved={(message) => { setAssessing(false); setNotice(message); refreshCounts(); setDataVersion((value) => value + 1); }} />}

    {notice && <div className={styles.toast} role="status"><Icon name="check" />{notice}</div>}
  </>;
}
