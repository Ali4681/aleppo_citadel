/**
 * Placement of the small map tooltips (dead ends, closures): above the point they describe, or below it when the map's
 * top bar (search, card tops: --map-top) leaves no room above; kept inside the window sideways. Positions are physical
 * pixels from the projected point, so left-to-right and right-to-left pages place them the same way.
 */
type Point = { x: number; y: number };
type Box = { top: number; left: number; right: number };

const EDGE = 8;

/**
 * Where a tooltip goes, from its box when placed above the point: below the point when its top would be over the top
 * bar (`safeTop`), and shifted sideways by `shift` pixels to stay `EDGE` pixels inside a window `width` wide.
 */
export function fitTip(above: Box, safeTop: number, width: number): { below: boolean; shift: number } {
  const below = above.top < safeTop;
  const shift = above.left < EDGE ? EDGE - above.left : above.right > width - EDGE ? width - EDGE - above.right : 0;
  return { below, shift };
}

/** The top of the free map area (below the top bar), read from --map-top where the tooltip lives. */
function safeTop(tip: HTMLElement) {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;inset-block-start:var(--map-top,0px);visibility:hidden;pointer-events:none';
  (tip.parentElement ?? document.body).append(probe);
  const top = probe.getBoundingClientRect().top;
  probe.remove();
  return top;
}

/** Shows `tip` `gap` pixels above `at` (class map-tip-below and `gap` pixels under it when there is no room). */
export function placeTip(tip: HTMLElement, at: Point, gap: number) {
  tip.hidden = false;
  tip.classList.remove('map-tip-below');
  tip.style.left = `${at.x}px`;
  tip.style.top = `${at.y - gap}px`;
  const { below, shift } = fitTip(tip.getBoundingClientRect(), safeTop(tip), window.innerWidth);
  if (below) {
    tip.classList.add('map-tip-below');
    tip.style.top = `${at.y + gap}px`;
  }
  if (shift) tip.style.left = `${at.x + shift}px`;
}

/** Room kept free at the bottom of the map (the footer bar and the legend pill above it). */
const BOTTOM_RESERVE = 72;

/**
 * Where a menu goes, from its box when placed below the point: `above` when it would run into the bottom of the map
 * and there is more room above; `top` (px from the window top, for the menu's top edge) when it fits neither way and
 * is pinned inside the free area instead; and the sideways `shift`.
 */
export function fitMenu(
  below: Box & { bottom: number; height: number },
  at: Point,
  gap: number,
  safeTop: number,
  bottomLimit: number,
  width: number,
): { above: boolean; top: number | null; shift: number } {
  const shift = fitTip(below, -Infinity, width).shift;
  if (below.bottom <= bottomLimit) return { above: false, top: null, shift };
  const roomAbove = at.y - gap - safeTop;
  if (roomAbove >= below.height) return { above: true, top: null, shift };
  // Neither way fits: as much of it as possible in the free area, from its top.
  return { above: false, top: Math.max(safeTop, Math.min(bottomLimit - below.height, below.top)), shift };
}

/** Shows `menu` `gap` pixels below `at`, or above it (class map-menu-above) or pinned inside the map when below it would be covered. */
export function placeMenu(menu: HTMLElement, at: Point, gap: number) {
  menu.hidden = false;
  menu.classList.remove('map-menu-above');
  menu.style.left = `${at.x}px`;
  menu.style.top = `${at.y + gap}px`;
  const box = menu.getBoundingClientRect();
  const { above, top, shift } = fitMenu(box, at, gap, safeTop(menu), window.innerHeight - BOTTOM_RESERVE, window.innerWidth);
  if (above) {
    menu.classList.add('map-menu-above');
    menu.style.top = `${at.y - gap}px`;
  } else if (top != null) menu.style.top = `${top}px`;
  if (shift) menu.style.left = `${at.x + shift}px`;
}
