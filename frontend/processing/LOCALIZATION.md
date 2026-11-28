# Arabic / English interface and data

The header language selector switches the current atlas between **العربية** and
**English**. The choice is stored locally as `aleppo-language` and restored on
reload. it applies to `/` and `/aleppo-3d`, including page direction,
labels, search, model settings, metrics, generated-network controls and feature
properties. Switching does not recreate the Three.js scene or fetch the model
again; camera position and layer selections stay intact.

The custom header dropdown has native-language labels, a selected checkmark,
and a responsive popup contained inside the fullscreen scene. Arrow keys,
Home/End and Enter/Space select an option; Escape returns focus to the trigger.
Tab and clicking outside dismiss the popup. Reduced-motion preferences disable
its entrance animation.

## Data from Python and QGIS

The frontend localizes the existing Python manifests, height provenance,
statistics, voxel units and landmark JSON when presenting them. Processing logs
and source files themselves are not rewritten. Model coordinates, heights,
IDs, geometry and sparse voxel data are unchanged.

Names prefer the explicit `name:ar` / `name:en` source tag. The supplied dataset
also has local display spellings for names lacking one language. The remaining
fallback for a new proper name is transliteration, not a claim of an officially
registered translated name. Current source-name coverage is checked against all
366 named source features and all three generated landmark datasets.

Property labels and categorical values have a shared dictionary. Source IDs,
phone numbers, email addresses, URLs and colour codes remain identifiers.
Links retain their original destinations but display a localized description.
Alternate-language name fields are presented in the selected interface language;
the inspector keeps their original keys/values in `data-source-key` and
`data-source-value` attributes. Original source GeoJSON and network exports are
preserved byte-for-byte. A localized inspector note explains this presentation.

Search matches both original tags and localized display names. For example,
`Citadel Cafe` and `القلعة كافيه` find the same entity. Switching while the
inspector is open refreshes its text without changing the selected entity.

## Implementation

- `src/lib/map/locale.ts`: shared language state, formatting and source-field helpers.
- `locale-catalog.ts`: interface, metadata and enum translations.
- `locale-names.ts`: display spellings for the actual local dataset.
- `locale-dom.ts`: lifecycle-managed localization of the existing imperative UI.
- `language-menu.ts`: shared, keyboard-accessible language dropdown.
- `use-language.ts`: React subscription using `useSyncExternalStore`.
- Existing React and map-engine components subscribe to the same state; no
  additional frontend or Python dependencies are required.

The DOM localizer observes text and selected accessibility attributes, never
frequently updated label-position styles. It preserves elements, event handlers,
native control state and geographic records. Nested owners share one observer
and dispose it when the final owner unmounts.

The bottom landmark dock and photo/document controls remain removed.

## Checks

```powershell
npx tsx scripts/test-localization.ts
npm run typecheck
npm run test:simulation
node scripts/test-language-viewer.mjs
node scripts/test-reference-viewer.mjs
npx next build --webpack
```

Unit checks cover every actual named feature, Python landmark labels, Arabic
metadata label/value coverage, enum provenance, source preference, search and
unchanged source records. Browser checks cover live switching in both directions,
all map names, metadata, fictional networks, right/left text direction, persisted
choice, mobile layout and absence of model reloads. The data parity regression
verifies the original 370 labels and identical 34,097-feature network export.

Logs: `language-browser.log`, `language-reference-regression.log`,
`language-build.log`. Source backups are under
`processing/output-language-backup-*`. Screenshots are under
`.browser-test/language-*.png`.
