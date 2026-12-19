import { viewerIconMarkup, type ViewerIconName } from './viewer-icons';
import { attr, label, text } from '@/i18n/dom';
import type { MessageKey } from '@/i18n/translate';

/** Arrange existing GIS controls without replacing their data or event handlers. */
export function mountViewerInterface(ui: HTMLElement, root: HTMLElement) {
  const find = <T extends HTMLElement = HTMLElement>(id: string) => ui.querySelector<T>('#' + id)!;
  const hud = find('hud'),
    utility = ui.querySelector<HTMLDetailsElement>('#utility-panel'),
    analysisPanel = ui.querySelector<HTMLDetailsElement>('#analysis-panel'),
    telecomPanel = ui.querySelector<HTMLDetailsElement>('#telecom-panel'),
    legend = find<HTMLDetailsElement>('legend'),
    info = find('info');
  const model = root.querySelector<HTMLDetailsElement>('[data-voxel-model-panel]')!;
  const rail = document.createElement('nav');
  rail.className = 'workspace-tools';
  attr(rail, 'aria-label', 'map.tools.rail');
  const openHud = find<HTMLButtonElement>('hud-open');
  rail.append(openHud);
  ui.append(rail);
  const items: { id: string; title: MessageKey; icon: ViewerIconName; panel: HTMLElement; button: HTMLButtonElement }[] = [];
  const tools: [string, MessageKey, ViewerIconName, HTMLElement | null][] = [
    ['scene', 'map.tools.scene', 'scene', hud],
    ['model', 'map.tools.layers', 'layers', model],
    ['networks', 'map.tools.networks', 'network', utility],
    ['analysis', 'map.tools.analysis', 'analysis', analysisPanel],
    ['telecom', 'telecom.map.layer', 'tower', telecomPanel],
    ['legend', 'map.tools.legend', 'legend', legend],
  ];
  for (const [id, title, icon, panel] of tools) {
    if (!panel) continue; // The utility-network and analysis panels are optional; skip their buttons when not mounted.
    const button = id === 'scene' ? openHud : document.createElement('button');
    button.type = 'button';
    button.className = 'workspace-tool';
    button.dataset.panel = id;
    button.innerHTML = viewerIconMarkup(icon);
    button.append(text(document.createElement('span'), title));
    if (!panel.id) panel.id = 'viewer-' + id;
    button.setAttribute('aria-controls', panel.id);
    button.setAttribute('aria-expanded', 'false');
    rail.append(button);
    items.push({ id, title, icon, panel, button });
  }
  const isOpen = (panel: HTMLElement) => (panel instanceof HTMLDetailsElement ? panel.open : !panel.hidden);
  const setOpen = (panel: HTMLElement, value: boolean) => {
    if (panel instanceof HTMLDetailsElement) panel.open = value;
    else panel.hidden = !value;
  };
  const sync = () =>
    items.forEach(({ panel, button }) => {
      button.setAttribute('aria-expanded', String(isOpen(panel)));
      button.classList.toggle('is-active', isOpen(panel));
    });
  const closeAll = (...keep: (HTMLElement | null)[]) => {
    for (const item of items) if (!keep.includes(item.panel)) setOpen(item.panel, false);
    sync();
  };
  const show = (panel: HTMLElement) => {
    closeAll();
    const close = info.querySelector<HTMLButtonElement>('.info-close');
    if (info.style.display !== 'none') close?.click();
    setOpen(panel, true);
    sync();
  };
  for (const item of items)
    item.button.onclick = () => {
      const open = isOpen(item.panel);
      closeAll();
      if (!open) show(item.panel);
    };
  const close = find<HTMLButtonElement>('hud-close');
  close.innerHTML = viewerIconMarkup('close');
  label(close, 'map.hud.close');
  close.onclick = () => closeAll();
  const toggles = items
    .filter((item) => item.panel instanceof HTMLDetailsElement)
    .map((item) => {
      const listener = () => {
        if (isOpen(item.panel)) {
          for (const other of items) if (other !== item) setOpen(other.panel, false);
        }
        sync();
      };
      item.panel.addEventListener('toggle', listener);
      return () => item.panel.removeEventListener('toggle', listener);
    });
  // The analysis and telecom panels stay open beside the building panel: their results are what the building card explains.
  const infoObserver = new MutationObserver(() => {
    if (info.style.display !== 'none') closeAll(analysisPanel, telecomPanel);
  });
  infoObserver.observe(info, { attributes: true, attributeFilter: ['style'] });
  const search = find<HTMLInputElement>('search'),
    results = find('results');
  search.dir = 'auto';
  attr(search, 'placeholder', 'map.header.searchPlaceholder');
  attr(search, 'aria-label', 'map.header.searchLabel');
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-autocomplete', 'list');
  search.setAttribute('aria-controls', 'results');
  search.setAttribute('aria-expanded', 'false');
  results.setAttribute('role', 'listbox');
  attr(results, 'aria-label', 'map.header.results');
  let index = -1;
  const resultButtons = () => Array.from(results.querySelectorAll<HTMLButtonElement>('button'));
  const highlight = (next: number) => {
    const buttons = resultButtons();
    index = buttons.length ? (next + buttons.length) % buttons.length : -1;
    buttons.forEach((button, i) => {
      button.classList.toggle('is-highlighted', i === index);
      button.setAttribute('aria-selected', String(i === index));
      if (i === index) {
        search.setAttribute('aria-activedescendant', button.id);
        button.scrollIntoView({ block: 'nearest' });
      }
    });
  };
  const resultsObserver = new MutationObserver(() => {
    index = -1;
    resultButtons().forEach((button, i) => {
      button.id = 'search-result-' + i;
      button.setAttribute('role', 'option');
    });
    search.setAttribute('aria-expanded', String(!results.hidden && resultButtons().length > 0));
  });
  resultsObserver.observe(results, { childList: true });
  const hideResults = () => {
    results.hidden = true;
    index = -1;
    search.setAttribute('aria-expanded', 'false');
    search.removeAttribute('aria-activedescendant');
  };
  const searchInput = () => {
    results.hidden = false;
  };
  const searchFocus = () => {
    results.hidden = false;
    search.setAttribute('aria-expanded', String(resultButtons().length > 0));
  };
  const searchKeys = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      results.hidden = false;
      highlight(index + (event.key === 'ArrowDown' ? 1 : -1));
    }
    if (event.key === 'Enter' && resultButtons().length) {
      event.preventDefault();
      resultButtons()[Math.max(0, index)]?.click();
      hideResults();
      search.blur();
    }
    if (event.key === 'Escape') {
      hideResults();
      search.blur();
    }
  };
  const resultClick = (event: Event) => {
    if ((event.target as HTMLElement).closest('button')) hideResults();
  };
  search.addEventListener('input', searchInput);
  search.addEventListener('focus', searchFocus);
  search.addEventListener('keydown', searchKeys);
  results.addEventListener('click', resultClick);
  const keydown = (event: KeyboardEvent) => {
    const typing = (event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]');
    if ((event.code === 'Slash' && !typing) || ((event.ctrlKey || event.metaKey) && event.code === 'KeyK')) {
      event.preventDefault();
      search.focus();
      search.select();
    }
    if (event.key === 'Escape') {
      closeAll();
      hideResults();
      if (info.style.display !== 'none') info.querySelector<HTMLButtonElement>('.info-close')?.click();
    }
  };
  const outside = (event: PointerEvent) => {
    if (!(event.target as HTMLElement).closest('.header-search')) hideResults();
  };
  document.addEventListener('keydown', keydown);
  document.addEventListener('pointerdown', outside);
  const guide = find('navigation-guide').querySelector('p');
  if (guide) text(guide, 'map.hud.guideText');
  closeAll();
  sync();
  return () => {
    infoObserver.disconnect();
    resultsObserver.disconnect();
    toggles.forEach((dispose) => dispose());
    document.removeEventListener('keydown', keydown);
    document.removeEventListener('pointerdown', outside);
    search.removeEventListener('input', searchInput);
    search.removeEventListener('focus', searchFocus);
    search.removeEventListener('keydown', searchKeys);
    results.removeEventListener('click', resultClick);
    rail.remove();
  };
}
