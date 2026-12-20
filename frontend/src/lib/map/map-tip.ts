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
