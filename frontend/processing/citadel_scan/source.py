import base64
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path

import numpy as np


@dataclass
class Part:
    name: str
    vertices: np.ndarray
    faces: np.ndarray
    normals: np.ndarray
    rgb: np.ndarray


def sha256(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def discover(folder):
    candidates = sorted(Path(folder).glob('*.gltf')) + sorted(Path(folder).glob('*.glb'))
    if len(candidates) != 1:
        raise ValueError(f'Expected one GLTF/GLB in {folder}, found {len(candidates)}')
    return candidates[0]


def coloured_geometries(tree):
    result = []
    def walk(value):
        if isinstance(value, dict):
            geometry = value.get('osg.Geometry')
            if geometry and 'Color' in geometry.get('VertexAttributeList', {}):
                result.append(geometry)
            for child in value.values():
                walk(child)
        elif isinstance(value, list):
            for child in value:
                walk(child)
    walk(tree)
    return result


def read_source(folder):
    folder = Path(folder)
    path = discover(folder)
    if path.suffix != '.gltf':
        raise ValueError('This recovery path requires the supplied GLTF and local OSGJS sidecar')
    tree = json.loads(path.read_text(encoding='utf-8'))
    if len(tree.get('buffers', [])) != 1:
        raise ValueError('Expected one embedded buffer in the local conversion')
    uri = tree['buffers'][0].pop('uri')
    if not uri.startswith('data:application/octet-stream;base64,'):
        raise ValueError('Expected the locally embedded geometry buffer')
    buffer = base64.b64decode(uri.split(',', 1)[1], validate=True)
    del uri
    if len(buffer) != tree['buffers'][0]['byteLength']:
        raise ValueError('Embedded buffer size mismatch')
    colour_nodes = coloured_geometries(json.loads((folder/'file.osgjs').read_text(encoding='utf-8')))
    if len(colour_nodes) != len(tree['meshes']):
        raise ValueError('OSG colour / GLTF mesh correspondence is not one-to-one')
    types = {5126: '<f4', 5125: '<u4', 5123: '<u2', 5121: 'u1'}
    def accessor(index):
        record = tree['accessors'][index]
        view = tree['bufferViews'][record['bufferView']]
        width = {'VEC3': 3, 'VEC4': 4, 'SCALAR': 1}[record['type']]
        if view.get('byteStride'):
            raise ValueError('Interleaved source attributes require an explicit decoder')
        return np.frombuffer(buffer, dtype=types[record['componentType']],
                             count=record['count']*width,
                             offset=view.get('byteOffset', 0)+record.get('byteOffset', 0)).reshape(-1, width)
    parts = []
    with (folder/'model_file.bin').open('rb') as raw:
        for index, (mesh, colour_node) in enumerate(zip(tree['meshes'], colour_nodes, strict=True)):
            if len(mesh['primitives']) != 1:
                raise ValueError('Expected one primitive per supplied mesh')
            primitive = mesh['primitives'][0]
            vertices = accessor(primitive['attributes']['POSITION'])
            faces = accessor(primitive['indices']).reshape(-1, 3)
            normals = accessor(primitive['attributes']['NORMAL'])
            descriptor = colour_node['VertexAttributeList']['Color']
            storage = descriptor['Array']['Uint8Array']
            if storage['File'] != 'model_file.bin' or storage['Size'] != len(vertices) or descriptor['ItemSize'] != 4:
                raise ValueError(f'Colour correspondence mismatch: mesh {index}')
            raw.seek(storage['Offset'])
            colours = np.frombuffer(raw.read(len(vertices)*4), dtype=np.uint8).reshape(-1, 4)
            if len(colours) != len(vertices) or not np.isfinite(vertices).all() or faces.max() >= len(vertices):
                raise ValueError(f'Invalid source primitive: {index}')
            # The source fourth byte is zero padding, not transparent surface opacity.
            if np.any(colours[:, 3] != 0):
                raise ValueError('Unexpected source colour alpha; inspect before exporting')
            parts.append(Part(mesh.get('name', f'mesh_{index}'), vertices, faces, normals, colours[:, :3].copy()))
    if tree.get('textures') or tree.get('materials') or tree.get('images'):
        raise ValueError('Unexpected textured material in this vertex-colour recovery source')
    return parts, json.loads((folder/'info.json').read_text(encoding='utf-8'))
