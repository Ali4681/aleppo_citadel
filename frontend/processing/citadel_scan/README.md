# Local Aleppo Citadel scan integration

This component uses the already downloaded local model. It makes **no network requests** and does not read `key.txt`. `/aleppo-3d` and the field app's `/embed/map` use the scan alongside the voxel city (`citadelSource="local_scan"`); the earlier citadel model is kept in `public/citadel` as an alternative. Each server page passes an explicit `citadelSource` prop so server rendering and client hydration select the same model without reading the URL. Source GeoJSON, city model files and earlier citadel assets remain unchanged.

## Reproduce from the repository root (PowerShell)

```powershell
# The existing processing virtual environment is used.
# For a fresh checkout only: py -m venv processing/.venv
processing/.venv/Scripts/python -m pip install -r processing/citadel_scan/requirements.txt
processing/.venv/Scripts/python processing/citadel_scan/quality_audit.py
processing/.venv/Scripts/python processing/citadel_scan/build.py
npm run dev
```

Sign in to the console and open <http://localhost:3000/aleppo-3d> for the local scan. The scan scene panel offers fast/detail/full models, focus on the citadel, entrance close-up and a visibility comparison. Full unsimplified geometry is the default; entrance close-up restores Full if a lighter level was selected. The original GLTF is never sent to the browser.

Optional build flags: `--input <local-folder> --output <output-directory> --qgis <qgis-directory>`. Source discovery requires exactly one `.gltf`/`.glb`; this particular colour recovery adapter validates the supplied GLTF and its matching OSG sidecars. An unsupported GLB or ambiguous directory fails explicitly rather than guessing.

## Inspected inputs

- `sketchfab-cli/downloads/Citadel_of_Aleppo____قلعة_حلب-d7a4b94f/Citadel_of_Aleppo____قلعة_حلب.gltf`
- `file.osgjs`, `model_file.bin`, `info.json`, `textures/textures_manifest.json` in that folder; the texture manifest is empty.
- The local converter `sketchfab-cli/osgjs_convert.py`, which exports positions/normals but omitted vertex colours.
- Existing `public/models/aleppo-citadel.glb`, the earlier assets/metadata in `public/citadel`, city model manifests and reference overlays.
- All four source `qgis/*.geojson`, particularly the mapped citadel mound, crest, gate, lower tower, mosque and neighbouring buildings.
- `package.json`, Next's installed client-component/navigation guides, both route pages, `VoxelCity.tsx`, the citadel loader, reference frame/tools and existing Python processing/test components.

Source copyright remains with Abdul Majid Al Shehabi (`shehabi77`, all rights reserved). The author reports aerial capture on **20 May 2026**; this report does not independently verify its date or present-day condition. See local `info.json` and generated `public/citadel-scan/SOURCES.md`.

## Source inspection and native appearance

| Property | Inspected value |
|---|---:|
| Local GLTF file size | 141,809,835 bytes |
| Meshes / triangles / vertices | 38 / 4,000,000 / 2,430,523 |
| Source materials / images / UV sets | 0 / 0 / 0 |
| Recovered native RGB arrays | 38 |
| Bounds minimum (source X,Y,Z) | -250.886993, 371.760010, -469.438995 |
| Bounds maximum | 396.114624, 457.008545, 114.705849 |
| Extents X,Y,Z | 647.001617, 85.248535, 584.144844 |
| Bounding-box centre | 72.613815, 414.384277, -177.366573 |
| Degenerate / duplicate triangles | 0 / 0 |
| Per-part boundary / nonmanifold edges | 867,887 / 1 |

Y is up. X / -Z supplies the horizontal east/north orientation checked against mapped controls. Source extents include the surrounding scanned neighbourhood, not only the citadel. The open edges largely include partition seams; counts alone do not diagnose missing architecture. No volumetric filling or invented wall/roof reconstruction is used.

Original RGB is read from the 38 matching OSG Uint8 arrays in `model_file.bin`. The fourth byte is consistently zero padding, not opacity. RGB is converted from sRGB to normalized linear uint16 and written as `COLOR_0`. A standard unlit material preserves the captured lighting and colours; no generic legacy palette, invented texture or repeated image download is applied. A test verifies exact 8-bit colour roundtrip through this encoding. The quality audit records all source meshes independently in `processing/output-local-citadel-inspection/quality.json`.

## Geographic placement and its accuracy limits

Mapped controls use CRS84 source coordinates, transformed to **EPSG:32637**. The pipeline checks that the geographic extent lies in northern UTM zone 37 before applying this projection. The existing viewer uses projected metres with `X = E - cityOriginE`, `Y = height`, `Z = -(N - cityOriginN)`.

- Anchor: centroid of mapped mound `w311591335`, **37.1628744164 E, 36.1994094276 N**, projected **334833.448051 E, 4007630.420566 N**. It is not assumed to be the source bounding-box centre.
- Fit: rigid registration of the inspected upper crest/gate outline against `w172282698` and `w219387102` (source Y >432 selects this geometry; it is not an assigned height).
- Applied uniform scale: **1.0**. A separate fitted scale of **1.00393356** supports interpreting source units as metres. No per-axis stretching.
- Horizontal rotation: **0.12842658 degrees**; east/north offset relative to the anchor: **[-57.7072793, -180.9162068] m**.
- Boundary fit RMS: **1.88130164 m**. Withheld lower bridge-tower `w315851701` centroid check: **5.71437449 m**. Highest/minaret point falls inside mapped mosque `w1141755722` with a 2 m tolerance.
- For source `(x,y,z)`, rotate `[x,-z]`, add the above east/north offset, then add the projected anchor. Exported coordinates are local to that anchor; the viewer offsets them to the city's existing origin.

These are agreement checks with supplied OSM geometry, **not independent survey accuracy**. No authoritative georeferencing matrix or survey control was supplied with the model. Strict centimetre placement cannot be established from these inputs.

The source absolute vertical datum is unspecified. The surrounding city uses a flat street plane, not a DEM. The datum now uses the actual street beyond the entrance steps: minimum scan heights in **32** 2 m cells, median source Y **393.7911072**, with 10th/90th percentiles **393.7503448 / 393.8397949**. The sample lies 8–18 m beyond the street end of mapped steps `w172282701`, with a 5 m sampling half-width; its polygon is recorded in the manifest. This places the bottom of the staircase at the existing street level. The former median of the full street collar was 387.4568176, **6.3342896 m lower** than the entrance street; it left that approach too high relative to the flat city. The change is a uniform vertical translation, preserving the hill/architecture's relative heights. The current crop spans **-22.031097 to +63.217438 m** relative to entrance street zero. This is not an absolute terrain elevation.

## Terrain, neighbours and retained geometry

The integration crop uses the mapped mound plus a 28 m collar, the gate, lower tower and a **12 m extraction margin around the complete mapped entrance steps `w172282701`**. The old crop ended at the lower tower and cut off the front staircase even though it existed in the original scan. The expanded crop restores **15,574 source triangles** in the approach/plaza region. The 8 m staircase preservation corridor retains all **49,585 of 49,585** original source face centres in that corridor, including the ascending bridge. Margins describe extraction/preservation areas, not measured stair widths. No replacement staircase is invented.

Surrounding scan context is excluded so the existing city supplies neighbouring buildings. Five intersecting mapped buildings remain protected with 4 m margins: `w1143069208`, `w1143069209`, `w1143069210`, `w1143069211`, `w1143069212`. Their source geometries/data remain intact.

Only low ground (Y <6 m) inside a **16 m** crop boundary collar is feathered to the existing flat city datum. The 8 m staircase preservation corridor is explicitly excluded from blending, retaining actual scanned risers and landings. Maximum ground-edge adjustment in this run: **11.939644 m**; this adapts the source's varying surrounding street elevations to the city's flat fallback, not a surveyed terrain seam. Upper architecture is not flattened. A 1024×1024 byte footprint mask hides the flat ground, grid and duplicate voxel/surface geometry **only inside the scan footprint**, including holes for protected neighbours. It is disabled when the citadel is hidden or underground cutaway is active. The city data itself is never rewritten. No outside-city terrain is fabricated.

The retained scan crop now has **1,760,353 triangles in 36 source parts**. All 4,000,000 original triangles remain in the untouched local download. There is no full-city regeneration or citadel voxel conversion. Before the staircase correction, processing code, tests, documentation and the active manifest/provenance were backed up in `processing/output-citadel-stairs-backup-20261108-020000/`; previous immutable browser models are retained.

## Generated browser assets

Actual staircase-correction run duration: **22.502 seconds**, excluding dependency installation and audit/tests. Binary filenames contain their SHA-256 prefix; the manifest records full hashes, geometry counts, controls, seam adjustments and source preservation hashes.

| Level | Triangles | Meshes | Bytes | File |
|---|---:|---:|---:|---|
| Fast (optional) | 264,052 | 1 | 6,339,860 | `citadel-overview-db122de96ef3.glb` |
| Detail | 968,194 | 1 | 23,247,048 | `citadel-detail-6e1c5d0faa14.glb` |
| Full retained crop (default) | 1,760,353 | 36 | 36,901,024 | `citadel-full-11409f799ad5.glb` |

`footprint-3c3b066da34e.bin`: **1,048,576 bytes**; active assets reside in `public/citadel-scan/`. Geometry uses Float32 positions, quantized normals/linear colours and compact indices, with standard `KHR_mesh_quantization`/`KHR_materials_unlit` extensions.

**Important LOD fix:** source partition boundaries must be welded before simplification. Exact-position welding joins **213,575** duplicate seam vertices (1,096,082 →882,507 vertices); it never snaps merely nearby surfaces. Simplification runs on the connected surface to avoid cracks between independently simplified parts. The full crop retains source parts without simplification. Overview/detail use 85%/45% target face reduction. Their sampled 95th-percentile distance to the nearest original vertex is 0.2720/0.2082 m; this is a diagnostic, **not a certified surface-error bound**. Their colours are sampled from the nearest source vertex.

The browser fetches only the full, unsimplified model initially; Fast/Detail are optional performance reductions and are never automatically selected. The complete model has about 6.67 times the triangles of Fast. Shared promises cache manifest and binary resources across quality and voxel-preset switches. Length and SHA-256 are checked. Old GPU geometry is disposed during switches; model buffers total about 66.5 MB if all levels are visited. Native photographic lighting avoids the cost/artifacts of applying additional shadow maps to this scan. Static scan rendering uses 1.5–2 pixels per CSS pixel (previously at most 1.5), with up to 1.5 device pixels during navigation; the homepage's rendering settings are unchanged. Headless software-renderer timing is not a hardware FPS guarantee.

Full preserves the supplied scan's geometric and vertex-colour detail within the mapped integration crop. It cannot recover facade detail absent from the source: this local model has no image textures or UV maps. Magnifying its vertex colours can still look soft. No artificial sharpening, invented stone pattern or new download is presented as recovered source detail. Quality-change backups: `processing/output-citadel-quality-backup-20261108-014829/`.

## Files created or modified

New processing modules: `source.py`, `registration.py`, `lod.py`, `export.py`, `build.py`, `quality_audit.py`, `requirements.txt`, this README. New browser adapter: `src/lib/map/citadel-scan.ts`. Tests: `processing/tests/test_local_citadel_scan.py`, `scripts/test-local-citadel.mjs`, `scripts/test-citadel-stairs.mjs`.

Modified shared files: `src/components/VoxelCity.tsx` (scan/legacy selection through a required prop), `src/lib/map/citadel.ts` (scan dispatch and metadata types), `src/lib/map/reference-tools.ts` (expose surface materials for footprint masking). `src/app/page.tsx` explicitly selects `legacy`; `src/app/aleppo-3d/page.tsx` explicitly selects `local_scan`. This replaces URL-dependent model selection to prevent hydration mismatches. The component, both route pages, browser/Python tests and README were backed up before this correction in `processing/output-citadel-routes-backup-20261108-013844/`.

Backups made before modifying those shared files: `processing/output-local-scan-backup-20261108-005907/`, also containing the original route-page SHA-256 values. Earlier trial exports are archived separately; existing source/legacy/city models are retained. Regeneration keeps immutable geometry versions and backs up an existing manifest before publishing changed metadata. Temporary export files use a separate staging directory.

## Validation commands and evidence

```powershell
processing/.venv/Scripts/python -m pytest processing/tests/test_local_citadel_scan.py processing/tests/test_citadel.py processing/tests/test_citadel_enhancement.py processing/tests/test_citadel_voxel_preflight.py -q
npm run typecheck
node node_modules/next/dist/bin/next build --webpack
# With npm run dev already running:
node scripts/test-local-citadel.mjs
node scripts/test-citadel-stairs.mjs
```

The direct Next build avoids invoking the repository's separate `data:build`, which would regenerate unrelated city source outputs. There is no lint script in this package. See `processing/local-citadel-tests.log`, `local-citadel-next-build.log`, and `processing/citadel-routes-{tests,typecheck,build,browser}.log` for the route/hydration correction; screenshots and software-renderer timing are in `.browser-test/local-citadel-*`. Tests cover registration, source colour roundtrip, seam welding, native buffers/materials, nonempty levels, masked neighbour protection and unchanged source/legacy hashes. Route-page hashes in the model manifest describe the original generation-time snapshot, not a permanent restriction on editing UI code. Browser checks assert the previous model on `/`, the scan on `/aleppo-3d`, matching SSR markup, a homepage reload without hydration errors, all scan levels, close-up navigation, unchanged canvas/city during level switches, cache across voxel resolutions, visibility restoration, mobile and optional-model failure fallback.

Actual Python result on 8 November 2026: **31 passed in 10.50 seconds**, including the legacy citadel/enhancement/preflight suites. Source quality audit completed successfully. TypeScript and Next.js 16.4.3 production webpack build passed. The browser suite passed its full desktop/mobile and failure-fallback sequence; browser screenshots were visually inspected and the LOD seam issue corrected before the passing run. `npx tsx scripts/test-localization.ts` also passed.

After changing the scan default to Full: **7 local scan tests passed in 7.68 seconds**, TypeScript and the production build passed again. `processing/citadel-quality-browser.log` records the passing browser regression: unsimplified initial geometry, no automatic download of lighter levels, a sharper static drawing buffer, Full geometry for entrance close-up, cached data across quality/voxel changes, mobile, homepage isolation and no console errors. Updated previews: `.browser-test/local-citadel-default-full.png` and `local-citadel-source-closeup.png`. Quality validation logs: `processing/citadel-quality-{tests,typecheck,build,browser}.log`.

After restoring the front staircase: **9 scan tests passed in 9.24 seconds**, including a direct comparison of formerly clipped source triangle centres against the exported full GLB (maximum allowed discrepancy 0.1 mm in the local model, not survey accuracy), and a test ensuring terrain blending leaves scanned risers unchanged. **24 legacy/enhancement/preflight tests passed in 5.95 seconds**. The dedicated staircase browser test passed desktop/mobile, entrance search/focus/zoom, loading the newly hashed full model, unchanged city voxel count, homepage legacy SSR and zero console errors. Logs: `processing/citadel-stairs-{build,tests,legacy-tests,browser}.log`. Preview: `.browser-test/stairs-restored-closeup.png`; the browser inspection report is `.browser-test/stairs-restored-report.json`.

The existing city statistics remain **16,016 buildings** and **998,056 voxels at 2 m** (5 m: 105,889 voxels). These figures describe the city, not voxels generated from this scan. Visual quality is limited by the downloaded photogrammetry and selected LOD; no missing architectural detail is invented.
