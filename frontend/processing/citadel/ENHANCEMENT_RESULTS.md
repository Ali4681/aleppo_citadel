# Citadel presentation results — 8 November 2026

> **Record of the work on 8 November 2026.** The measurements below are from that run. Commands, routes and paths may have changed since: the original `/` explorer page was removed (`/` opens the console), the 3D map is `/aleppo-3d` and needs sign-in, utility networks now come from the database, and `npm run test:simulation` no longer exists. For current instructions see the README in this folder and [frontend/README.md](../../README.md).

Implemented a visual enhancement of the available user model, not a newly
surveyed reconstruction of its current condition. Architectural and terrain
geometry, openings, proportions and geographic registration are unchanged.

## Delivered

- `public/citadel/enhanced-8cd9ba91b42d.glb`: **6,117,580 bytes**, **77,076
  triangles**, **2 material meshes**. The final local generation took **0.841 s**
  with downloaded maps already cached; this excludes download time.
- `public/citadel/enhanced.json`: material provenance, hashes, physical repeats,
  unchanged source geometry signatures, and the explicit unverified-current-
  condition flag.
- `public/citadel/ENHANCEMENT.md`: material credits, accuracy and regeneration.
- `processing/citadel/fetch_materials.mjs`: verified downloads of six selected
  maps from Poly Haven. Stone: `sandstone_blocks_05`, 2K, 3 m repeat; soil:
  `brown_mud_dry`, 1K, approximately 1.3 m repeat. Both are generic photographic
  samples by Rob Tuytel under CC0, not images of the actual citadel.
- `processing/citadel/materials/manifest.json`: original map URLs, sizes,
  published MD5, local SHA-256 and source sample dimensions.
- `processing/citadel/enhance.py`: material/UV export, geometry-preservation
  verification, content-addressed outputs and retained previous versions.
- `src/lib/map/citadel.ts`: enhanced/original loading, integrity validation,
  anisotropic filtering, tuned normal/AO intensity and original-model fallback
  if enhancement metadata is absent.
- `src/components/VoxelCity.tsx` and `VoxelCity.module.css`: live comparison,
  detail camera, Arabic/English text, local 2048 px shadow map and ACES filmic
  tone mapping. Comparison retains the city, camera, layer choices and displayed
  model on a failed replacement load.
- `processing/tests/test_citadel_enhancement.py` and
  `scripts/test-citadel-enhancement.mjs`: geometry/integrity and interaction
  regression checks. The older `test-citadel-viewer.mjs` optional-asset-failure
  route now covers either citadel asset.
- `processing/citadel/README.md` and this record: regeneration and limitations.

The original `citadel.glb`, `citadel.json`, supplied models and four QGIS inputs
retain their original SHA-256 values. Details and city preset counts are in
`processing/citadel-enhancement-validation.json`. Original source code is backed
up under `processing/output-citadel-enhancement-backup-*`; unused trial versions
were retained separately under `processing/output-citadel-enhancement-experiments-*`.

## Actual verification

- Python: **13 passed in 2.42 s** across `test_citadel.py` and
  `test_citadel_enhancement.py`. Covers all actual exported triangle positions,
  source registration/replacement records, PBR channels, checksums, model size,
  negative coordinate UV mapping and preserved openings.
- `npm run typecheck`: passed.
- `npx tsx scripts/test-localization.ts`: passed against local names, Python
  landmarks, metadata and source records.
- `node scripts/test-citadel-enhancement.mjs`: passed. Covers default enhanced
  model, comparison without city/canvas reload, detail camera, layer toggle,
  English strings, mobile control bounds and failed asset replacement.
- `next build --webpack`: passed.
  The data rebuild script was not invoked.
- Manual review of desktop/detail/mobile browser screenshots completed. Earlier
  gray and dark material trials were replaced with the final light sandstone
  sample before final browser validation.

Logs: `processing/citadel-enhancement-{materials,build,tests,browser,next-build}.log`.
Screenshots: `.browser-test/citadel-enhanced.png`,
`citadel-enhanced-detail.png`, `citadel-enhanced-mobile.png` and
`citadel-enhancement-before.png`.

## Run

```powershell
node processing/citadel/fetch_materials.mjs
processing/.venv/Scripts/python processing/citadel/enhance.py
npm run dev
```

Sign in to the console and open <http://localhost:3000/aleppo-3d>.
Open Layers, then use the citadel focus/detail and Enhanced/Before controls.

A recent dated, calibrated scan or suitable overlapping capture is still
required to establish a geometrically accurate representation of the present
condition. No measured damage/restoration detail or new voxelization is claimed.
