# Reference data in the voxel viewer

The `/aleppo-3d` viewer draws the metric voxel city and, on top of it, the reference data built by
`npm run data:build` into `public/old`: the 370 source labels, searchable properties of 15,363 entities, 1,336
source trees and the legend. This data was first made for the project's original explorer page; that page has been
removed (`/` now opens the console), and the data lives on in this viewer.

Utility networks are **not** part of these overlays any more. They come from the database through the API
(`GET /api/v1/networks/geojson`), seeded by `backend/prisma/seed-networks.ts`, and are labelled as sample data.

## Regeneration (from `frontend/`)

```powershell
npm run data:build                                  # public/old (labels, details, roads, trees)
npm run data:overlays                               # public/map-overlays (colour sidecars per resolution)
npm run data:overlays -- --backup-existing          # if the output already exists, keep it in a timestamped backup
npm run dev
```

The overlay command needs `processing/.venv`, the generated 1/2/5 m city models and processing outputs, and
`public/old/{meta.json,details.geojson,roads.geojson,trees.bin}`. It does not regenerate the city.

## Coordinate registration and outputs

`build_reference_overlays.py` fits the reference data's local coordinates to EPSG:32637 and checks 169 independent
points across its bounds; a result above 0.25 m is rejected (the recorded run gave 0.146759 m). The viewer subtracts
each city model's metric origin before rendering.

The recorded run (26 October 2026) produced 378 binary RGB sidecars across three resolutions, 24,966,911 bytes
including the manifest, in 12.5 seconds. Every city geometry chunk was reconstructed and compared byte for byte
before output promotion. Generated files are under `public/map-overlays/` and are committed; regenerate them after
changing the city models.

## Data and limitations

- 370 source labels; 15,363 searchable entities; 1,336 source trees. All source properties are searchable and
  inspectable.
- The voxel city has its own 16,016 processed buildings.
- Estimated building heights remain estimates. The citadel is a separate GLB model, not converted into voxels.

## Implementation files

`processing/build_reference_overlays.py`, `processing/tests/test_reference_overlays.py`,
`src/lib/map/reference-frame.ts`, `src/lib/map/reference-tools.ts`, `scripts/test-reference-overlays.ts`,
`scripts/test-reference-viewer.mjs`.

## Validation

```powershell
processing/.venv/Scripts/python -m pytest -c processing/pytest.ini -q
npm run typecheck
npx tsx scripts/test-reference-overlays.ts
npx next build --webpack
```

`npx next build --webpack` builds the app alone; `npm run build` also runs the i18n checks and `data:build`.
The browser suites (`scripts/test-reference-viewer.mjs`, `scripts/test-voxel-viewer.mjs`) were written for the
viewer before sign-in was required; run them against a signed-in session.
