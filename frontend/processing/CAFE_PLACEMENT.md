# Citadel cafe display correction

The user identified the cafe as in front of the stair foot and to its right.
`w1095630265` (القلعة كافيه) previously overlapped the entrance corridor of the
imported model. This adjustment moves its voxel geometry, label, selection and
search destination together, with ground height zero.

Right means looking uphill toward the castle. The display anchor is 25 m
outward from the imported stair-corridor foot and 35 m to its right. These offsets
are an interpretive implementation of the user's description, not surveyed
coordinates. The script uses the existing imported model transform and corridor
controls from `import_user_model.py`. The citadel stays in place.

Regenerate from the repository root:

```powershell
processing/.venv/Scripts/python processing/correct_cafe_placement.py
node scripts/test-cafe-placement.mjs
```

`public/citadel/cafe-placement.json` records the offset and exact verified source
vertex spans for 1, 2 and 5 m models. Existing adjustment files receive timestamped
backups on regeneration. The viewer checks each span's SHA256 before translating
the vertices in memory. Original city binaries, GeoJSON, roads, networks and the
homepage are unchanged. Regenerate after changing the city or imported citadel.
The cafe info panel identifies this display correction separately from source tags.
