# Independent Aleppo Citadel reconstruction

## Visual enhancement — 8 November 2026

The viewer now defaults to `enhanced.json`, which references a content-addressed
`enhanced-<hash>.glb`. The existing `citadel.glb` and `citadel.json` remain intact.
The **Enhanced / Before enhancement** control replaces only the citadel asset,
preserving the camera, city, layers and source architecture. **Citadel details**
provides a closer camera view. Both Arabic and English labels are supported.

The enhancement uses photographic PBR samples of stone and dry soil from
[Poly Haven](https://polyhaven.com/license), under CC0. These are generic
materials, not images captured at the citadel. World-space texture repeats use
the source samples' published dimensions (stone 3 m; soil approximately 1.3 m).
OpenGL normal, occlusion, roughness and colour maps are embedded in the GLB.
The scene uses ACES filmic tone mapping and a 2048 px local shadow map.

### Colours from the user's reference photographs

`appearance.json` defines a pale beige/grey limestone palette and muted
grey/brown soil palette, chosen from the supplied entrance and aerial reference
photographs. The viewer applies this grade only to the enhanced citadel, while
preserving the original texture detail. Saturation, tonal anchors, normal/AO
strength and subtle metre-scale colour variation are configurable there.

The Python exporter validates and embeds the profile in
`enhanced.json` under `presentation.appearance`. The shader in
`src/lib/map/citadel-appearance.ts` applies the grade in linear colour space
before lighting. Source photographs and texture files are not edited. This is
an artistic match under the viewer's lighting; the photographs do not provide
calibrated reflectance values. The GLB alone contains its ungraded source maps;
use it with the presentation metadata for the same colours in this app.

After changing the profile, run `processing/.venv/Scripts/python
processing/citadel/enhance.py` and reload the viewer. `--appearance path/to.json`
selects another profile. Regeneration backs up previous enhancement metadata
and keeps the original and enhanced geometry intact.

**No current-condition survey has been obtained.** Every triangle position,
opening, architectural proportion, terrain surface, geographic transform,
height and source identifier is preserved from the existing model. This is a
visual upgrade, not a verified reconstruction of its current physical state or
a new voxelization. See [CURRENT_CONDITION.md](CURRENT_CONDITION.md).

Regenerate only the presentation, from the repository root:

```powershell
node processing/citadel/fetch_materials.mjs
processing/.venv/Scripts/python processing/citadel/enhance.py
npm run dev
```

The downloader verifies each source map's size and published MD5 and records
SHA-256, author, URL and physical repeat in `materials/manifest.json`. Subsequent
runs reuse verified local maps. The Python exporter checks source checksums and
compares every triangle position before and after export. It retains previous
enhancement metadata and assets. Original source/model rights remain separate
from the CC0 material license. If enhancement metadata is absent, the viewer
loads the original model. Failed comparison loads retain the displayed model.

Validation commands:

```powershell
processing/.venv/Scripts/python -m pytest -c processing/pytest.ini processing/tests/test_citadel.py processing/tests/test_citadel_enhancement.py -q
npm run typecheck
npx tsx scripts/test-localization.ts
node scripts/test-citadel-enhancement.mjs
npx next build --webpack
```

The homepage `/` and `/aleppo-3d` use this viewer. Logs are
`processing/citadel-enhancement-*.log`; comparison screenshots are
`.browser-test/citadel-enhanced*.png` and
`.browser-test/citadel-enhancement-before.png`. Source backups are under
`processing/output-citadel-enhancement-backup-*`.

## Preserved original model: user-provided Aleppo Castle

The architectural source is `Aleppo_Castle-6f129c1d/Aleppo_Castle.gltf` (author: haniissa), supplied by the user. Its architectural mesh replaced the earlier procedural architecture. The original folder is unchanged. It contains no photographic texture images; the preserved original GLB uses procedural stone material, and the enhancement above supplies generic photographic materials. Geographic registration is fitted to the mapped crest and is approximate; it is not independently survey-validated. The large source background is excluded and the mapped mound supports the architecture, preserving surrounding city buildings.

```powershell
processing/.venv/Scripts/python processing/citadel/import_user_model.py
npm run dev
```

The default app address is now **http://127.0.0.1:3000/aleppo-3d** for both development and production scripts. The importer validates the staged GLB and backs up the previous citadel output before promotion. `citadel.json` records source SHA-256, retained triangle counts and axis registration. Source/model rights are recorded in the active `public/citadel/SOURCES.md`.

## Previous procedural model

See [the previous source, license and accuracy record](SOURCES.md) for research findings, supported features and explicit estimates. The previous deterministic reconstruction source is `build.py`, with parameters in `config.json`. There is no Blender project because Blender was not required or used. Running that previous generator replaces the active imported model with the procedural alternative; use `import_user_model.py` for the current model.

```powershell
processing/.venv/Scripts/python -m pip install -r processing/citadel/requirements.txt
processing/.venv/Scripts/python processing/citadel/build.py --backup-existing
processing/.venv/Scripts/python -m pytest -c processing/pytest.ini -q
npm run typecheck
npx next build --webpack
npm run start -- --port 3002
```

Open `/aleppo-3d`; use “Realistic Citadel”, “Focus on citadel”, and “East view”. Click the model to select it. Normal orbit/pan/zoom continue to work. The independent GLB loads after city geometry. Failure to load it displays an error without removing the city. It is disposed on route exit or resolution changes, including embedded texture image resources.

The asset uses two batched material meshes, embedded JPEG base colours, PNG normal/roughness textures, metric UV charts and no external texture requests. No Draco/Meshopt decoder is installed, so geometry is ordinary GLB binary rather than falsely labelled compressed. Existing compression applies to image payloads. At roughly 54k triangles this model does not require a separate LOD mesh; it retains its silhouette in overview and exposes architectural detail as the camera approaches. Real-time shadow bounds are restricted to the citadel, with a 1024 px map.

Rendering redraws only when controls, geometry, size or visibility changes; static views do not repeatedly render the city and shadow map. Controls continue updating for damping. The lower bridge tower's duplicate voxel vertex span is replaced only while the architectural layer is visible, using exact source-mesh matching. Source city assets and surrounding buildings are unchanged.

Regenerate the citadel after changing city source data or regenerating voxel assets, to refresh the duplicate-tower vertex span lookup. Citadel historic-site markers and camera targets are raised to the approximate local terrain while the layer is enabled and restored to their source city positions when it is hidden. Marker offsets are visual aids, not measured elevations.

Generation stages and validates a new asset before promoting it. A failed reconstruction leaves the working asset in place. Successful regeneration preserves the previous directory with a timestamp. The GLB indexes identical position/UV/normal tuples to reduce download size while retaining hard architectural edges and smooth terrain normals.

Output is `public/citadel/`: `citadel.glb`, `citadel.json`, `source-footprints.geojson`, `stone-basecolor.jpg`, `stone-normal.png`, `stone-roughness.png`, `earth-basecolor.jpg`, `earth-normal.png`, `earth-roughness.png`, and the maintained `SOURCES.md`. The metadata contains bounds, coordinates, per-building height provenance, byte length, SHA-256, triangle count and generation timing. Backups are gitignored; active assets are delivered with the repository.

Research PDF and rendered reference spreads were inspected locally under `processing/output-citadel-references` and are excluded from source control. They are not incorporated in the distributable GLB.
