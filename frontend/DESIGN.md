# Aleppo Atlas — Design System: Graphite & Olive

**Theme statement:** sharp, quiet, fast — a technical instrument for a damaged city.
The interface is cool graphite in two equally designed themes. One olive accent marks what you can act on and where you are. The red damage scale and the 3D city stay the strongest colour on screen; the chrome never competes with them. Every surface works in Arabic and English, light and dark, at 375, 768 and 1440.

References for the register (traits, not looks to copy): Linear (density, keyboard-first, quiet chrome), Vercel (crisp 1px borders, type discipline), Raycast (command palette, speed), Supabase (data tables, dark-mode parity).

> **Status: rolled out (2026-11-28).** The tokens are global and every page uses them: the console at `/admin/assets` (dashboard, buildings, roads, networks, change log, users, profile, sign-in, create sheets) and the 3D map at `/aleppo-3d`. The previous console and the legacy token names are removed.

## 0. Locked system (Hallmark)

- Genre: modern-minimal · Shape: app screen · Theme: custom (by request) · Modes: light + dark
- Axes: light and dark / grotesk-sans / chromatic-olive (hue 124) · posture: Restrained (accent under 5% of any viewport)
- Signature: the damage register itself — a dense table where every building carries its red damage reading, and a 3D city that answers the same data.
- User decisions on Hallmark conflicts (2026-11-28): layout snaps and only `transform`/`opacity`/`clip-path` animate; the 12/13/14/16/20/24/32 type scale is kept with pinned roles; palette values are mixed in OKLCH a hair off the stock zinc/lime swatches; dark theme lifts overlays by lightness, not shadow.
- Source of truth: `src/app/tokens.css`. The damage scale is also in `src/lib/damage.ts`, scene colours in `src/lib/map/scene-palette.ts` (three.js needs hex). Components use token names, never raw values. Change a value here first, then in those files.

## 1. Principles

1. **Data first.** Tables, figures and the city carry the page; chrome is graphite and steps back.
2. **The accent is a signal.** Olive appears only on primary actions, the current nav item, focus rings, selection and key highlights. Never as a fill for an area, never inside map data.
3. **Border before shadow.** Every raised surface has a 1px border. Only popovers and dialogs add a soft shadow, and only in light theme.
4. **Motion is state.** 120–200ms, `transform`/`opacity` (and `clip-path` for reveals). Layout never animates. Reduced motion ends everything at once.
5. **Two themes, both designed.** Each theme is tuned on its own: borders, hover steps, tints and elevation are derived separately, never inverted.
6. **Keyboard is a first-class input.** Every action reachable by Tab/Enter/Space; Ctrl/⌘+K, Ctrl/⌘+B and `/` are global.
7. **Western digits, always.** 0–9 in Arabic and English, everywhere.

## 2. Themes

Light, Dark, System. Saved in `localStorage` (`theme`) and applied to every page. `src/theme/theme.ts` runs as an inline `<head>` script before first paint and sets `data-theme` (resolved) and `data-theme-preference` on `<html>`. With no saved choice: the public map follows the system; the admin console and login use Light; a map framed in the console takes the console's theme. A user switch cross-fades colours for 200ms (skipped under reduced motion).

On the map only the chrome and the sky follow the theme. Sky (WebGL clear colour and fog): light `#D5DBE1`, dark `#121417`. The city, the damage scale and the scene palette never change.

## 3. Colour

All values are OKLCH in CSS; hex is the sRGB result, for reference. Neutrals are cool graphite (hue 262, chroma ≤ 0.016). No brown, beige, sand or gold anywhere in the chrome.

### Roles

| Token | Light | Dark | Role |
|---|---|---|---|
| `--color-bg` | `oklch(98.5% 0.0015 262)` `#F9FAFB` | `oklch(14.1% 0.004 262)` `#08090B` | Page canvas, navbar, sidebar |
| `--color-surface` | `#FFFFFF` | `oklch(17.8% 0.004 262)` `#101113` | Cards, table frame, panels |
| `--color-raised` | `oklch(96.8% 0.0025 262)` `#F3F4F6` | `oklch(21.2% 0.005 262)` `#17191B` | Table header, inline expansion, chips, segmented track |
| `--color-overlay` | `#FFFFFF` | `oklch(22.8% 0.005 262)` `#1B1C1F` | Popovers, menus, dialogs, command palette, map panels in dark |
| `--color-sunken` | `oklch(94.5% 0.003 262)` `#ECEDEF` | `oklch(16.5% 0.004 262)` `#0D0E10` | Meter tracks, skeletons |
| `--color-hover` | `oklch(95.8% 0.003 262)` `#F0F1F3` | `oklch(23.5% 0.005 262)` `#1D1E20` | Hover on rows, nav items, quiet buttons |
| `--color-border` | `oklch(92.1% 0.004 262)` `#E3E5E8` | `oklch(27.4% 0.006 262)` `#26272A` | Card edges, dividers (decorative) |
| `--color-border-strong` | `oklch(64% 0.012 262)` `#888C94` | `oklch(52% 0.012 262)` `#656970` | Input, select, checkbox edges (≥3:1) |
| `--color-text` | `oklch(16% 0.006 262)` `#0C0D10` | `oklch(97.5% 0.002 262)` `#F6F7F8` | Body text, values, headings |
| `--color-text-muted` | `oklch(51% 0.014 262)` `#62666E` | `oklch(71.5% 0.013 262)` `#9FA3AB` | Labels, secondary text, meta, placeholders, idle icons |
| `--color-accent` | `oklch(51.5% 0.122 124)` `#59720F` | `oklch(78.5% 0.135 124)` `#A7C761` | Primary button fill, focus ring, active indicator bar, links |
| `--color-accent-hover` | `oklch(45.5% 0.108 124)` `#4A600A` | `oklch(83% 0.13 124)` `#B6D674` | Hover and pressed of the above |
| `--color-accent-text` | `oklch(47.5% 0.112 124)` `#4F660D` | `oklch(82% 0.13 124)` `#B3D270` | Accent-coloured text and icons on tint or surface |
| `--color-accent-tint` | `oklch(96.2% 0.032 122)` `#EFF6DF` | `oklch(25.5% 0.045 124)` `#1E260C` | Active nav item, selected row, selected option ground |
| `--color-on-accent` | `oklch(99% 0.006 122)` `#FBFCF8` | `oklch(20% 0.04 124)` `#121904` | Text on accent fills |
| `--color-focus` | = accent | = accent | 2px focus ring, 2px offset |

Semantic colours are separate hues from the accent and never decorate:

| Token | Light (text / tint) | Dark (text / tint) | Use |
|---|---|---|---|
| `--color-success` | `#117555` / `#E4F8EE` (hue 165) | `#5BC99E` / `#0A261C` | Active status, saved |
| `--color-warning` | `#A05605` / `#FEF1E1` (hue 58) | `#F3AE58` / `#301D08` | Planned, maintenance, unverified data, simulations |
| `--color-danger` | `#BE2323` / `#FFEEED` (hue 27) | `#F5746F` / `#361717` | Destructive actions, errors, damaged status |
| `--color-info` | `#2D64B5` / `#EBF3FD` (hue 258) | `#79B2F2` / `#112135` | Neutral notices, info banners |

Success is teal-green (hue 165), 40° away from the olive accent, and always paired with a word. Danger red in the chrome is a flatter, more orange red than the damage scale and only ever appears with an icon or a word.

### Contrast (WCAG 2.2 AA, computed with `palette.mjs`)

| Pair | Light | Dark |
|---|---|---|
| text on bg / surface / raised / hover | 18.6 / 19.4 / 17.7 / 17.2 | 18.5 / 17.6 / 16.4 / 15.5 |
| text-muted on bg / surface / raised / hover | 5.51 / 5.75 / 5.24 / 5.09 | 7.87 / 7.47 / 6.98 / 6.60 |
| accent on bg / surface (links, focus ring) | 5.21 / 5.44 | 10.4 / 9.90 |
| accent-text on accent-tint (active nav) | 5.84 | 9.23 |
| on-accent on accent / accent-hover (primary button) | 5.30 / 6.88 | 9.45 / 11.0 |
| border-strong on surface / bg / raised (field edges, ≥3:1) | 3.36 / 3.22 / 3.07 | 3.43 / 3.61 / 3.20 |
| success / warning / danger / info on their tint | 5.15 / 4.96 / 5.41 / 5.22 | 7.85 / 8.45 / 5.89 / 7.32 |
| text / muted on overlay | 19.4 / 5.75 | 15.8 / 6.72 |

`--color-border` (1.2–1.3:1) is decorative only: it never is the only edge of a control.

### Damage scale (map, legend, slider, meter, chip)

Unchanged and identical in both themes. One red hue darkening step by step, so lightness alone orders it (safe under deuteranopia and protanopia). Used for damage data only.

| Step | Range | Arabic label | Hex | Token |
|---|---|---|---|---|
| 0 | 0% | سليم | building keeps its own colour (or its `displayColor`) | — |
| 1 | 1–24% | ضرر طفيف | `#F4A6A0` | `--damage-1` |
| 2 | 25–49% | ضرر متوسط | `#E8675C` | `--damage-2` |
| 3 | 50–74% | ضرر كبير | `#CC2F2A` | `--damage-3` |
| 4 | 75–99% | ضرر شديد | `#961B1B` | `--damage-4` |
| 5 | 100% | مدمّر كليًا | `#5C0B0B` | `--damage-5` |
| — | OSM ruin tag, no % | ضرر في المصادر القديمة (غير مقيَّم) | `#5B5F66` | `--damage-historic` |

Rules:
- A recorded percentage above 0 overrides `displayColor`. At 0% or unassessed, `displayColor` wins.
- Colour is never the only cue: the percentage (mono, tabular) and the level name sit beside every swatch; meters carry `role="meter"` and `aria-valuetext`.
- Swatches, chips and meters carry a 1px inset edge of 40% text colour, which keeps every step at ≥4.1:1 against both surfaces (step 1 on light 4.6:1, step 5 on dark 4.1:1).
- **No green inside map data.** The olive accent and the success green never encode anything on the map, in the legend or in damage readouts (selection is the scene's yellow `#FFDA68`). The scene's own vegetation colours (parks, trees) are the city's appearance, not a data encoding, and stay.

### Telecom operators, towers and coverage (map layer, dashboard, Towers and Operators pages)

The coverage estimate is the one exception to "no green inside map data", by request: its levels read as a traffic
scale, and they are only shown with the coverage layer, its legend and the words "estimate, not field measurement".
Damage never appears together with it for the utility roles (they do not see damage).

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--operator-blue` | `#2563EB` | `#6B9CF5` | an operator's colour: tower tops, panels, sector wedges, dots, chips |
| `--operator-orange` | `#D9700F` | `#F29A4A` | the same |
| `--operator-teal` | `#0F7F7A` | `#3CBCB4` | the same |
| `--operator-cyan` | `#0784A8` | `#3FC0E0` | the same |
| `--operator-brown` | `#8A5A2B` | `#C4925F` | the same |
| `--operator-slate` | `#5B6575` | `#A3ADBD` | the same; also the fallback for an unknown operator |
| `--operator-navy` | `#23408E` | `#8EA6EE` | the same |
| `--telecom-mast` | `#8A8F98` | `#A3A8B1` | lattice masts; the whole tower when it is down (never red) |
| `--coverage-excellent` | `#1F6F3D` | `#2F9A58` | coverage level Excellent |
| `--coverage-good` | `#6FBF5E` | `#9AD58A` | coverage level Good |
| `--coverage-weak` | `#E0A526` | `#F0B94A` | coverage level Weak |
| `--coverage-none` | `#8B9099` | `#6B7079` | no coverage |
| `--coverage-drop` | `#B45309` | `#F59E0B` | buildings whose level drops in a tower what-if |

Each operator picks one of the `--operator-*` colours on the Operators page (the list is
`backend/src/telecom/operator-colors.ts`, mirrored in `src/lib/telecom.ts`). Operator colours are never red (damage),
violet (no service), green or amber (coverage levels). Status is always spelled out beside the colour
(badge text "Down", "Maintenance"). The dark values live in `:root[data-theme='dark']` after the scene block, so
they win over the theme-independent `:root` block.

Tower labels (the chips with technologies and status) are off by default so the city stays readable: "Show tower
labels" in the Layers panel turns them on (remembered per browser). With labels off, hovering a tower shows one tooltip
(name, operator, technologies, status) with the operator's colour as its leading edge; a click opens the card as before.

### Map chrome tokens

`--color-label` / `--color-on-label`: map labels, a graphite chip over the city in both themes (`oklch(20% 0.006 262 / 0.9)` with `#F6F7F8` text). `--color-scrim`: light `oklch(16% 0.006 262 / 0.40)`, dark `oklch(0% 0 0 / 0.60)`, behind dialogs and the drawer.

## 4. Typography

| Role | Family | Weights |
|---|---|---|
| UI and data, Arabic | IBM Plex Sans Arabic | 400, 500 |
| UI and data, English | Geist (variable) | 400, 500 |
| Figures, IDs, coordinates, hex, `<kbd>` | Geist Mono (variable) | 400, 500 |

Loaded with `next/font/google` in `src/app/layout.tsx` (`display: swap`). `:root:lang(en)` switches `--font-ui` to Geist; Arabic glyphs inside English text fall back to Plex Sans Arabic, and Latin inside Arabic uses Plex's own Latin cut so mixed strings share a baseline. Geist was chosen over Inter because Inter is the reflex default (Hallmark gate 1).

### Scale (fixed; no fluid type)

| Token | px | Role | Line height | Weight |
|---|---|---|---|---|
| `--text-12` | 12 | Meta only: timestamps, helper text, kbd, captions, tooltip | 16px | 400 |
| `--text-13` | 13 | Badges, count chips, table headers, group labels, breadcrumbs | 18px | 500 |
| `--text-14` | 14 | Table cells, nav items, buttons, labels, menu items, panel body | 20px | 400 / 500 |
| `--text-16` | 16 | Body, inputs, dialog text | 24px | 400 |
| `--text-20` | 20 | Panel and dialog titles, section titles, KPI figures | 28px | 500 |
| `--text-24` | 24 | Page titles | 32px | 500 |
| `--text-32` | 32 | Login display line only | 40px | 500 |

Rules:
- Nothing below 12px. 12px is never the main text of a region (a whole table at 12px is a failure).
- Two weights per screen: 400 and 500. Hierarchy comes from size and colour, not weight.
- English headings (20px and up) take `letter-spacing: -0.015em` (24px: -0.02em, 32px: -0.025em). Arabic is never letter-spaced. Labels, table heads and nav are sentence case and untracked; no uppercase labels, no tracked capitals.
- Inputs are 16px on touch devices so iOS does not zoom.
- Headings: `text-wrap: balance`; body: `text-wrap: pretty`.

### Numbers and bidi
- **Western digits (0–9) everywhere**, in both languages: numbers, percentages, money, dates, times, coordinates, IDs, counts, pagination, legends, sliders, map labels. Never Arabic-Indic digits.
- Format only through `src/i18n/format.ts` (`formatNumber`, `formatPercent`, `formatCurrency`, `formatDate`, `formatDateTime`); its Intl locales are `ar-u-nu-latn` / `en-GB-u-nu-latn` with `numberingSystem: 'latn'`, dates in Asia/Damascus. `toLatinDigits` / `parseLocalizedNumber` normalise backend data and typed input. `npm run check:digits` fails on Arabic-Indic digits and on direct `toLocaleString` / `new Intl.*`.
- **Mono is for figures that stand alone**: KPI values, table number columns, percentages in damage chips, IDs, coordinates, money, counts in badges, `<kbd>`. Dates carry month names, so they stay in the UI face with `tabular-nums`, as do numbers inside a sentence. Labels and table headers are never mono.
- IDs, emails, hex and coordinates are `dir="ltr"`. Numbers with units or signs inside Arabic text are wrapped in `<bdi>`; `t()` wraps numeric arguments in Unicode isolates.
- `font-variant-numeric: tabular-nums` wherever digits line up.

## 5. Space, size, shape

Spacing (4/8pt; the project's existing names): `--space-half` 2 (segmented track padding only) · `--space-1` 4 · `--space-2` 8 · `--space-3` 12 · `--space-4` 16 · `--space-5` 24 · `--space-6` 32 · `--space-7` 48 · `--space-8` 64. Micro gaps (icon↔label, chip padding) use 4/8; component padding 12/16; layout gaps 24/32; page header block 32 above / 24 below.

| Token | Value | Use |
|---|---|---|
| `--control-h` | 36px | Buttons, inputs, selects, search |
| `--control-h-sm` | 32px | Toolbar and row actions, icon buttons, pagination |
| `--control-h-xs` | 28px | Segmented options, inline chips |
| `--hit` | 44px | Minimum touch target on `(pointer: coarse)`; icon buttons extend their hit area with a transparent `::before` |
| `--navbar-h` | 56px | Top bar |
| `--sidebar-w` / `--sidebar-w-collapsed` | 260px / 64px | Sidebar |
| `--row-h` | 44px | Table rows (compact density) |
| `--content-max` | 1280px | Page content width (`main` only; shell spans the viewport) |
| `--radius-sm` | 6px | Badges, chips, kbd, menu items, swatches |
| `--radius-md` | 8px | Controls: buttons, inputs, selects, nav items, segmented track |
| `--radius-lg` | 12px | Cards, panels, popovers, dialogs, table frame |
| `--radius-full` | 999px | Avatars, count badges, the map search pill |

Breakpoints (three only): **narrow** < 768 · **medium** 768–1279 · **wide** ≥ 1280. The persistent sidebar exists only at wide; below that it is the drawer. Verified at 375, 768, 1440 (and 1920: gutters grow, the grid does not).

## 6. Depth and layers

| Level | Light | Dark |
|---|---|---|
| Canvas | bg | bg |
| Card / panel / table frame | surface + 1px border | surface + 1px border |
| Popover, menu, dialog, palette, floating map panel | overlay + 1px border + `--shadow-pop` | overlay (lighter) + 1px border + top highlight `inset 0 1px 0 oklch(100% 0 0 / 0.05)` |

`--shadow-pop` (light only): `0 8px 24px oklch(16% 0.006 262 / 0.07), 0 1px 3px oklch(16% 0.006 262 / 0.05)` (alpha < 0.08). Dark theme has no drop shadows: elevation is lightness (bg → surface → raised → overlay) and the hairline. No glass: every panel is opaque. The navbar gets a light blur only when the page is scrolled (`oklch(bg / 0.9)` + `backdrop-filter: blur(8px)` + its border; opaque fallback without `backdrop-filter`). No gradients on controls or surfaces; the only gradients are the damage scale itself.

Z ladder: base 1 · raised 10 · sticky (table head) 200 · navbar 300 · drawer/sheet 400 · dialog 450 · toast 500 · tooltip 600. Only the navbar is `sticky; top: 0`; table heads stick at `top: var(--navbar-h)`.

## 7. Motion

| Token | Value | Use |
|---|---|---|
| `--dur-micro` | 120ms | Press, colour and border changes, hover |
| `--dur-short` | 150ms | Tooltip, menu, chevron rotation, content fade |
| `--dur-base` | 200ms | Popover, dialog, drawer, sheet, sidebar reveal |
| `--ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Enter |
| `--ease-in` | `cubic-bezier(0.7, 0, 0.84, 0)` | Exit (exits run at 70% of the enter) |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Toggles |

- **Only `transform`, `opacity` and `clip-path` animate.** Width, height, top, left, margin and padding never transition; no `transition: all`.
- **Sidebar collapse/expand:** the grid column snaps (one reflow). The sidebar itself reveals or closes with a 200ms `clip-path` from its inline-end edge while labels fade; icons never move (they sit 22px from the edge in both states).
- **Collapsible sections:** height snaps; on open the content fades in with a 4px slide (150ms); on close it hides at once; the chevron rotates 180° (150ms).
- **Overlays:** drawer and sheets translate from their edge (enter 200ms, exit 140ms); popovers and menus fade with scale 0.98→1 from their anchor; dialog fades + 4px rise; scrims fade. Escape works during any animation.
- **Tooltips:** 800ms delay on hover, 0 on keyboard focus; once one tooltip has shown, siblings show at once for 300ms.
- Focus rings never animate. No bounce, no parallax, no decorative loops; the only loop is a loader.
- `prefers-reduced-motion: reduce` sets every duration to 0 (state changes still happen) and removes translations. Camera flights keep their own reduced-motion handling.

## 8. Components

**Buttons.** Primary: accent fill, on-accent text, 36px, `--radius-md`, 14px/500, one per view (dialogs count as their own view). Secondary: surface, 1px border-strong, text. Ghost: transparent, muted text → text + hover ground. Danger: danger fill only for the confirm action of a destructive dialog; elsewhere Delete is a ghost button with danger text. Labels are verb-first ("حفظ التغييرات", "إضافة مبنى") and never wrap. States: hover (one colour step), active (accent-hover / 1px inset), focus-visible (2px accent ring, 2px offset, instant), disabled (opacity 0.55 + `not-allowed` + native `disabled`), busy (own label: "جارٍ الحفظ…").

**Icon buttons.** Square 32px (36px in the map tool rail; 44px on coarse pointers), 18px stroke icon, `--radius-md`, ghost by default. Each has `aria-label` and a real tooltip (not `title`) with the same verb-first label plus its `<kbd>` shortcut when one exists. Visible labels stay on primary actions, destructive actions and form submits.

**Inputs and selects.** 36px, surface fill, 1px border-strong, `--radius-md`, 14px text (16px on coarse pointers). Label above (13px/500, text colour), helper below (12px, muted, `min-height: 1lh` reserved). Focus: 2px accent `outline` (never a border change). Error: danger border + message under the field that says how to fix it; validation on blur, cleared as soon as the value is valid. IDs, numbers and coordinates are `dir="ltr"` mono; other text fields use `unicode-bidi: plaintext`.

**Checkbox / radio / switch.** 16px boxes with border-strong edge, accent fill when checked, 44px row hit area.

**Segmented control** (AR | EN, light / dark / system). 32px track on raised with 2px padding; 28px options; selected option on surface (light) / overlay (dark) with text colour, not accent. One Tab stop, arrows move (mirrored in RTL), Home/End jump. Shared implementation: `src/ui/preference-controls.ts`.

**Kbd.** Mono 12px, 20px tall, 1px border, `--radius-sm`, raised ground, muted text. `Ctrl K` on Windows/Linux, `⌘ K` on macOS (platform-detected).

**Tooltip.** Overlay surface, 12px text, `--radius-sm`, 4×8 padding, kbd inline, max 240px, placed on the side away from the trigger's container edge (inline-end for the collapsed sidebar).

**Badges.** Status: 13px/500 text on its tint, `--radius-sm`, 20px tall, no dot (Hallmark 63). Tones: success (active), danger (damaged, destroyed), warning (planned, maintenance), neutral raised (unknown, deleted). Count: mono 12px, `--radius-full`, raised ground, muted text; accent-tint/accent-text on the active nav item.

**Damage display.** Swatch (12px square, 40% edge) + percent (mono, tabular, 500) + level name; meter 6px tall on sunken, filled with the step colour. "Not assessed" in muted text, no swatch.

**Menus and popovers.** Overlay surface, 1px border, `--radius-lg`, 4px padding, items 32px with `--radius-sm`, hover ground, arrow-key roving focus, Escape closes and returns focus, click outside closes.

**Dialogs and sheets.** Destructive confirmations are centred, 440px, title names the record ("حذف المبنى «خان الوزير»؟"), one sentence on reversibility, Cancel focused first, danger confirm. Create forms open as a sheet from the reading-start edge (right in Arabic, left in English), 560–720px. All trap focus, close on Escape and scrim (blocked while saving) and return focus to the trigger. No stacked modals. No eyebrow above dialog titles (Hallmark 54).

**Command palette.** Ctrl/⌘+K anywhere in the console. 640px, centred at 12vh, overlay surface. Combobox input (16px) + grouped listbox: Pages, Buildings (live API search, debounced 200ms, up to 8), Actions (theme, language, sidebar, sign out). Arrow keys, Enter, Escape; footer hints in kbd. Results show the name, the ID in mono and the damage chip.

**Table (List pattern).** One L1 frame: surface, 1px border, `--radius-lg`. Header row: raised, 13px/500 muted, sticky under the navbar, sortable heads show a sort icon and `aria-sort`. Rows 44px, 1px border dividers, hover ground; the selected row takes accent-tint and a 2px accent bar on its inline-start edge. Primary cell: the name (14px/500) with the ID under it (mono 12px, muted). Numbers right-aligned to the inline-end in mono; dates right-aligned in the UI face with tabular figures. A leading chevron expands the row inline (see §11). Row actions are icon buttons always visible (never hover-only). Skeleton rows inside the frame for loads over 1s; the empty state sits inside the frame; pagination always renders.

**KPI strip.** Up to four figures in one frame divided by 1px vertical borders: label (13px muted) over the figure (20px mono 500) and one line of context. Only figures the API returns; no icons, no trend arrows, no sparklines without data.

**Banners.** Inline, 1px border in the tone colour at 30%, tint ground, 18px icon, text, optional action, dismiss icon button. Errors use `role="alert"` and a recovery action; info banners are dismissible and remember dismissal; success is a toast (`role="status"`, 3.5s).

**Loaders.** Nothing under 100ms. Buttons show their own pending label. Skeletons (sunken blocks, no shimmer under reduced motion) for regions loading over 1s, in the shape of what is coming. The map shows a determinate status chip ("تحميل مقاطع المباني 12 / 126").

**Empty states.** Inside their frame: one-line title, one sentence, one verb-first action. Filtered-empty offers "مسح عوامل التصفية". No illustration.

## 9. Navbar (all console pages)

- Sticky, 56px, `--color-bg`, 1px bottom border. When the page scrolls, it gains a light blur (see §6); at rest it is opaque.
- **Start:** sidebar toggle (icon button, tooltip "طي الشريط الجانبي" + `Ctrl B`) · logo (24px brand mark + "أطلس حلب", links to the console home) · breadcrumbs (13px, muted; the current page in text colour; `/` separators in muted text, e.g. الإدارة / المباني / خان الوزير; middle crumbs collapse to "…" when space runs out).
- **Centre:** search trigger — a 36px field-like button (max 420px, min 240px) with search icon, "ابحث عن مبنى أو صفحة…" in muted text and a `Ctrl K` kbd; it opens the command palette.
- **End:** recent changes (bell icon button; popover with the latest 5 change-log entries; a small accent dot marks entries newer than your last look — a live state, not decoration) · language (AR | EN segmented) · theme (light / dark / system segmented) · avatar (32px initials circle) opening the account menu: name, e-mail and role at the top (the profile), then "تغيير كلمة المرور", then "تسجيل الخروج".
- **Narrow (< 768):** logo + search icon button + menu button only; breadcrumbs collapse to the current page title; recent changes, language, theme and the account move into the drawer. **Medium:** full bar; breadcrumbs truncate first.

## 10. Sidebar

- **Expanded (wide, default):** 260px, `--color-bg`, 1px inline-end border, below the navbar, full height, its own scroll.
- **Collapsed:** 64px, icons only, centred; group labels become 1px dividers; counts hidden; every item shows a tooltip at its inline-end on hover and focus.
- **Toggle:** the navbar button, a 24px round handle on the sidebar's edge (always visible at rest, stronger on hover/focus), and Ctrl/⌘+B. State persists in `localStorage` (`console.sidebar` = `expanded` | `collapsed`). Below wide the same controls open the drawer instead.
- **Groups** (collapsible, chevron, `aria-expanded`, state in `console.sidebar.groups`):
  - الخريطة — الخريطة ثلاثية الأبعاد
  - البيانات — المباني (count), الطرق (count), الشبكات (count)
  - الإدارة — سجل التغييرات, المستخدمون (administrators only)
- **Items:** 36px, `--radius-md`, 18px icon + 14px label + count badge at the inline-end. Hover: hover ground. Active (`aria-current="page"`): accent-tint ground, accent-text icon, text-colour label, and a 2px × 20px accent bar on the inline-start edge.
- **Bottom:** "فتح الخريطة العامة" (external icon, opens `/aleppo-3d`), then the user card — 32px initials avatar, name (14px/500), role (12px muted) — which opens the same account menu as the navbar avatar.
- **Drawer (medium and narrow):** slides from the inline-start edge (right in Arabic, left in English), `min(300px, 86vw)`, over a scrim. Closes on Escape, scrim tap, a swipe toward its edge (≥ 56px), or choosing a destination. Focus moves to the current item on open, is trapped inside, and returns to the menu button on close. On narrow it also holds recent changes, language, theme and the account.
- **User name:** the console shows the user returned by `GET /auth/me` on every load, not only the copy saved at sign-in. Root cause of the `??????? ????` name: an Arabic `ADMIN_NAME` passed through a non-UTF-8 console was stored as question marks; the backend now repairs such names on start-up, but the console kept showing the stale copy from `sessionStorage`. A name with no letters falls back to the e-mail's local part.

## 11. Collapsible details

One `Collapsible` primitive: a `<button aria-expanded aria-controls>` header (Enter/Space toggle), a chevron that rotates 180°, and a region that fades in (§7). State persists in `localStorage` under `console.collapse.<id>` where it helps (sections a person reopens every visit); per-record expansion (table rows) is not persisted. Groups of three or more sections get "توسيع الكل" / "طي الكل".

| Where | Behaviour |
|---|---|
| Info banners | Dismissible; dismissal remembered per banner |
| KPI strip on list pages | Collapsible under its heading; remembered |
| Filters panel | Opens and closes under the toolbar; the button shows the active filter count; chips show active filters when closed |
| Table rows | Leading chevron expands an inline detail row (raised ground) with the record's secondary fields; one or many open; Enter/Space on the chevron |
| Building detail panel and edit form | Accordion: الهوية، الموقع، الحالة والضرر، التراث، التكلفة، المصادر، السجل; expand all / collapse all; the same sections in view and edit mode |
| Map building panel | Minimise to its header / expand / close; on narrow a bottom sheet with peek, half and full states (drag the handle or press it to cycle) |
| Map legend | Collapses to a chip with the damage gradient; expands to the full panel |
| Map layers panel and tool rail | Panels open one at a time from the rail; every rail button has a tooltip |
| Change log | Each entry expands to show changed fields as before → after |

## 12. Pages

**Dashboard (landing page, first in the sidebar).** Everything is counted in PostgreSQL by `GET /assets/dashboard`; the browser only lays it out, with a skeleton per block while it loads and an empty state per block. Order: page header (description, time of the last change, quick actions: export data, open map, add building), seven KPI cards that each open their filtered list (total, damaged, average damage across assessed buildings, fully destroyed, not assessed, roads, networks), assessment progress (the headline: the share of buildings with a recorded damage percentage), the damage distribution (a stacked bar and a six-bar chart over the six levels, damage colours only, intact as a neutral, a visible label and count per level, a screen-reader table), the ten most damaged buildings with "view on map", the mini map (a density grid of building centres counted in SQL, damaged buildings as points, north up, never mirrored), the last ten changes (administrators), and the breakdowns by district and by use, each stating its coverage. Percentages that would round to 0% or 100% without being either keep two decimals.

| Metric | Question it answers | Source | Status (2026-11-28) |
|---|---|---|---|
| Assessment progress | How much of the register has a damage reading? | `Building.damagePercent IS NOT NULL` | validated (6 of 16,017) |
| Damage distribution | How bad is the recorded damage? | bins of `damagePercent`, same as `damageLevel()` | validated |
| Average damage | Typical damage among assessed buildings | `avg(damagePercent)` over assessed | validated, labelled with its base |
| Most damaged | Where to act first | top 10 by `damagePercent` | validated |
| By district | Where is the damage? | `Building.district` | data gap: 1 of 16,017 recorded; coverage shown |
| By use | Which kinds of building? | `Building.use` | thin: 151 of 16,017 not "Other"; coverage shown |
| Repair cost | What would rehabilitation cost? | `repairCost` by currency | estimates for 4 buildings; labelled as such |

**Buildings (List pattern).** Page header (h1 24px, one-line description, refresh icon button, primary "إضافة مبنى"), the dismissible source banner, the collapsible KPI strip (registered, damaged, severe, not assessed — from `/assets/buildings/facets`), quick-filter tabs with counts (all, damaged, severe, not assessed, heritage), the toolbar (search with `/`, filters toggle, sort), the filters panel (status, condition, district, include deleted), the table with inline expansion, and pagination. Selecting a name opens the detail panel: docked at the inline-end of the table at wide (420px, the table narrows), a full-height sheet below wide. The panel has view and edit modes on the same accordion; saving uses the existing `PATCH /assets/buildings/:id` payload (details, damage, cost, `displayColor`, editor note).

**Sign in (split).** Below 1024px: the brand bar (language, theme) and one 380px column: "encrypted connection" chip, the 32px display line, intro, e-mail, password (show/hide, Caps Lock hint in warning colour), a full-width primary with an inline spinner while checking, and the password-policy footnote under a hairline. From 1024px the form takes 5fr and a showcase panel takes 6fr at the inline-end: a `--radius-lg` surface inset 12px, holding a drawn survey plate of the Citadel mound (SVG from theme tokens: olive contours, dashed moat, neutral blocks with a few in the damage ramp; never mirrored, north up), a plate label and coordinates chip, and a raised card with the eyebrow, a 24px line, three features (buildings, roads and networks, change log) and the damage ramp. The plate fades and scales in once; the card rises 8px; both are off under reduced motion.

**3D map.** The scene fills the viewport. A floating top bar: brand, a pill search (combobox, `/` or Ctrl/⌘+K, results as a listbox), language, theme, console link, fullscreen. A vertical icon tool rail at the inline-start (المشهد، الطبقات، الشبكات، المفتاح) opens one floating panel at a time; camera tools are a vertical group at the inline-end bottom. Panels are opaque overlay surfaces with crisp borders, `--radius-lg`, 340–380px. The building panel sits at the inline-end: header (name, minimise, close), damage display, actions ("الانتقال إلى الموقع", and in the console frame "تعديل بيانات المبنى"), editor note, and the source tags as a collapsed section. Labels on the map are 12px graphite chips, out of the tab order (search gives keyboard access).

## 13. Keyboard

| Keys | Action |
|---|---|
| Ctrl/⌘ + K | Command palette (console) · map search (map) |
| Ctrl/⌘ + B | Collapse / expand the sidebar (wide) · open / close the drawer |
| `/` | Focus the page search |
| Esc | Close the top overlay (palette, menu, drawer, panel, sheet); clear map selection |
| ↑ ↓ / Home / End | Move in lists, menus, results; arrows mirror in RTL for horizontal groups |
| Enter / Space | Activate; toggle collapsibles and row expansion |
| `+` / `−` | Map zoom |

Skip link "تخطَّ إلى المحتوى" is the first focusable element. Focus order follows reading order in both directions.

## 14. Icons and imagery

One stroke icon set (`src/lib/map/viewer-icons.ts` / `ViewerIcon`), 1.75px stroke, 18px in controls, 20px in the map rail. No emoji, no Unicode symbols as icons. Directional icons (chevrons, the sign-out arrow) are drawn for RTL and mirror in LTR; maps, compass, logos and charts never mirror. Brand mark: the letter ح (A in English) in the UI face, 500, on a 24px graphite tile with a 1px border (text colour on raised) — no accent, no gold. Imagery is the city itself; no stock photography or illustration.

## 15. Voice and languages

The whole frontend (map, console, login) is Arabic and English; Arabic is the default and the source pack. Copy lives in `src/i18n/messages/{ar,en}.json` (keyed, whole sentences, named placeholders). `npm run i18n:check` fails on a key in one pack only, an empty value, a placeholder mismatch, wrong script, or hard-coded UI text. The choice is saved in `localStorage` and the `locale` cookie so the server renders `<html lang dir>` and every string with no flash. Names from data show the English field in English when one exists, otherwise Arabic; data is never machine-translated.

Verb-first buttons, plain Modern Standard Arabic and plain English, no blame. Errors say what happened and what to do next in at most two sentences. Data caveats (estimated heights, simulated networks, unverified status) are stated plainly next to the data. New copy avoids em dashes and middle-dot strings (Hallmark 19, 63); older strings that use them are tightened during rollout.

## 16. Verification

Per page, before it ships: AR/EN × light/dark at 375, 768 and 1440; axe (no serious or critical violations); a keyboard pass (Tab order, focus visible, overlays trap and restore, every shortcut); no horizontal page overflow; `npm run typecheck`, `npm run check`, and the Hallmark sweep (`sloplint --scope app`).
