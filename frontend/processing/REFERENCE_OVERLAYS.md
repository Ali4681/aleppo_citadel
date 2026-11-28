# Homepage data in the voxel viewer

The existing `/aleppo-3d` viewer now uses the homepage's data, Arabic interface,
searchable properties, labels, legend and deterministic utility-network generator.
The homepage and original city geometry remain available unchanged.

## Regeneration (PowerShell, repository root)

```powershell
npm run data:overlays
# If the output already exists, preserve it in a timestamped backup:
npm run data:overlays -- --backup-existing
npm run dev
```

Open http://127.0.0.1:3000/aleppo-3d . The command requires the existing
`processing/.venv`, generated 1/2/5 m city models and processing outputs, and
`public/old/{meta.json,details.geojson,roads.geojson,trees.bin}`. It does not
regenerate the city. Existing model controls are in the collapsible
“إعدادات نموذج الـVoxel والقلعة” panel.

## Coordinate registration and outputs

`build_reference_overlays.py` fits the homepage's local coordinates to EPSG:32637
and checks 169 independent points across its bounds. Maximum error was
0.146759 m; a result above 0.25 m is rejected. The viewer subtracts each city
model's metric origin before rendering. The homepage's approximate mound is
used for reproducing its utility generator; it is not measured terrain.

The actual run produced 378 binary RGB sidecars across three resolutions,
24,966,911 bytes including the manifest, in 12.547 seconds. Every city geometry
chunk was reconstructed and compared byte for byte before output promotion.
No source GeoJSON or existing city geometry was replaced. Generated files are
under `public/map-overlays/` and ignored by Git; regenerate them on deployment.

## Data and limitations

- 370 source labels; 15,363 searchable entities; 1,336 source trees.
- The voxel city retains its own 16,016 processed buildings; the homepage's
  displayed building count describes its different rendering selection.
- All source feature properties are searchable and inspectable.
- Exactly 17,206 simulated utility segments and 16,891 simulated nodes.
  The complete 34,097-feature utility export matches the homepage export:
  SHA256 `431277db2056742e3c294dda2e7accaea9c90f41192c2c5523f6b6938b091a15`.
- Electricity, communications, water and sewage are fictional test networks,
  not Aleppo infrastructure or engineering flow/load simulations.
- Estimated building heights remain estimates. The existing citadel integration
  is preserved; this change does not establish a surveyed citadel scale or
  convert the citadel GLB into voxels.

## Implementation files

New: `processing/build_reference_overlays.py`,
`processing/tests/test_reference_overlays.py`,
`src/lib/map/reference-frame.ts`, `src/lib/map/reference-tools.ts`,
`scripts/test-reference-overlays.ts`, `scripts/test-reference-viewer.mjs`.

Updated: `src/components/VoxelCity.tsx`, its CSS module,
`src/lib/map/utilities.ts`, `src/lib/map/utility-models.ts`, `package.json`,
`.gitignore`, and the existing voxel/citadel browser test scripts.
Pre-change UI files are in
`processing/output-reference-ui-backup-20261026-234318/`.

## Validation

```powershell
processing/.venv/Scripts/python -m pytest -c processing/pytest.ini -q
npm run typecheck
npm run test:simulation
npx tsx scripts/test-reference-overlays.ts
node scripts/test-reference-viewer.mjs
node scripts/test-voxel-viewer.mjs
npx next build --webpack
```

Actual results: 39 Python tests passed; typecheck, simulation tests, registration
and binary consistency tests, production build, and both browser suites passed.
The reference browser suite checks full export equality, metadata, search,
labels, height, shadows, services, all four network layers, transformed network
ray picking, cutaway, xray, focus and mobile controls. The voxel regression suite
checks loading, layers, resolution changes and missing-model error recovery.
Logs: `reference-viewer-test.log`, `reference-city-regression.log`,
`reference-build.log`, `reference-build-retry.log`. Screenshots: `.browser-test/reference-city-{names,networks,mobile}.png`.

The final build initially stopped after compilation with Next's security-version
reminder; repeating the same command completed with exit code 0 and retained a
warning about the installed Next.js version. Dependencies were not upgraded as
part of this UI/data integration.

Use the direct Next build above when validating UI changes: the repository's
existing `npm run build` also regenerates homepage source assets.
