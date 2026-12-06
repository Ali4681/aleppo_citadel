# User-provided Aleppo Castle integration

The active citadel uses `Aleppo_Castle-6f129c1d/Aleppo_Castle.gltf`, attributed in its supplied `info.json` to **haniissa**. Source geometry SHA-256: `3a1fef5c39dfa4ba78707d87b894650fc08680b623df1bf8d27b3b74bac57e5f`. The source folder and its contents are unchanged.

Record of the import on 26 October 2026. Since then `/aleppo-3d` shows the local citadel scan by default (see [../citadel_scan/README.md](../citadel_scan/README.md)); this imported model remains in `public/citadel` as the alternative.

The active output is `public/citadel/citadel.glb`: **5,186,568 bytes**, **77,076 triangles**, **two material meshes**. Architectural geometry comes from the supplied model. The large background ground sheet and degenerate primitives are excluded from the city export; retained counts are recorded per source primitive in `citadel.json`. A GIS-constrained mound replaces the oversized background. This preserves surrounding city buildings and exposes the imported interior and entrance/bridge details.

No photographic texture images were bundled (`textures_manifest.json` has count 0), so the existing original procedural stone/earth materials are applied. Source author rights are retained; no new redistribution license is asserted for the third-party architectural mesh.

Registration uses the mapped crest in EPSG:32637. Its rectangular principal axes fit the source crest; the source ground/courtyard planes establish vertical placement. Axis scales, offsets, source hash and bounds are recorded in `citadel.json`. This is an approximate map registration, not a claim of 100% geographic or surveyed accuracy. The original source model is preserved for future refinement.

Regenerate from the project root:

```powershell
processing/.venv/Scripts/python processing/citadel/import_user_model.py
npm run dev
```

The importer validates a staged GLB before backing up and replacing the active citadel. Previous citadel assets remain in timestamped `public/citadel-backup-*` folders. Viewer/module/package backups are in `processing/output-user-model-backup-20261026-225737`.

Files created: `processing/citadel/import_user_model.py` and this record. Files updated: `package.json`, `src/components/VoxelCity.tsx`, `src/lib/map/citadel.ts`, `processing/tests/test_citadel.py`, `processing/citadel/README.md`, and the generated `public/citadel` asset folder. The city binaries, source GeoJSON and the separately present `public/models` folder were not modified.

Validation: 22 Python tests passed, including source hash and GLB roundtrip/material/bounds checks. TypeScript, existing simulation checks and production build passed. Browser validation at port 3000 covers city loading, imported geometry/materials, desktop/mobile views, selection, focus/reset, layer visibility and optional-asset failure without losing the city. Logs are `processing/citadel-user-import.log`, `processing/citadel-user-build.log`, and `processing/citadel-user-browser.log`; screenshots are in `.browser-test/citadel-*.png`.
