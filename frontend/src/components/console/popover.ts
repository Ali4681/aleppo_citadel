'use client';
/**
 * Places a popover="manual" panel against its field (Select, DatePicker). The panel is shown in the top layer so
 * drawers and sheets never clip it, yet stays a DOM child of the field, so a parent dialog's "click outside" and
 * focus-trap checks count it as inside. Below the anchor, or above when there is no room; aligned to the anchor's
 * inline start (right edge in RTL); at least as wide as the anchor. Follows scrolling and resizing while open.
 */
import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

const GAP = 4;
const EDGE = 8;

export type Placement = { style: CSSProperties; above: boolean };

export function useAnchoredPopover(
  open: boolean,
  anchor: RefObject<HTMLElement | null>,
  panel: RefObject<HTMLElement | null>,
  { maxBlock = 320, minBlock = 120, matchWidth = true }: { maxBlock?: number; minBlock?: number; matchWidth?: boolean } = {},
) {
  const [place, setPlace] = useState<Placement | null>(null);

  const position = useCallback(() => {
    const field = anchor.current,
      node = panel.current;
    if (!field || !node) return;
    const rect = field.getBoundingClientRect();
    const rtl = getComputedStyle(field).direction === 'rtl';
    const below = window.innerHeight - rect.bottom - GAP - EDGE,
      aboveRoom = rect.top - GAP - EDGE;
    const natural = Math.min(node.scrollHeight, maxBlock);
    const above = below < natural && aboveRoom > below;
    const room = Math.max(minBlock, Math.min(maxBlock, above ? aboveRoom : below));
    const width = node.offsetWidth;
    // Keep the panel on screen when it is wider than the room between the anchor's start and the far viewport edge.
    const start = rtl
      ? Math.max(EDGE, Math.min(window.innerWidth - rect.right, window.innerWidth - EDGE - width))
      : Math.max(EDGE, Math.min(rect.left, window.innerWidth - EDGE - width));
    const style: CSSProperties = {
      ...(matchWidth ? { minInlineSize: rect.width } : {}),
      maxInlineSize: window.innerWidth - EDGE * 2,
      maxBlockSize: room,
      ...(above ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
      ...(rtl ? { right: start } : { left: start }),
    };
    setPlace((old) => (old && old.above === above && JSON.stringify(old.style) === JSON.stringify(style) ? old : { style, above }));
  }, [anchor, panel, maxBlock, minBlock, matchWidth]);

  useLayoutEffect(() => {
    const node = panel.current;
    if (!open) {
      setPlace(null);
      return;
    }
    if (!node) return;
    if (!node.matches(':popover-open')) node.showPopover?.();
    position();
    const reflow = () => position();
    window.addEventListener('resize', reflow);
    window.addEventListener('scroll', reflow, true);
    return () => {
      window.removeEventListener('resize', reflow);
      window.removeEventListener('scroll', reflow, true);
    };
  }, [open, panel, position]);

  return { place, position };
}
