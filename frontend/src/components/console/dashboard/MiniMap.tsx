'use client';
/**
 * Mini map for the dashboard: building density from the SQL grid of GET /assets/dashboard, with damaged buildings as
 * points in the damage scale. North is up and it never mirrors in RTL (DESIGN.md §14). The whole map is a button that
 * opens the full 3D map; its label states what it shows for screen readers.
 */
import { useEffect, useRef } from 'react';
import styles from './dashboard.module.css';
import { damageColor } from '@/lib/damage';
import { subscribeTheme } from '@/theme/theme';

export type Footprint = { bounds: [number, number, number, number]; columns: number; rows: number; cells: number[]; max: number };
type Point = { id: string; longitude: number; latitude: number; damagePercent: number };

export default function MiniMap({ footprint, points, onOpen, label }: { footprint: Footprint; points: Point[]; onOpen: () => void; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => {
      const width = element.clientWidth,
        height = element.clientHeight;
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      const context = element.getContext('2d');
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const css = getComputedStyle(element);
      const ink = css.getPropertyValue('--map-ink').trim() || css.color;
      const ring = css.getPropertyValue('--map-ring').trim() || css.color;
      // Keep the grid's aspect (cells are square on the ground) and centre it in the box.
      const cell = Math.min(width / footprint.columns, height / footprint.rows);
      const offsetX = (width - cell * footprint.columns) / 2,
        offsetY = (height - cell * footprint.rows) / 2;
      context.fillStyle = ink;
      for (let row = 0; row < footprint.rows; row++) {
        for (let column = 0; column < footprint.columns; column++) {
          const count = footprint.cells[row * footprint.columns + column];
          if (!count) continue;
          context.globalAlpha = 0.14 + 0.72 * Math.sqrt(count / Math.max(1, footprint.max));
          // Row 0 is the south edge: draw it at the bottom so north is up.
          context.fillRect(offsetX + column * cell, offsetY + (footprint.rows - 1 - row) * cell, Math.ceil(cell), Math.ceil(cell));
        }
      }
      context.globalAlpha = 1;
      const [west, south, east, north] = footprint.bounds;
      const radius = Math.max(4, cell * 1.4);
      for (const point of [...points].sort((a, b) => a.damagePercent - b.damagePercent)) {
        const x = offsetX + ((point.longitude - west) / (east - west)) * cell * footprint.columns;
        const y = offsetY + ((north - point.latitude) / (north - south)) * cell * footprint.rows;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fillStyle = damageColor(point.damagePercent) ?? ink;
        context.fill();
        context.lineWidth = 1.5;
        context.strokeStyle = ring;
        context.stroke();
      }
    };
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(element);
    const stopTheme = subscribeTheme(() => window.requestAnimationFrame(draw));
    return () => {
      resize.disconnect();
      stopTheme();
    };
  }, [footprint, points]);

  return (
    <button type="button" className={styles.miniMap} onClick={onOpen} aria-label={label}>
      <canvas ref={canvas} aria-hidden="true" />
    </button>
  );
}
