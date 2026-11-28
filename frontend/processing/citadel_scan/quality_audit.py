"""Read-only quality audit of every local source mesh and its recovered colours."""
import argparse
import json
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
from citadel_scan.source import read_source, discover, sha256


def inspect(folder):
    folder = Path(folder)
    parts, info = read_source(folder)
    meshes = []
    low = np.full(3, np.inf); high = -low
    for part in parts:
        vertices, faces = part.vertices, part.faces
        low = np.minimum(low, vertices.min(axis=0)); high = np.maximum(high, vertices.max(axis=0))
        a, b, c = (vertices[faces[:, i]] for i in range(3))
        zero_area = np.linalg.norm(np.cross(b-a, c-a), axis=1) < 1e-10
        edges = np.sort(faces[:, [[0,1],[1,2],[2,0]]].reshape(-1,2), axis=1)
        _, incidence = np.unique(edges, axis=0, return_counts=True)
        unique_faces = np.unique(np.sort(faces, axis=1), axis=0)
        lengths = np.linalg.norm(part.normals, axis=1)
        meshes.append({'name': part.name, 'vertices': len(vertices), 'triangles': len(faces),
                       'finite_positions': bool(np.isfinite(vertices).all()),
                       'finite_normals': bool(np.isfinite(part.normals).all()),
                       'degenerate_triangles': int(zero_area.sum()),
                       'duplicate_triangles': int(len(faces)-len(unique_faces)),
                       'boundary_edges': int((incidence == 1).sum()),
                       'nonmanifold_edges': int((incidence > 2).sum()),
                       'normal_length_range': [float(lengths.min()), float(lengths.max())],
                       'rgb_range': [part.rgb.min(axis=0).tolist(), part.rgb.max(axis=0).tolist()],
                       'bounds': [vertices.min(axis=0).tolist(), vertices.max(axis=0).tolist()]})
    source = discover(folder)
    return {'source': source.as_posix(), 'source_sha256': sha256(source), 'author_info': info,
            'source_bytes': source.stat().st_size, 'meshes': meshes, 'mesh_count': len(meshes),
            'triangles': sum(row['triangles'] for row in meshes), 'vertices': sum(row['vertices'] for row in meshes),
            'materials': 0, 'image_textures': 0, 'uv_sets': 0, 'recovered_colour_arrays': len(parts),
            'bounds': [low.tolist(), high.tolist()], 'extents': (high-low).tolist(),
            'bounds_center': ((low+high)/2).tolist(),
            'axes': 'Supplied GLTF: Y up; horizontal X/-Z was checked against mapped control outlines.',
            'quality_note': 'Source chunks are open photogrammetric surfaces. Per-chunk boundary edges include partition seams; they are not by themselves evidence of missing architecture. No hole filling or invented surface reconstruction is performed.',
            'colour_note': 'The GLTF conversion omitted COLOR_0. Original Uint8 RGB is recovered from the matching local OSG arrays; the all-zero fourth byte is padding, not transparency.'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', default='sketchfab-cli/downloads/Citadel_of_Aleppo____قلعة_حلب-d7a4b94f')
    parser.add_argument('--output', default='processing/output-local-citadel-inspection/quality.json')
    args = parser.parse_args()
    result = inspect(args.input)
    path = Path(args.output); path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({'meshes': result['mesh_count'], 'vertices': result['vertices'], 'triangles': result['triangles'],
                      'degenerate_triangles': sum(row['degenerate_triangles'] for row in result['meshes']),
                      'duplicate_triangles': sum(row['duplicate_triangles'] for row in result['meshes'])}))
