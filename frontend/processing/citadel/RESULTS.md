# Aleppo Citadel implementation results

> **Record of the work on 26 October 2026.** The measurements below are from that run. Commands, routes and paths may have changed since: the original `/` explorer page was removed (`/` opens the console), the 3D map is `/aleppo-3d` and needs sign-in, utility networks now come from the database, and `npm run test:simulation` no longer exists. For current instructions see the README in this folder and [frontend/README.md](../../README.md).

Verified locally on 26 October 2026. This is a separate, source-constrained **approximate architectural reconstruction**, not a surveyed model or photogrammetric scan. No licensed detailed survey geometry was acquired. The research comparison and licensing record is in [SOURCES.md](SOURCES.md), also delivered at `/citadel/SOURCES.md`.

## View and regenerate

The production preview is running at **http://127.0.0.1:3002/aleppo-3d**. Enable “Realistic Citadel”, click “Focus on citadel” or “East view”, and orbit/pan/zoom normally. Clicking the model selects it. The existing historic-site selector also focuses on raised citadel markers, including the Grand Mosque.

```powershell
processing/.venv/Scripts/python -m pip install -r processing/citadel/requirements.txt
processing/.venv/Scripts/python processing/citadel/build.py --backup-existing
npm run dev
```

The normal development route is http://127.0.0.1:3000/aleppo-3d. Rebuild/restart a production server after changing viewer source. The city voxel pipeline remains independent; regenerate the citadel after changing source city geometry to refresh the exact duplicate-tower span lookup.

## Delivered model

- GLB: **4,232,252 bytes**, **54,551 triangles**, **2 meshes**. Source generation took **5.189 seconds** in the recorded final run, including geometry, textures, export, source lookup and validation.
- The GLB embeds all textures. The supporting 1024 px JPEG base colours and PNG normal/roughness textures are also delivered separately. No photographic texture or third-party mesh is redistributed.
- Indexed position/UV/normal tuples preserve hard architectural edges and smooth terrain while reducing the earlier unindexed payload from about 8.15 MB to 4.23 MB. UVs and vertices use the local origin to preserve precision.
- Terrain follows the mapped irregular mound and crest outlines. Architectural elements include curtain walls with mapped projections, the ascending multi-arch bridge, mapped lower bridge tower, open entrance passage, upper façade apertures, roof cupolas, source-based internal structures, theatre seating and an approximate minaret. The sparse supplied interior mapping limits completeness; unrecorded rooms and ruins have not been invented.
- Configurable assumptions are in `config.json`. Terrain sections, wall dimensions, minaret placement, bridge width, opening layout, roof detail, masonry and untagged building heights are estimates. Slope-side foundations extend into the approximate ground to prevent floating downhill edges. No measured moat or underground interior is claimed.

## Geographic alignment

| Property | Value |
| --- | --- |
| CRS | EPSG:32637, source extent verified in northern UTM zone 37 |
| Geographic anchor, longitude / latitude | 37.1628744164° E / 36.1994094276° N |
| Projected anchor | E 334833.4480509378 m / N 4007630.4205664294 m |
| Asset axes | X east, Y up, Z south |
| Rotation / scale | Y rotation 0; scale 1; metre units |
| Approximate plateau relief | 40 m above the flat city datum; not elevation above sea level |

The anchor is the mapped mound centroid. The viewer translates it relative to each 1 m, 2 m or 5 m manifest origin. Bridge endpoint controls and coordinate roundtrips verify source-map alignment. No manual visual offset or arbitrary geographic scale is applied. This validates consistency with the supplied map, not independent survey accuracy.

The existing 16,016-building voxel city, its source files, all three resolutions, homepage and routes are preserved. A byte-matched span for the lower bridge tower is shown as architectural geometry while the citadel is enabled, and restored to voxels when it is disabled; no surrounding buildings or city binary records are removed.

## Verification

- **22 Python tests passed.** Includes the original 17 pipeline tests plus terrain boundary/plateau behaviour, bridge alignment, GLB/material/UV/byte/hash/bounds validation, alignment and exact source-span checks for all three city presets, and ensuring failed reconstruction preserves the working asset before backup/promotion.
- `npm run typecheck`: passed.
- `npm run test:simulation`: passed; existing graph reports 19,324 road segments and 17,881 nodes.
- `npx next build --webpack`: passed; `/`, `/_not-found`, and `/aleppo-3d` generated. One build was interrupted by the existing Next.js security reminder after successful compilation; the unchanged retry completed. The existing Next.js 16.4.0 security advisory remains and an upgrade to a patched release is recommended. No framework upgrade was included in this landmark task.
- Existing city Playwright regression: passed desktop/mobile loading, layer controls, landmarks, presets, missing-model error and recovery.
- Citadel Playwright suite covers complete city loading, embedded textures, south/east/mobile views, mosque navigation, raycast selection, layer toggle, focus/reset and simulated missing-GLB handling without losing the city. Final logs and screenshots are listed below.
- No lint script exists in the application.

Performance measurements are in the browser trace `.browser-test/citadel-performance.json` (local only, not committed). The test uses headless Chromium **SwiftShader software rendering**, not a hardware GPU benchmark. Frame intervals mix on-demand idle frames and orbit interaction; their median must not be interpreted as sustained rendered FPS. Earlier full-city interaction in software rendering was slow, with long frame intervals. The 5 m preset reduces city geometry. No frame-rate guarantee is made for arbitrary desktop or mobile hardware.

The viewer avoids continuous rendering while idle, loads the independent asset after city chunks, uses two material meshes, bounds shadows to the citadel with a 1024 px map, and disposes model geometry, materials, embedded texture images and the shadow map on cleanup. The city remains usable if the optional citadel fails to load.

## Files created or changed for this task

Created source/documentation:

```text
processing/citadel/build.py
processing/citadel/config.json
processing/citadel/requirements.txt
processing/citadel/SOURCES.md
processing/citadel/README.md
processing/citadel/RESULTS.md
processing/tests/test_citadel.py
scripts/test-citadel-viewer.mjs
src/lib/map/citadel.ts
```

Modified:

```text
src/components/VoxelCity.tsx
src/components/VoxelCity.module.css
.gitignore
README.md
```

The working viewer files were backed up to `processing/output-citadel-backup-20261026-220608`; the README was backed up there before its link was added. Earlier generated citadel assets are preserved in timestamped `public/citadel-backup-*` directories. No Blender project was created or required; the supplied Python reconstruction script is the editable model source. No frontend dependencies were added for this task.

Delivered assets:

```text
public/citadel/citadel.glb
public/citadel/citadel.json
public/citadel/source-footprints.geojson
public/citadel/SOURCES.md
public/citadel/stone-basecolor.jpg
public/citadel/stone-normal.png
public/citadel/stone-roughness.png
public/citadel/earth-basecolor.jpg
public/citadel/earth-normal.png
public/citadel/earth-roughness.png
```

Logs and captured evidence:

```text
processing/citadel-generation.log
processing/citadel-build.log
processing/citadel-browser.log
processing/citadel-city-regression.log
.browser-test/citadel-south.png
.browser-test/citadel-east.png
.browser-test/citadel-mosque.png
.browser-test/citadel-mobile.png
.browser-test/citadel-city.png
.browser-test/citadel-disabled.png
.browser-test/citadel-performance.json
```

`citadel.json` contains exact geometry counts, coordinate controls, estimated/source height provenance, byte length and SHA-256. The model and procedural textures use CC BY 4.0 with the documented attribution; underlying OpenStreetMap data and the source extract retain ODbL 1.0. See the source record for full license links and replacement instructions.
