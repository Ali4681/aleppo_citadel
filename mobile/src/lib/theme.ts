/**
 * Graphite & Olive (frontend/DESIGN.md), the phone edition. Every colour, size, radius, shadow, duration and type
 * style the app uses is a token here; components never hold raw values.
 *
 * - Cool graphite neutrals, one olive accent for what can be acted on and where you are.
 * - The red damage scale is the strongest colour on screen and only ever means damage. It never changes with the theme.
 * - Two designed themes. Light lifts surfaces with a soft shadow, dark lifts them by lightness and a hairline.
 */
import type { Language } from './i18n';

export type ThemeName = 'light' | 'dark';

export type Palette = {
  /** Canvas behind everything. */ bg: string;
  /** Cards, list frames. */ surface: string;
  /** Chips, segmented tracks, pressed rows, icon tiles. */ raised: string;
  /** Floating bar, dialogs, sheets, toasts. */ overlay: string;
  /** Skeletons, meter tracks. */ sunken: string;
  /** Pressed ground for rows and quiet buttons. */ pressed: string;
  /** Decorative edges (cards, dividers). */ border: string;
  /** Edges of controls (inputs, unselected chips), ≥ 3:1. */ borderStrong: string;
  text: string;
  muted: string;
  subtle: string;
  accent: string;
  accentPressed: string;
  accentText: string;
  accentTint: string;
  onAccent: string;
  success: string;
  successTint: string;
  warning: string;
  warningTint: string;
  danger: string;
  dangerTint: string;
  info: string;
  infoTint: string;
  /** Destructive confirm fill (the damage red, step 3), pressed (step 4) and its text. */ destructive: string;
  destructivePressed: string;
  onDestructive: string;
  scrim: string;
  /** Hairline on the top edge of lifted surfaces in dark. */ highlight: string;
};

export const palettes: Record<ThemeName, Palette> = {
  light: {
    bg: '#F6F7F8',
    surface: '#FFFFFF',
    raised: '#F0F1F3',
    overlay: '#FFFFFF',
    sunken: '#E9EBED',
    pressed: '#ECEDEF',
    border: '#E3E5E8',
    borderStrong: '#888C94',
    text: '#0C0D10',
    muted: '#5D6169',
    subtle: '#82868E',
    accent: '#59720F',
    accentPressed: '#4A600A',
    accentText: '#4F660D',
    accentTint: '#EFF6DF',
    onAccent: '#FBFCF8',
    success: '#117555',
    successTint: '#E4F8EE',
    warning: '#A05605',
    warningTint: '#FEF1E1',
    danger: '#BE2323',
    dangerTint: '#FFEEED',
    info: '#2D64B5',
    infoTint: '#EBF3FD',
    destructive: '#CC2F2A',
    destructivePressed: '#961B1B',
    onDestructive: '#FFFFFF',
    scrim: 'rgba(12,13,16,0.42)',
    highlight: 'transparent',
  },
  dark: {
    bg: '#08090B',
    surface: '#111214',
    raised: '#1A1B1E',
    overlay: '#1D1E21',
    sunken: '#151618',
    pressed: '#222326',
    border: '#26272A',
    borderStrong: '#656970',
    text: '#F6F7F8',
    muted: '#A2A6AE',
    subtle: '#7C8088',
    accent: '#A7C761',
    accentPressed: '#B6D674',
    accentText: '#B3D270',
    accentTint: '#1E260C',
    onAccent: '#121904',
    success: '#5BC99E',
    successTint: '#0A261C',
    warning: '#F3AE58',
    warningTint: '#301D08',
    danger: '#F5746F',
    dangerTint: '#361717',
    info: '#79B2F2',
    infoTint: '#112135',
    destructive: '#CC2F2A',
    destructivePressed: '#961B1B',
    onDestructive: '#FFFFFF',
    scrim: 'rgba(0,0,0,0.62)',
    highlight: 'rgba(255,255,255,0.06)',
  },
};

/** Damage scale, steps 1–5, identical in both themes. Used for damage meaning only. */
export const DAMAGE_COLORS = ['#F4A6A0', '#E8675C', '#CC2F2A', '#961B1B', '#5C0B0B'] as const;
/** Text on each damage step (≥ 4.5:1). */
export const ON_DAMAGE = ['#3A0B08', '#2A0705', '#FFFFFF', '#FFFFFF', '#FFFFFF'] as const;
/** The 1px inset edge every swatch carries (keeps step 1 visible on white and step 5 on graphite). */
export const SWATCH_EDGE = 'rgba(12,13,16,0.28)';
/** Controls laid over photos (same in both themes: photos are not themed). */
export const MEDIA = {
  stage: '#0C0D10',
  scrim: 'rgba(12,13,16,0.6)',
  button: 'rgba(12,13,16,0.55)',
  buttonPressed: 'rgba(12,13,16,0.75)',
  on: '#FFFFFF',
} as const;

/** 4/8 grid. */
export const space = { half: 2, s1: 4, s2: 8, s3: 12, s4: 16, s5: 20, s6: 24, s7: 32, s8: 48 } as const;
export const radius = { xs: 6, sm: 8, md: 12, lg: 16, xl: 24, full: 999 } as const;
/** Minimum touch target. */
export const HIT = 48;
export const sizes = { control: 52, controlSm: 40, icon: 20, iconSm: 16, iconLg: 24, tabBar: 68, fab: 60, topBar: 56 } as const;
/** One stroke for every icon. */
export const ICON_STROKE = 1.75;

/* ---------------- type ---------------- */

/** IBM Plex Sans Arabic for Arabic, IBM Plex Sans for English. Three weights only: 400, 500, 600. */
export const fontFamilies: Record<Language, { regular: string; medium: string; semibold: string }> = {
  ar: { regular: 'IBMPlexSansArabic_400Regular', medium: 'IBMPlexSansArabic_500Medium', semibold: 'IBMPlexSansArabic_600SemiBold' },
  en: { regular: 'IBMPlexSans_400Regular', medium: 'IBMPlexSans_500Medium', semibold: 'IBMPlexSans_600SemiBold' },
};
export type Weight = 'regular' | 'medium' | 'semibold';

export type TypeRole = 'display' | 'title' | 'headline' | 'body' | 'bodySm' | 'label' | 'caption';
type TypeStyle = { fontSize: number; lineHeight: number; weight: Weight; letterSpacing?: number };

/**
 * The scale. Arabic gets taller lines (its marks above and below need the room) and is never letter-spaced;
 * English headings tighten slightly.
 */
export const typeScale: Record<Language, Record<TypeRole, TypeStyle>> = {
  en: {
    display: { fontSize: 30, lineHeight: 38, weight: 'semibold', letterSpacing: -0.6 },
    title: { fontSize: 22, lineHeight: 30, weight: 'semibold', letterSpacing: -0.3 },
    headline: { fontSize: 18, lineHeight: 26, weight: 'medium', letterSpacing: -0.1 },
    body: { fontSize: 16, lineHeight: 24, weight: 'regular' },
    bodySm: { fontSize: 14, lineHeight: 20, weight: 'regular' },
    label: { fontSize: 14, lineHeight: 20, weight: 'medium' },
    caption: { fontSize: 12, lineHeight: 16, weight: 'regular' },
  },
  ar: {
    display: { fontSize: 30, lineHeight: 44, weight: 'semibold' },
    title: { fontSize: 22, lineHeight: 34, weight: 'semibold' },
    headline: { fontSize: 18, lineHeight: 28, weight: 'medium' },
    body: { fontSize: 16, lineHeight: 26, weight: 'regular' },
    bodySm: { fontSize: 14, lineHeight: 22, weight: 'regular' },
    label: { fontSize: 14, lineHeight: 22, weight: 'medium' },
    caption: { fontSize: 12, lineHeight: 18, weight: 'regular' },
  },
};

/* ---------------- depth ---------------- */

export type Elevation = 'none' | 'card' | 'float' | 'overlay';
/** Light theme only: soft layered shadows under 0.1 alpha. Dark uses lightness + a top highlight instead. */
const SHADOWS: Record<Elevation, string> = {
  none: 'none',
  card: '0px 1px 2px rgba(12,13,16,0.04)',
  float: '0px 8px 24px rgba(12,13,16,0.08), 0px 2px 6px rgba(12,13,16,0.05)',
  overlay: '0px 16px 40px rgba(12,13,16,0.12), 0px 2px 8px rgba(12,13,16,0.06)',
};
export function elevation(level: Elevation, scheme: ThemeName) {
  return scheme === 'light' ? { boxShadow: SHADOWS[level] } : { boxShadow: 'none' };
}

/* ---------------- motion ---------------- */

/** 120–240 ms, transform and opacity only. Reduced motion ends everything at once. */
export const motion = { micro: 120, short: 160, base: 220, exitFactor: 0.7 } as const;

/* ---------------- floating tab bar ---------------- */

/**
 * The floating bar: a 68 pt capsule 16 pt from the screen edges, a 58 pt "New assessment" button lifted 16 pt over its
 * top edge, and a 56 × 32 olive pill that slides behind the active icon.
 */
export const tabBar = {
  height: 68,
  radius: 28,
  inline: 16,
  padding: 4,
  centerSlot: 70,
  fab: 58,
  fabLift: 16,
  indicatorWidth: 56,
  indicatorHeight: 32,
  contentTop: 8,
  icon: 22,
  /** Alpha (hex) of the olive fill inside the active icon, and of the theme surface laid over the blur. */
  iconFill: '2E',
  blurTint: 'CC',
} as const;

/** The bar floats over content in both themes, so it keeps a shadow in dark too (darker, wider). */
export function barShadow(scheme: ThemeName) {
  return {
    boxShadow:
      scheme === 'light'
        ? '0px 10px 30px rgba(12,13,16,0.10), 0px 2px 8px rgba(12,13,16,0.06)'
        : '0px 10px 30px rgba(0,0,0,0.55), 0px 2px 8px rgba(0,0,0,0.40)',
  };
}

/** The soft olive glow under the centre button. */
export function fabGlow(accent: string, scheme: ThemeName) {
  return { boxShadow: `0px 6px 18px ${accent}${scheme === 'light' ? '59' : '4D'}, 0px 2px 4px ${accent}40` };
}

/** Sliding indicator: critically damped (no overshoot), settles in about 300 ms. */
export const slideSpring = { damping: 30, stiffness: 320, mass: 1, overshootClamping: true } as const;
