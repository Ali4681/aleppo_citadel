/** Interface only: city geometry and navigation remain in the map engine. Every string is a message key (src/i18n). */
import { localizeTree, attr, el, text, label } from '@/i18n/dom';
import { viewerIconMarkup } from './viewer-icons';

export function createMapInterface(root: HTMLElement, fullscreenTarget: HTMLElement = root): () => void {
  const find = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const header = document.createElement('header');
  header.id = 'app-header';
  header.innerHTML = `<div class="app-brand"><span class="brand-mark" aria-hidden="true" data-i18n="brand.mark"></span><div><strong data-i18n="brand.name"></strong><span data-i18n="brand.atlasSubtitle"></span></div></div><div class="header-search"><span aria-hidden="true">${viewerIconMarkup('search')}</span></div><div class="header-actions"><button id="fullscreen-toggle" class="icon-tool" type="button"></button></div>`;
  const skip = text(document.createElement('a'), 'map.header.skipToSearch');
  skip.className = 'skip-link';
  skip.href = '#search';
  skip.onclick = (event) => {
    event.preventDefault();
    root.querySelector<HTMLInputElement>('#search')?.focus();
  };
  header.prepend(skip);
  root.append(header);
  // Panels and tool rails sit below the header; publish its real height because it wraps on narrow screens.
  const headerSize = new ResizeObserver(() => {
    fullscreenTarget.style.setProperty('--map-header-bottom', `${Math.ceil(header.getBoundingClientRect().bottom)}px`);
  });
  headerSize.observe(header);
  // Inside the admin console the map is framed; a link back to the console there would nest it.
  if (window.parent === window) {
    const assets = text(document.createElement('a'), 'map.header.assetLink');
    assets.href = '/admin/assets';
    assets.className = 'asset-management-link';
    // The visible text is the accessible name (WCAG 2.5.3); the longer description is its tooltip.
    attr(assets, 'title', 'map.header.assetLinkLabel');
    header.querySelector('.header-actions')!.insertBefore(assets, header.querySelector('#fullscreen-toggle'));
  }
  const search = find<HTMLInputElement>('search');
  attr(search, 'placeholder', 'map.header.searchPlaceholder');
  header.querySelector('.header-search')!.append(search, find('results'));
  // DESIGN.md §13: "/" or Ctrl/⌘+K focuses the search, shown as a hint in the field. The 3D viewer binds the same keys;
  // whichever handler runs first takes the event and the other leaves it.
  const kbd = document.createElement('kbd');
  kbd.className = 'search-kbd';
  kbd.dir = 'ltr';
  kbd.setAttribute('aria-hidden', 'true');
  kbd.textContent = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘ K' : 'Ctrl K'; // i18n-ignore (key names)
  search.after(kbd);
  const focusSearch = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const typing = (event.target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable=true]');
    if ((event.code === 'Slash' && !typing) || ((event.ctrlKey || event.metaKey) && event.code === 'KeyK')) {
      event.preventDefault();
      search.focus();
      search.select();
    }
  };
  document.addEventListener('keydown', focusSearch);
  text(find('hud').querySelector<HTMLElement>('h1,h2')!, 'map.hud.title');
  const kicker = text(document.createElement('span'), 'map.hud.kicker');
  kicker.className = 'panel-kicker';
  find('hud').prepend(kicker);
  const guide = document.createElement('details');
  guide.id = 'navigation-guide';
  guide.append(text(document.createElement('summary'), 'map.hud.guide'), find('hud').querySelector('.muted')!);
  find('hud').append(guide);
  const footer = document.createElement('footer');
  footer.id = 'app-footer';
  const area = text(document.createElement('span'), 'map.footer.location');
  area.className = 'footer-location';
  footer.append(area, find('status'), find('credit'));
  root.append(footer);
  const utility = root.querySelector<HTMLDetailsElement>('#utility-panel');
  if (utility) utility.open = false;
  find<HTMLDetailsElement>('legend').open = false;
  const fullscreen = find<HTMLButtonElement>('fullscreen-toggle');
  const updateFullscreen = () => {
    const active = document.fullscreenElement === fullscreenTarget;
    fullscreen.innerHTML = viewerIconMarkup(active ? 'exitFullscreen' : 'fullscreen');
    label(fullscreen, active ? 'map.header.exitFullscreen' : 'map.header.fullscreen');
    fullscreen.setAttribute('aria-pressed', String(active));
  };
  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.onclick = async () => {
    try {
      if (document.fullscreenElement === fullscreenTarget) await document.exitFullscreen();
      else await fullscreenTarget.requestFullscreen();
    } catch {
      label(fullscreen, 'map.header.fullscreenUnavailable');
    }
  };
  document.addEventListener('fullscreenchange', updateFullscreen);
  updateFullscreen();
  const mobile = matchMedia('(max-width: 760px)');
  const open = find<HTMLButtonElement>('hud-open');
  const collapse = () => {
    if (mobile.matches) {
      find('hud').hidden = true;
      open.style.display = 'block';
      open.setAttribute('aria-expanded', 'false');
    }
  };
  collapse();
  const toggleUtilities = () => {
    if (mobile.matches && utility?.open) collapse();
  };
  utility?.addEventListener('toggle', toggleUtilities);
  const onOpen = () => {
    if (mobile.matches && utility) utility.open = false;
  };
  open.addEventListener('click', onOpen);
  const cleanupLocale = localizeTree(root);
  return () => {
    document.removeEventListener('keydown', focusSearch);
    headerSize.disconnect();
    cleanupLocale();
    document.removeEventListener('fullscreenchange', updateFullscreen);
    utility?.removeEventListener('toggle', toggleUtilities);
    open.removeEventListener('click', onOpen);
    header.remove();
    footer.remove();
  };
}
