'use client';
/**
 * Console shell (DESIGN.md §9 navbar, §10 sidebar): a sticky 56px top bar, a 260/64px sidebar with collapsible groups
 * that becomes an off-canvas drawer below 1280px, the account menu, recent changes and the command palette.
 * Layout never animates: the sidebar column snaps and the sidebar reveals itself with clip-path (§7).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './shell.module.css';
import { Badge, Count, Icon, IconButton, Shortcut, cx, useDismiss, useFocusTrap, type Tone } from './ui';
import { useStoredState } from './storage';
import { displayName, initials, roleNames, type Access, type Can, type ConsoleUser, type Request } from './session';
import type { NavId } from '@/lib/access';
import CommandPalette, { type PaletteBuilding } from './CommandPalette';
import PreferenceControls from '@/ui/PreferenceControls';
import type { ViewerIconName } from '@/lib/map/viewer-icons';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { formatDateTime, formatNumber } from '@/i18n/format';

export type { NavId };
export type Crumb = { label: string; onClick?: () => void };
type NavItem = { id: NavId; label: MessageKey; icon: ViewerIconName; count?: number; href?: string; attention?: boolean };
type NavGroup = { id: 'overview' | 'map' | 'data' | 'work' | 'reports' | 'admin' | 'account'; label: MessageKey; items: NavItem[] };
type Counts = { buildings?: number; roads?: number; networks?: number; towers?: number; review?: number; submissions?: number; edits?: number };
type AuditEntry = {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actor?: string | null;
  actorName?: string | null;
  building?: { name?: string | null; nameAr?: string | null; externalId?: string | null } | null;
  road?: { name?: string | null; nameAr?: string | null } | null;
};

const WIDE = '(min-width: 1280px)';
const SIDEBAR_KEY = 'console.sidebar';
const SEEN_KEY = 'console.changes.seen';
const entityLabel: Record<string, MessageKey> = {
  building: 'admin.section.buildings',
  road: 'admin.section.roads',
  network: 'admin.section.networks',
  networkNode: 'admin.section.network-nodes',
  networkSegment: 'admin.section.network-segments',
  tower: 'telecom.towers.one',
  operator: 'telecom.operators.one',
  coverage_settings: 'telecom.settings.title',
};
const actionTone = (action: string): Tone => (action === 'DELETE' ? 'danger' : action === 'CREATE' ? 'success' : action === 'RESTORE' ? 'info' : 'neutral');

function useMedia(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = matchMedia(query);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [query]);
  return matches;
}

/** Avatar with the person's initials; the visible name sits next to it, so the circle is hidden from assistive tech. */
function Avatar({ user, size = 'md' }: { user: ConsoleUser | null; size?: 'md' | 'lg' }) {
  return (
    <span className={cx(styles.avatar, size === 'lg' && styles.avatarLarge)} aria-hidden="true">
      {initials(user) || '·'}
    </span>
  );
}

/** The account menu: the profile (name, e-mail, role) at the top, then change password and sign out. */
function AccountMenu({
  user,
  open,
  onClose,
  onProfile,
  onChangePassword,
  onSignOut,
  placement,
  panelRef,
  triggerRef,
}: {
  user: ConsoleUser | null;
  open: boolean;
  onClose: () => void;
  onProfile: () => void;
  onChangePassword: () => void;
  onSignOut: () => void;
  placement: 'below' | 'above';
  panelRef: React.RefObject<HTMLDivElement | null>;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const { t, language } = useI18n();
  useDismiss(open, onClose, panelRef, triggerRef);
  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
  }, [open, panelRef]);
  if (!open) return null;
  return (
    <div
      ref={panelRef}
      className={cx(styles.menu, placement === 'above' ? styles.menuAbove : styles.menuBelow)}
      role="menu"
      aria-label={t('console.account.label')}
    >
      <div className={styles.profile}>
        <Avatar user={user} size="lg" />
        <div>
          <strong>{displayName(user)}</strong>
          <span dir="ltr" className={styles.email}>
            {user?.email}
          </span>
          <Badge>{roleNames(user?.roles, language)}</Badge>
        </div>
      </div>
      <div className={styles.menuDivider} role="separator" />
      <button
        type="button"
        role="menuitem"
        className={styles.menuItem}
        onClick={() => {
          onClose();
          onProfile();
        }}
      >
        <Icon name="users" />
        {t('console.profile.title')}
      </button>
      <button
        type="button"
        role="menuitem"
        className={styles.menuItem}
        onClick={() => {
          onClose();
          onChangePassword();
        }}
      >
        <Icon name="lock" />
        {t('admin.password.change')}
      </button>
      <button
        type="button"
        role="menuitem"
        className={styles.menuItem}
        onClick={() => {
          onClose();
          onSignOut();
        }}
      >
        <Icon name="logout" mirror />
        {t('admin.nav.logout')}
      </button>
    </div>
  );
}

/** Recent changes: the latest five change-log entries. The dot marks entries newer than the last time you looked. */
function RecentChanges({ request, onOpenLog }: { request: Request; onOpenLog: () => void }) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [unread, setUnread] = useState(false);
  const panel = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, panel, trigger);
  const load = useCallback(
    () =>
      request<{ data: AuditEntry[] }>('/assets/audit?page=1&limit=5')
        .then((result) => {
          setEntries(result.data);
          setFailed(false);
          const seen = Number(localStorage.getItem(SEEN_KEY) || 0);
          setUnread(Boolean(result.data[0] && Date.parse(result.data[0].createdAt) > seen));
        })
        .catch((reason: Error & { status?: number }) => {
          if (reason.status === 403) setEntries([]);
          setFailed(reason.status !== 403);
        }),
    [request],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      void load();
      if (entries?.[0]) {
        localStorage.setItem(SEEN_KEY, String(Date.parse(entries[0].createdAt)));
        setUnread(false);
      }
    }
  };
  const recordName = (entry: AuditEntry) => {
    const record = entry.building ?? entry.road;
    const name = record ? (language === 'en' ? record.name || record.nameAr : record.nameAr || record.name) : null;
    return (
      name ||
      ('externalId' in (record ?? {}) && (record as { externalId?: string | null }).externalId) ||
      t(entityLabel[entry.entityType] ?? 'admin.section.buildings')
    );
  };
  return (
    <div className={styles.popoverHost}>
      <IconButton
        icon="bell"
        label={t('console.recent.label')}
        onClick={toggle}
        expanded={open}
        controls="console-recent"
        haspopup="dialog"
        buttonRef={trigger}
        badge={unread}
        side="bottom-end"
      />
      {open && (
        <div ref={panel} id="console-recent" className={cx(styles.popover, styles.menuBelow)} role="dialog" aria-label={t('console.recent.label')}>
          <div className={styles.popoverHead}>
            <strong>{t('console.recent.title')}</strong>
          </div>
          {failed && <p className={styles.popoverEmpty}>{t('console.recent.error')}</p>}
          {!failed && entries && !entries.length && <p className={styles.popoverEmpty}>{t('console.recent.empty')}</p>}
          {!failed && !entries && <p className={styles.popoverEmpty}>{t('console.loading')}</p>}
          {!failed && entries && entries.length > 0 && (
            <ul className={styles.recentList}>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <Badge tone={actionTone(entry.action)}>{dataLabel('admin.enum', entry.action)}</Badge>
                  <div>
                    <strong>{recordName(entry)}</strong>
                    <span>{entry.actorName || entry.actor || t('console.recent.system')}</span>
                  </div>
                  <time dateTime={entry.createdAt} className={styles.time}>
                    {formatDateTime(entry.createdAt)}
                  </time>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.popoverFoot}>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => {
                setOpen(false);
                onOpenLog();
              }}
            >
              {t('console.recent.openLog')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ConsoleShell({
  user,
  request,
  can,
  access,
  active,
  onNavigate,
  counts,
  crumbs,
  onChangePassword,
  onSignOut,
  onOpenBuilding,
  children,
}: {
  user: ConsoleUser | null;
  request: Request;
  can: Can;
  access: Access;
  active: NavId;
  onNavigate: (id: NavId) => void;
  counts: Counts;
  crumbs: Crumb[];
  onChangePassword: () => void;
  onSignOut: () => void;
  onOpenBuilding: (building: PaletteBuilding) => void;
  children: ReactNode;
}) {
  const { t, language } = useI18n();
  const wide = useMedia(WIDE);
  const readsLog = can('audit.view') || can('audit.view_own');
  const narrow = useMedia('(max-width: 767.98px)');
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState<'navbar' | 'sidebar' | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [groupsOpen, setGroupsOpen] = useStoredState<Record<string, boolean>>('console.sidebar.groups', { overview: true, map: true, data: true, admin: true });
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null),
    toggleButton = useRef<HTMLButtonElement>(null);
  const accountPanel = useRef<HTMLDivElement>(null),
    accountTrigger = useRef<HTMLButtonElement>(null);
  const cardPanel = useRef<HTMLDivElement>(null),
    cardTrigger = useRef<HTMLButtonElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const drawerMode = !wide;

  useEffect(() => {
    setCollapsed(document.documentElement.dataset.sidebar === 'collapsed');
  }, []);
  useEffect(() => {
    if (wide) setDrawerOpen(false);
  }, [wide]);
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setScrolled(window.scrollY > 0));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  /** Collapse or expand (wide), or open/close the drawer (below 1280px). The width snaps; clip-path does the motion. */
  const toggleSidebar = useCallback(() => {
    if (!matchMedia(WIDE).matches) {
      setDrawerOpen((open) => !open);
      return;
    }
    const element = sidebar.current,
      root = document.documentElement;
    const next = root.dataset.sidebar !== 'collapsed';
    if (element && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      element.dataset.anim = next ? 'collapse' : 'expand';
      const done = () => {
        if (element.dataset.anim) delete element.dataset.anim;
      };
      element.addEventListener(
        'animationend',
        (event) => {
          if (event.target === element) done();
        },
        { once: true },
      );
      window.setTimeout(done, 400);
    }
    if (next) root.dataset.sidebar = 'collapsed';
    else delete root.dataset.sidebar;
    try {
      localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
    } catch {
      /* storage disabled */
    }
    setCollapsed(next);
  }, []);

  // Global shortcuts: Ctrl/⌘+K opens the palette, Ctrl/⌘+B toggles the sidebar.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.code === 'KeyK') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
      if (event.code === 'KeyB' && !(event.target as HTMLElement)?.closest('[contenteditable=true]')) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [toggleSidebar]);

  // Drawer: focus the current item, trap Tab, close on Escape, return focus to the button that opened it.
  useFocusTrap(drawerMode && drawerOpen, sidebar);
  useEffect(() => {
    if (!drawerMode || !drawerOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    window.requestAnimationFrame(() =>
      (sidebar.current?.querySelector<HTMLElement>('[aria-current=page]') ?? sidebar.current?.querySelector<HTMLElement>('a,button'))?.focus(),
    );
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !accountOpen) setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      (opener && document.contains(opener) ? opener : (menuButton.current ?? toggleButton.current))?.focus();
    };
  }, [accountOpen, drawerMode, drawerOpen]);

  // Swipe the drawer toward its edge to close it.
  const swipe = useRef<{ x: number; y: number; dx: number } | null>(null);
  const onPointerDown = (event: React.PointerEvent) => {
    if (drawerMode && drawerOpen && event.pointerType !== 'mouse') swipe.current = { x: event.clientX, y: event.clientY, dx: 0 };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const start = swipe.current;
    if (!start || !sidebar.current) return;
    const rtl = document.documentElement.dir === 'rtl';
    const dx = (event.clientX - start.x) * (rtl ? 1 : -1);
    if (Math.abs(event.clientY - start.y) > Math.abs(dx) && start.dx === 0) {
      swipe.current = null;
      return;
    }
    start.dx = Math.max(0, dx);
    sidebar.current.style.transform = `translateX(${(rtl ? 1 : -1) * start.dx}px)`;
  };
  const onPointerUp = () => {
    const start = swipe.current;
    swipe.current = null;
    if (sidebar.current) sidebar.current.style.transform = '';
    if (start && start.dx >= 56) setDrawerOpen(false);
  };

  const go = (id: NavId) => {
    setDrawerOpen(false);
    onNavigate(id);
  };
  const n = (value?: number) => (value == null ? undefined : formatNumber(value, { maximumFractionDigits: 0 }));
  const groups: NavGroup[] = [
    { id: 'overview', label: 'console.nav.groupOverview', items: [{ id: 'dashboard', label: 'console.nav.dashboard', icon: 'overview' }] },
    { id: 'map', label: 'console.nav.groupMap', items: [{ id: 'map', label: 'console.nav.map3d', icon: 'map' }] },
    {
      id: 'data',
      label: 'console.nav.groupData',
      items: [
        { id: 'buildings', label: 'admin.section.buildings', icon: 'building', count: counts.buildings },
        { id: 'roads', label: 'console.nav.roads', icon: 'road', count: counts.roads },
        { id: 'networks', label: 'console.nav.networks', icon: 'network', count: counts.networks },
        { id: 'towers', label: 'telecom.nav.towers', icon: 'tower', count: counts.towers },
        { id: 'operators', label: 'telecom.nav.operators', icon: 'shield' },
      ],
    },
    {
      id: 'work',
      label: 'access.nav.groupWork',
      items: [
        { id: 'review', label: 'access.nav.review', icon: 'check', count: counts.review, attention: Boolean(counts.review) },
        { id: 'submissions', label: 'access.nav.submissions', icon: 'edit', count: counts.submissions || undefined, attention: Boolean(counts.submissions) },
        { id: 'edits', label: 'edits.nav', icon: 'edit', count: counts.edits || undefined, attention: Boolean(counts.edits) },
        { id: 'costs', label: 'access.nav.costs', icon: 'building' },
        { id: 'heritage', label: 'access.nav.heritage', icon: 'castle' },
      ],
    },
    {
      id: 'reports',
      label: 'access.nav.groupReports',
      items: [
        { id: 'reports', label: 'access.nav.reports', icon: 'download' },
        { id: 'audit', label: 'admin.section.audit', icon: 'history' },
      ],
    },
    {
      id: 'admin',
      label: 'console.nav.groupAdmin',
      items: [
        { id: 'users', label: 'admin.section.users', icon: 'users' },
        { id: 'roles', label: 'access.nav.roles', icon: 'lock' },
        { id: 'security', label: 'access.nav.security', icon: 'alert' },
        { id: 'settings', label: 'access.nav.settings', icon: 'settings' },
      ],
    },
    { id: 'account', label: 'access.nav.groupAccount', items: [{ id: 'profile', label: 'console.profile.title', icon: 'users' }] },
  ];

  // Collapsed rail tooltips are drawn outside the scrolling nav, so they are positioned in the viewport.
  const [railTip, setRailTip] = useState<{ text: string; top: number; inline: number } | null>(null);
  const tipTimer = useRef(0),
    tipWarm = useRef(0);
  const showTip = (event: React.SyntheticEvent<HTMLElement>, text: string, immediate: boolean) => {
    if (!collapsed || drawerMode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    const place = () => {
      setRailTip({ text, top: rect.top + rect.height / 2, inline: rtl ? window.innerWidth - rect.left + 8 : rect.right + 8 });
      window.clearTimeout(tipWarm.current);
      tipWarm.current = -1;
    };
    window.clearTimeout(tipTimer.current);
    if (immediate || tipWarm.current === -1) place();
    else tipTimer.current = window.setTimeout(place, 800);
  };
  const hideTip = () => {
    window.clearTimeout(tipTimer.current);
    setRailTip(null);
    if (tipWarm.current === -1)
      tipWarm.current = window.setTimeout(() => {
        tipWarm.current = 0;
      }, 300);
  };

  const navItem = (item: NavItem) => {
    const current = item.id === active;
    const label = t(item.label);
    const tipHandlers = {
      onPointerEnter: (event: React.PointerEvent<HTMLElement>) => showTip(event, label, false),
      onPointerLeave: hideTip,
      onFocus: (event: React.FocusEvent<HTMLElement>) => {
        if ((event.target as HTMLElement).matches(':focus-visible')) showTip(event, label, true);
      },
      onBlur: hideTip,
    };
    const content = (
      <>
        <Icon name={item.icon} />
        <span className={styles.navLabel}>{label}</span>
        {item.count != null && (
          <span className={styles.navCount}>
            <Count value={n(item.count)!} active={current || item.attention} />
          </span>
        )}
        {item.href && <Icon name="external" className={styles.navExternal} />}
      </>
    );
    return (
      <li key={item.id}>
        {item.href ? (
          <a className={styles.navItem} href={item.href} {...tipHandlers}>
            {content}
          </a>
        ) : (
          <button
            type="button"
            className={styles.navItem}
            data-section={item.id}
            aria-current={current ? 'page' : undefined}
            onClick={() => go(item.id)}
            {...tipHandlers}
          >
            {content}
          </button>
        )}
      </li>
    );
  };

  const breadcrumbs = (
    <nav className={styles.crumbs} aria-label={t('console.crumbs.label')}>
      <ol>
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${index}-${crumb.label}`} className={cx(last && styles.crumbCurrent, !last && index > 0 && styles.crumbMiddle)}>
              {!last && crumb.onClick ? (
                <button type="button" onClick={crumb.onClick}>
                  {crumb.label}
                </button>
              ) : (
                <span aria-current={last ? 'page' : undefined}>{crumb.label}</span>
              )}
              {!last && (
                <span className={styles.crumbSep} aria-hidden="true">
                  /
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );

  return (
    <div className={styles.shell} data-drawer={drawerMode ? (drawerOpen ? 'open' : 'closed') : undefined}>
      <a className={styles.skip} href="#console-main">
        {t('admin.skipToContent')}
      </a>

      <header className={styles.navbar} data-scrolled={scrolled ? 'true' : undefined}>
        <div className={styles.navStart}>
          <IconButton
            icon="sidebar"
            label={t(drawerMode ? 'console.sidebar.open' : collapsed ? 'console.sidebar.expand' : 'console.sidebar.collapse')}
            shortcut="B"
            onClick={toggleSidebar}
            expanded={drawerMode ? drawerOpen : !collapsed}
            controls="console-sidebar"
            className={styles.sidebarToggle}
            buttonRef={toggleButton}
            side="bottom-start"
          />
          <a className={styles.logo} href="/admin/assets">
            <span className={styles.brandMark} aria-hidden="true">
              {t('brand.mark')}
            </span>
            <span className={styles.brandName}>{t('brand.name')}</span>
          </a>
          {!narrow && breadcrumbs}
        </div>
        <div className={styles.navCenter}>
          <button
            ref={searchTrigger}
            type="button"
            className={styles.searchTrigger}
            onClick={() => setPaletteOpen(true)}
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+K Meta+K"
          >
            <Icon name="search" />
            <span>{t('console.search.trigger')}</span>
            <Shortcut keys="K" />
          </button>
        </div>
        <div className={styles.navEnd}>
          <IconButton
            icon="search"
            label={t('console.search.open')}
            onClick={() => setPaletteOpen(true)}
            shortcut="K"
            className={styles.searchIcon}
            haspopup="dialog"
            side="bottom-end"
          />
          <div className={styles.navWideOnly}>
            {readsLog && <RecentChanges request={request} onOpenLog={() => go('audit')} />}
            <PreferenceControls className={styles.navPrefs} />
            <div className={styles.popoverHost}>
              <button
                ref={accountTrigger}
                type="button"
                className={styles.avatarButton}
                aria-haspopup="menu"
                aria-expanded={accountOpen === 'navbar'}
                onClick={() => setAccountOpen((open) => (open === 'navbar' ? null : 'navbar'))}
              >
                <Avatar user={user} />
                <span className={styles.srOnly}>{t('console.account.open', { name: displayName(user) })}</span>
              </button>
              <AccountMenu
                user={user}
                open={accountOpen === 'navbar'}
                onClose={() => setAccountOpen(null)}
                onProfile={() => go('profile')}
                onChangePassword={onChangePassword}
                onSignOut={onSignOut}
                placement="below"
                panelRef={accountPanel}
                triggerRef={accountTrigger}
              />
            </div>
          </div>
          <IconButton
            icon={drawerOpen ? 'close' : 'menu'}
            label={t(drawerOpen ? 'console.sidebar.close' : 'admin.menu')}
            onClick={() => setDrawerOpen((open) => !open)}
            expanded={drawerOpen}
            controls="console-sidebar"
            className={styles.menuButton}
            buttonRef={menuButton}
            side="bottom-end"
          />
        </div>
      </header>

      {drawerMode && drawerOpen && <div className={styles.scrim} role="presentation" onClick={() => setDrawerOpen(false)} />}

      <aside
        ref={sidebar}
        id="console-sidebar"
        className={styles.sidebar}
        aria-label={t('admin.nav.label')}
        role={drawerMode ? 'dialog' : undefined}
        aria-modal={drawerMode && drawerOpen ? true : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className={styles.drawerHead}>
          <span className={styles.logo}>
            <span className={styles.brandMark} aria-hidden="true">
              {t('brand.mark')}
            </span>
            <span className={styles.brandName}>{t('brand.name')}</span>
          </span>
          <IconButton icon="close" label={t('console.sidebar.close')} onClick={() => setDrawerOpen(false)} side="bottom-end" />
        </div>
        {!drawerMode && (
          <button
            type="button"
            className={styles.edgeHandle}
            onClick={toggleSidebar}
            aria-label={t(collapsed ? 'console.sidebar.expand' : 'console.sidebar.collapse')}
            aria-expanded={!collapsed}
            aria-controls="console-sidebar"
            onPointerEnter={(event) => showTip(event, t(collapsed ? 'console.sidebar.expand' : 'console.sidebar.collapse'), false)}
            onPointerLeave={hideTip}
          >
            <Icon name={collapsed ? 'chevronLeft' : 'chevronRight'} mirror />
          </button>
        )}
        <nav className={styles.sideNav} aria-label={t('admin.nav.sections')}>
          {groups.map((group) => {
            const items = group.items.filter((item) => access.inSidebar(item.id));
            if (!items.length) return null;
            const open = groupsOpen[group.id] !== false;
            return (
              <div key={group.id} className={styles.group} data-open={open ? 'true' : 'false'}>
                <button
                  type="button"
                  className={styles.groupHead}
                  aria-expanded={open}
                  aria-controls={`nav-group-${group.id}`}
                  onClick={() => setGroupsOpen((state) => ({ ...state, [group.id]: !open }))}
                >
                  <span>{t(group.label)}</span>
                  <Icon name="chevronDown" className={styles.groupChevron} />
                </button>
                <ul id={`nav-group-${group.id}`} className={styles.groupItems} hidden={!open && !(collapsed && !drawerMode)}>
                  {items.map(navItem)}
                </ul>
              </div>
            );
          })}
        </nav>
        <div className={styles.sideFooter}>
          {drawerMode && narrow && (
            <div className={styles.drawerTools}>
              <div className={styles.drawerPrefs}>
                <span>{t('preferences.section')}</span>
                <PreferenceControls />
              </div>
              {readsLog && <RecentChanges request={request} onOpenLog={() => go('audit')} />}
            </div>
          )}
          <div className={styles.popoverHost}>
            <button
              ref={cardTrigger}
              type="button"
              className={styles.userCard}
              aria-haspopup="menu"
              aria-expanded={accountOpen === 'sidebar'}
              onClick={() => setAccountOpen((open) => (open === 'sidebar' ? null : 'sidebar'))}
              onPointerEnter={(event) => showTip(event, displayName(user), false)}
              onPointerLeave={hideTip}
            >
              <Avatar user={user} />
              <span className={styles.userText}>
                <strong>{displayName(user)}</strong>
                <small>{roleNames(user?.roles, language)}</small>
              </span>
              <Icon name="more" className={styles.userMore} />
            </button>
            <AccountMenu
              user={user}
              open={accountOpen === 'sidebar'}
              onClose={() => setAccountOpen(null)}
              onProfile={() => go('profile')}
              onChangePassword={onChangePassword}
              onSignOut={onSignOut}
              placement="above"
              panelRef={cardPanel}
              triggerRef={cardTrigger}
            />
          </div>
        </div>
      </aside>
      {railTip && (
        <span className={styles.railTip} style={{ insetBlockStart: railTip.top, insetInlineStart: railTip.inline }} aria-hidden="true">
          {railTip.text}
        </span>
      )}

      <main id="console-main" className={styles.main} tabIndex={-1}>
        {narrow && crumbs.length > 2 && <div className={styles.mobileCrumbs}>{breadcrumbs}</div>}
        {children}
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        request={request}
        onNavigate={go}
        onOpenBuilding={onOpenBuilding}
        onToggleSidebar={toggleSidebar}
        onSignOut={onSignOut}
        access={access}
        returnFocus={searchTrigger}
      />
    </div>
  );
}
