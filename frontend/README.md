# Aleppo Atlas — web console and 3D map (frontend)

Next.js (App Router) + React + Three.js. One app holds two things:

- **The asset console**: dashboard, 3D map, registers of buildings, roads and networks, assessment review, work
  lists, reports, users, roles, settings and the change log.
- **The 3D city**: Old Aleppo and its citadel rendered in Three.js from processed OpenStreetMap / QGIS data, coloured
  by damage, priority or network service, with the sample utility networks drawn above and below ground.

Arabic (default, right to left) and English; light and dark themes. Everything needs sign-in; the API is
[`../backend`](../backend).

## Requirements

- Node.js 20.9 or later and npm
- The API running (see [../backend/README.md](../backend/README.md))
- Optional, only to rebuild the voxel city model: Python 3.11+ (see [Map data](#map-data))

## Run it

```bash
cp .env.example .env.local      # NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
npm install
npm run data:build              # map data in public/old (from qgis/)
npm run dev                     # http://localhost:3000
```

On Windows PowerShell use `npm.cmd` if `npm` is blocked by the execution policy. If port 3000 is taken:
`npm run dev -- --port 3001`.

Production build (runs the i18n and digit checks, rebuilds the map data, then builds):

```bash
npm run build
npm run start
```

### Environment (`.env.local`)

| Variable | Meaning |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | The API base URL, e.g. `http://localhost:8000/api/v1` |
| `ALLOWED_DEV_ORIGINS` | Optional. The computer's LAN address, so the dev server also serves a phone (field app's embedded map) |

## Routes

| Route | What it is |
| --- | --- |
| `/` | Redirects to the console |
| `/admin/assets` | The console (sign-in, then the pages your role allows) |
| `/aleppo-3d` | The full-screen 3D city |
| `/embed/map?lang=ar\|en&theme=light\|dark` | The map alone, for the field app's WebView. The page is public; its data needs the token the app sends over the bridge |
| `/session` | Keeps the console's token in an httpOnly cookie so map files and pages are signed in too |

### Sign-in

`src/proxy.ts` runs on every request: only the console page (which shows the sign-in screen), `/session` and the
`/embed/map` shell are open. Any other page redirects to sign-in, and every data file (footprints, voxel models,
overlays) answers 401 without a valid session. After sign-in the console stores its API token in an httpOnly cookie
through `/session`; the proxy checks that cookie against the API (cached for a minute). Permissions themselves are
enforced by the API, not by the frontend.

## Console pages

Grouped as in the sidebar; each appears only with the matching permission.

- **Overview**: dashboard (damage distribution, assessment progress, most damaged buildings, cost totals, priority).
- **Map**: the 3D map with damage, priority and outage layers.
- **Data**: buildings, roads and networks registers, record panels with history, create and edit sheets.
- **Work**: assessment review (with the AI suggestion and heatmaps), my submissions, cost and heritage work lists.
- **Reports**: CSV and GeoJSON exports, change log.
- **Administration**: users, roles and permissions, neighbourhoods, security log, settings (AI gate, cost estimate,
  priority weights and evaluation).
- **Account**: profile and password.

There is also a command palette (Ctrl+K / ⌘K) for jumping between pages and records.

## Code layout

```
src/
  app/                      routes, global CSS, design tokens (tokens.css), session route
  components/
    VoxelCity.tsx           the 3D city viewer
    EmbedMap.tsx            map for the field app
    console/                the console: Shell, AdminConsole and one folder per page
  lib/
    map/                    map data types, loaders, utility network models, embed bridge
    damage.ts, priority.ts, estimate.ts, server-session.ts
  i18n/                     translations (messages/ar.json, messages/en.json) and helpers
scripts/                    map data build and browser tests
processing/                 Python voxel pipeline and the citadel / Grand Mosque models
qgis/                       source GeoJSON exported from QGIS
public/                     generated map data and 3D models served to the browser
```

Design rules (colours, type, components) are in [DESIGN.md](DESIGN.md).

## Map data

`npm run data:build` merges the QGIS exports in `qgis/` (17,175 features after de-duplication) and writes the files
the viewer reads to `public/old`. The area bounds and citadel position are in `scripts/config.ts`. Another cell size
or source:

```bash
npx tsx scripts/build.ts 2 qgis
npx tsx scripts/build.ts 4 old.geojson
```

The metric voxel models (`public/aleppo-model-{1,2,5}m`) and the overlays (`public/map-overlays`) are committed, so
the map works right after a clone. To rebuild them (after changing the source data), use the Python pipeline:

```bash
python -m venv processing/.venv
processing/.venv/Scripts/python -m pip install -r processing/requirements.txt   # bin/python on macOS/Linux
npm run voxel:build -- --backup-existing
```

More detail:

- [processing/README.md](processing/README.md): the voxel pipeline (heights, voxel rules, output format)
- [processing/REFERENCE_OVERLAYS.md](processing/REFERENCE_OVERLAYS.md): labels, trees and searchable data on the map
- [processing/VIEWER_DESIGN.md](processing/VIEWER_DESIGN.md): viewer interface and camera navigation
- [processing/LOCALIZATION.md](processing/LOCALIZATION.md): Arabic and English
- [processing/citadel_scan/README.md](processing/citadel_scan/README.md): the citadel scan shown by default
- [processing/citadel/README.md](processing/citadel/README.md): the earlier citadel models, sources, licence, accuracy
- [processing/grand_mosque/README.md](processing/grand_mosque/README.md): the Great Mosque model
- [processing/CAFE_PLACEMENT.md](processing/CAFE_PLACEMENT.md): a display correction near the citadel entrance

### What the model is, and is not

Building footprints, courtyards and routes come from GeoJSON. Missing heights, façade details and roof equipment are
estimated, and colours do not reproduce the real façades. The citadel hill and upper wall are visual estimates, not
a surveyed terrain. The utility networks are **generated sample data** (labelled as such in the interface and the
GeoJSON export), not real infrastructure. Old damage tags in the source data do not prove the current state; current
damage comes from approved assessments in the API.

## Map controls

Left-drag pans, the wheel zooms toward the cursor, right-drag or Ctrl+drag rotates and tilts. Side buttons zoom,
return to the citadel and face north. On touch: one finger pans, two fingers zoom and rotate. Click a building to see
its record; search by name or tag.

## Checks

| Command | What it checks |
| --- | --- |
| `npm run typecheck` | TypeScript (strict) |
| `npm run check` | Every translation key exists in both languages, no hard-coded UI strings, Western digits |
| `npm run test:localization` | Localization of the viewer |
| `npm run test:i18n-theme` | Language and theme switching in a browser (Playwright) |

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the ODbL.
