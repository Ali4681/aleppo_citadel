# Arabic / English interface and data

The whole web app (console, 3D map, embedded map) is in **العربية** (default, right to left) and **English** (left to
right). The language menu switches it live; the choice is kept in the `locale` cookie (so the server renders the right
language) and in `localStorage`. Switching does not recreate the Three.js scene or reload the model; camera position
and layer selections stay. All numbers, money and dates use Western digits (0–9), Arabic included.

## Interface text

- `src/i18n/registry.ts` and `locales.json`: the only list of languages (code, direction, Intl locale, cookie).
- `src/i18n/messages/ar.json` and `en.json`: every interface string, about 1,750 keys per language. Arabic is the
  source; English must carry every key Arabic has. Messages are whole sentences with named `{placeholders}`; plurals
  use CLDR categories.
- `src/i18n/translate.ts`: the one lookup, used by React and by the imperative map code. Number arguments are wrapped
  in bidi isolates so "80%" never flips in Arabic.
- `src/i18n/react.tsx` (React), `src/i18n/dom.ts` (the map engine builds its UI without React: elements remember
  their message key and are re-rendered in place), `src/i18n/server.ts` (language for each request),
  `src/i18n/state.ts` (one browser store for both).
- `src/i18n/format.ts`: the only place numbers, money and dates are formatted.

## Map data

`src/lib/map/locale.ts` maps data, not interface copy: feature names, OSM tag keys and values (under `osm.*` in the
message files) and search. Names are never machine-translated: English shows `name:en`, or a curated spelling from
`src/lib/map/locale-names.ts`, otherwise the original. Source IDs, phone numbers, email addresses, URLs and colour
codes stay as they are. Search matches both original tags and display names, so `Citadel Cafe` and `القلعة كافيه`
find the same place. Source GeoJSON, model files and exports are never rewritten.

## Checks

```powershell
npm run check              # i18n:check (every key in both packs, no hard-coded UI strings) + check:digits
npx tsx scripts/test-localization.ts
npm run test:i18n-theme    # rendered pages in AR/EN × light/dark × 375/1440 px (Playwright)
npm run typecheck
```

`npm run build` runs `npm run check` first, so a missing translation or an Arabic-Indic digit fails the build.
