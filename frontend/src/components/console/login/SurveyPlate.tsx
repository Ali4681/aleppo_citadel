/**
 * The sign-in showcase: a drawn survey plate of the Citadel mound and the blocks around it. Pure SVG coloured from
 * the theme tokens, so it follows light and dark; it is decoration (aria-hidden) and is never mirrored, because a
 * map keeps north up in both languages. It is drawn portrait, so the wide panel crops only its edges. The blocks are laid out from a fixed seed, so server and browser agree.
 */
import styles from './login.module.css';

type Block = { x: number; y: number; w: number; h: number; r: number; level: number };

/** Small deterministic PRNG (mulberry32): the same plate on every render. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 640,
  H = 820,
  CX = 320,
  CY = 380;
const BLOCKS: Block[] = (() => {
  const next = random(1260);
  const out: Block[] = [];
  for (let row = 0; row < 27; row++) {
    for (let col = 0; col < 21; col++) {
      const x = 8 + col * 30 + (next() - 0.5) * 8;
      const y = 8 + row * 30 + (next() - 0.5) * 8;
      const dx = (x + 9 - CX) / 182,
        dy = (y + 8 - CY) / 140;
      if (dx * dx + dy * dy < 1 || next() < 0.16) continue; // the mound and its glacis stay open, and a few lots are empty
      const roll = next();
      out.push({
        x,
        y,
        w: 12 + next() * 10,
        h: 10 + next() * 9,
        r: (next() - 0.5) * 12,
        level: roll < 0.76 ? 0 : roll < 0.87 ? 1 : roll < 0.94 ? 2 : roll < 0.98 ? 3 : 4,
      });
    }
  }
  return out;
})();

const STREETS = [
  'M0 196 C120 206 190 176 268 184 S420 210 640 176',
  'M0 566 C140 546 230 584 330 566 S520 546 640 578',
  'M0 712 C180 724 300 700 420 716 S560 726 640 708',
  'M86 0 C98 200 74 440 110 820',
  'M556 0 C544 240 580 500 548 820',
  'M0 382 C50 380 96 390 130 384',
  'M510 380 C560 374 600 388 640 384',
];

export default function SurveyPlate() {
  return (
    <svg className={styles.plate} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="plate-grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M40 0H0V40" fill="none" className={styles.plateGrid} />
        </pattern>
        <radialGradient id="plate-fade" cx="50%" cy="46%" r="70%">
          <stop offset="55%" stopColor="#fff" stopOpacity="1" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id="plate-mask">
          <rect width={W} height={H} fill="url(#plate-fade)" />
        </mask>
      </defs>
      <rect width={W} height={H} fill="url(#plate-grid)" />
      <g mask="url(#plate-mask)">
        {STREETS.map((d) => (
          <path key={d} d={d} className={styles.plateStreet} />
        ))}
        {BLOCKS.map((b, i) => (
          <rect
            key={i}
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx="1.5"
            transform={`rotate(${b.r.toFixed(1)} ${(b.x + b.w / 2).toFixed(1)} ${(b.y + b.h / 2).toFixed(1)})`}
            className={styles.plateBlock}
            data-level={b.level || undefined}
          />
        ))}
      </g>
      <g transform={`rotate(-8 ${CX} ${CY})`}>
        <ellipse cx={CX} cy={CY} rx="176" ry="132" className={styles.plateMoat} />
        {[150, 128, 104, 80, 56].map((rx, i) => (
          <ellipse key={rx} cx={CX} cy={CY} rx={rx} ry={rx * 0.74} className={styles.plateContour} data-index={i} />
        ))}
        <path d={`M${CX - 160} ${CY + 40} L${CX - 112} ${CY + 22}`} className={styles.plateBridge} />
        <rect x={CX - 26} y={CY - 18} width="52" height="34" rx="2" className={styles.plateKeep} />
      </g>
    </svg>
  );
}
