'use client';
/**
 * Command palette (DESIGN.md §8): Ctrl/⌘+K. A combobox over one listbox with three groups: pages, buildings (live
 * search against the API, debounced) and actions. Arrow keys move, Enter runs, Escape closes and returns focus.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import styles from './shell.module.css';
import { DamageChip, Icon, Kbd, cx, useFocusTrap } from './ui';
import type { Access, Request } from './session';
import type { NavId } from '@/lib/access';
import type { ViewerIconName } from '@/lib/map/viewer-icons';
import { useI18n } from '@/i18n/react';
import { setLanguage } from '@/i18n/state';
import { getTheme, setThemePreference } from '@/theme/theme';
import type { MessageKey } from '@/i18n/translate';
import { toLatinDigits } from '@/i18n/format';

export type PaletteBuilding = {
  id: string;
  name?: string | null;
  nameAr?: string | null;
  externalId?: string | null;
  damagePercent?: unknown;
  district?: string | null;
};
type Option = {
  id: string;
  group: 'pages' | 'buildings' | 'actions';
  label: string;
  hint?: string;
  icon: ViewerIconName;
  run: () => void;
  building?: PaletteBuilding;
};

const PAGES: { id: NavId; label: MessageKey; icon: ViewerIconName }[] = [
  { id: 'buildings', label: 'admin.section.buildings', icon: 'building' },
  { id: 'map', label: 'console.nav.map3d', icon: 'map' },
  { id: 'roads', label: 'console.nav.roads', icon: 'road' },
  { id: 'networks', label: 'console.nav.networks', icon: 'network' },
  { id: 'towers', label: 'telecom.nav.towers', icon: 'tower' },
  { id: 'operators', label: 'telecom.nav.operators', icon: 'shield' },
  { id: 'review', label: 'access.nav.review', icon: 'check' },
  { id: 'submissions', label: 'access.nav.submissions', icon: 'edit' },
  { id: 'reports', label: 'access.nav.reports', icon: 'download' },
  { id: 'audit', label: 'admin.section.audit', icon: 'history' },
  { id: 'users', label: 'admin.section.users', icon: 'users' },
  { id: 'roles', label: 'access.nav.roles', icon: 'lock' },
  { id: 'security', label: 'access.nav.security', icon: 'alert' },
  { id: 'settings', label: 'access.nav.settings', icon: 'settings' },
];

export default function CommandPalette({
  open,
  onClose,
  request,
  onNavigate,
  onOpenBuilding,
  onToggleSidebar,
  onSignOut,
  access,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  request: Request;
  onNavigate: (id: NavId) => void;
  onOpenBuilding: (building: PaletteBuilding) => void;
  onToggleSidebar: () => void;
  onSignOut: () => void;
  access: Access;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const { t, language } = useI18n();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [buildings, setBuildings] = useState<PaletteBuilding[]>([]);
  const [searching, setSearching] = useState(false);
  const panel = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLUListElement>(null);
  useFocusTrap(open, panel);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    setQuery('');
    setActive(0);
    setBuildings([]);
    window.requestAnimationFrame(() => input.current?.focus());
    return () => {
      (opener && document.contains(opener) ? opener : returnFocus.current)?.focus();
    };
  }, [open, returnFocus]);

  // Buildings: search the register as you type (debounced), up to eight results.
  useEffect(() => {
    if (!open) return;
    const term = toLatinDigits(query).trim();
    // Only roles that read the building register search it.
    if (term.length < 2 || !access.canSeeBuildings) {
      setBuildings([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      request<{ data: PaletteBuilding[] }>(`/assets/buildings?page=1&limit=8&search=${encodeURIComponent(term)}`)
        .then((result) => setBuildings(result.data))
        .catch(() => setBuildings([]))
        .finally(() => setSearching(false));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [access.canSeeBuildings, open, query, request]);

  const options = useMemo<Option[]>(() => {
    const term = query.trim().toLowerCase();
    const match = (text: string) => !term || text.toLowerCase().includes(term);
    const close = (run: () => void) => () => {
      onClose();
      run();
    };
    const pages: Option[] = PAGES.filter((page) => access.inSidebar(page.id))
      .map((page) => ({ id: `page-${page.id}`, group: 'pages' as const, label: t(page.label), icon: page.icon, run: close(() => onNavigate(page.id)) }))
      .filter((option) => match(option.label));
    const found: Option[] = buildings.map((building) => {
      const name = (language === 'en' ? building.name || building.nameAr : building.nameAr || building.name) || t('map.info.unnamedBuilding');
      return {
        id: `building-${building.id}`,
        group: 'buildings' as const,
        label: toLatinDigits(name),
        hint: building.externalId || building.id,
        icon: 'building' as const,
        building,
        run: close(() => onOpenBuilding(building)),
      };
    });
    const actions: Option[] = [
      {
        id: 'action-theme',
        group: 'actions' as const,
        label: t(getTheme() === 'dark' ? 'preferences.theme.light' : 'preferences.theme.dark'),
        icon: getTheme() === 'dark' ? ('sun' as const) : ('moon' as const),
        run: close(() => setThemePreference(getTheme() === 'dark' ? 'light' : 'dark')),
      },
      {
        id: 'action-language',
        group: 'actions' as const,
        label: t('console.palette.switchLanguage'),
        icon: 'system' as const,
        run: close(() => setLanguage(language === 'ar' ? 'en' : 'ar')),
      },
      { id: 'action-sidebar', group: 'actions' as const, label: t('console.palette.toggleSidebar'), icon: 'sidebar' as const, run: close(onToggleSidebar) },
      { id: 'action-signout', group: 'actions' as const, label: t('admin.nav.logout'), icon: 'logout' as const, run: close(onSignOut) },
    ].filter((option) => match(option.label));
    return [...pages, ...found, ...actions];
  }, [access, buildings, language, onClose, onNavigate, onOpenBuilding, onSignOut, onToggleSidebar, query, t]);

  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(0, options.length - 1)));
  }, [options.length]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (index + 1) % Math.max(1, options.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (index - 1 + options.length) % Math.max(1, options.length));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(Math.max(0, options.length - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      options[active]?.run();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };
  const groupTitle: Record<Option['group'], MessageKey> = {
    pages: 'console.palette.pages',
    buildings: 'admin.section.buildings',
    actions: 'console.palette.actions',
  };
  let index = -1;

  return (
    <div
      className={styles.paletteScrim}
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={panel} className={styles.palette} role="dialog" aria-modal="true" aria-label={t('console.palette.label')} onKeyDown={onKey}>
        <div className={styles.paletteInput}>
          <Icon name="search" />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-autocomplete="list"
            aria-activedescendant={options[active] ? `palette-${options[active].id}` : undefined}
            aria-label={t('console.palette.label')}
            placeholder={t('console.palette.placeholder')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul ref={list} id="palette-list" role="listbox" className={styles.paletteList} aria-label={t('console.palette.results')}>
          {(['pages', 'buildings', 'actions'] as const).map((group) => {
            const items = options.filter((option) => option.group === group);
            if (group === 'buildings' && !items.length && !searching) return null;
            if (group !== 'buildings' && !items.length) return null;
            return (
              <li key={group} role="presentation" className={styles.paletteGroup}>
                <span className={styles.paletteGroupTitle} id={`palette-group-${group}`}>
                  {t(groupTitle[group])}
                  {group === 'buildings' && searching && <span className={styles.paletteSearching}>{t('console.palette.searching')}</span>}
                </span>
                <ul role="group" aria-labelledby={`palette-group-${group}`}>
                  {items.map((option) => {
                    index += 1;
                    const current = index === active;
                    const position = index;
                    return (
                      <li
                        key={option.id}
                        id={`palette-${option.id}`}
                        role="option"
                        aria-selected={current}
                        data-index={position}
                        className={cx(styles.paletteOption, current && styles.paletteOptionActive)}
                        onPointerMove={() => setActive(position)}
                        onClick={() => option.run()}
                      >
                        <Icon name={option.icon} />
                        <span className={styles.paletteLabel}>{option.label}</span>
                        {option.hint && (
                          <span className={styles.paletteHint} dir="ltr">
                            {option.hint}
                          </span>
                        )}
                        {option.building && <DamageChip value={option.building.damagePercent} compact />}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
          {!options.length && !searching && (
            <li role="presentation" className={styles.paletteEmpty}>
              {t('console.palette.empty')}
            </li>
          )}
        </ul>
        <div className={styles.paletteFoot} aria-hidden="true">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {t('console.palette.move')}
          </span>
          <span>
            <Kbd>Enter</Kbd>
            {t('console.palette.open')}
          </span>
          <span>
            <Kbd>Esc</Kbd>
            {t('console.palette.close')}
          </span>
        </div>
      </div>
    </div>
  );
}
