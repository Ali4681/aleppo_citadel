# Citadel visual enhancement

The original user-supplied architecture, every triangle, terrain surface and geographic registration are preserved. This is a material/UV presentation update, not a new photogrammetric scan or a verified representation of the current condition. No new damage or restoration geometry has been added.

Generic photographic PBR materials:

- [sandstone_blocks_05](https://polyhaven.com/a/sandstone_blocks_05) — Rob Tuytel.
- [brown_mud_dry](https://polyhaven.com/a/brown_mud_dry) — Rob Tuytel.

These samples were not photographed at the citadel. The viewer grades the material colours toward the user-supplied frontal and aerial reference photographs: pale neutral limestone and muted grey-brown soil, with subtle surface colour variation. The appearance profile is stored in enhanced.json and applied by citadel-appearance.ts; opening the GLB alone in another viewer shows the ungraded source textures. This is artistic colour matching, not measured reflectance. Material license: [CC0](https://polyhaven.com/license). Original architectural model: haniissa, user-supplied, original rights retained; see [SOURCES.md](SOURCES.md).

Full source URLs, SHA-256 checksums, physical texture repeats, and geometry preservation checks are recorded in enhanced.json. The original citadel.glb and citadel.json are retained and are available with the Before enhancement control.

Regenerate from the repository root:

```powershell
node processing/citadel/fetch_materials.mjs
processing/.venv/Scripts/python processing/citadel/enhance.py
```
