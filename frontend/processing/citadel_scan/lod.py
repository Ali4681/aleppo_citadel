"""Stitch source partition seams before any geometric simplification."""
import numpy as np


def weld_parts(parts):
    positions = np.concatenate([part[1] for part in parts])
    normals = np.concatenate([part[3] for part in parts])
    rgb = np.concatenate([part[4] for part in parts])
    offsets = np.cumsum([0] + [len(part[1]) for part in parts[:-1]])
    faces = np.concatenate([part[2] + offset for part, offset in zip(parts, offsets, strict=True)])
    # Exact coordinates only: do not snap distinct architectural surfaces together.
    welded, first, inverse = np.unique(positions, axis=0, return_index=True, return_inverse=True)
    return ('Connected citadel surface', welded, inverse[faces], normals[first], rgb[first]), {
        'vertices_before': len(positions), 'vertices_after': len(welded),
        'duplicate_seam_vertices': int(len(positions)-len(welded)),
        'method': 'Exact coincident-position weld before global simplification; no spatial snapping or hole filling.'}
