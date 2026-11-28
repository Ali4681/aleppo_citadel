"""Compact standard GLB with original photographic vertex colours, no image assets."""
import json
import struct
import numpy as np


def linear_colours(rgb):
    value = np.asarray(rgb, dtype=np.float64) / 255
    linear = np.where(value <= .04045, value / 12.92, ((value + .055) / 1.055)**2.4)
    return np.round(linear * 65535).astype('<u2')


def write_glb(path, parts):
    tree = {'asset': {'version': '2.0', 'generator': 'Aleppo local scan pipeline'},
            'extensionsUsed': ['KHR_materials_unlit', 'KHR_mesh_quantization'],
            'extensionsRequired': ['KHR_mesh_quantization'],
            'materials': [{'name': 'Original scan vertex colours', 'doubleSided': True,
                           'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0, 'roughnessFactor': 1},
                           'extensions': {'KHR_materials_unlit': {}}}],
            'accessors': [], 'bufferViews': [], 'meshes': [], 'nodes': [], 'scenes': [{'nodes': []}], 'scene': 0}
    binary = bytearray()
    def attribute(array, component, kind, target, normalized=False, stride=None, bounds=False):
        while len(binary) % 4:
            binary.append(0)
        offset = len(binary)
        binary.extend(np.ascontiguousarray(array).tobytes())
        view = {'buffer': 0, 'byteOffset': offset, 'byteLength': len(binary)-offset, 'target': target}
        if stride:
            view['byteStride'] = stride
        index = len(tree['bufferViews']); tree['bufferViews'].append(view)
        record = {'bufferView': index, 'componentType': component, 'count': len(array), 'type': kind}
        if normalized:
            record['normalized'] = True
        if bounds:
            record.update(min=array.min(axis=0).tolist(), max=array.max(axis=0).tolist())
        index = len(tree['accessors']); tree['accessors'].append(record)
        return index
    for name, vertices, faces, normals, rgb in parts:
        if not len(faces):
            continue
        positions = np.asarray(vertices, dtype='<f4')
        normal = np.zeros((len(vertices), 4), dtype=np.int8)
        normal[:, :3] = np.round(np.clip(normals, -1, 1)*127).astype(np.int8)
        colour = np.zeros((len(vertices), 4), dtype='<u2')
        colour[:, :3] = linear_colours(rgb)
        pos = attribute(positions, 5126, 'VEC3', 34962, bounds=True)
        nrm = attribute(normal, 5120, 'VEC3', 34962, True, 4)
        col = attribute(colour, 5123, 'VEC3', 34962, True, 8)
        small = len(vertices) <= 65535
        indices = attribute(np.asarray(faces, dtype='<u2' if small else '<u4').reshape(-1), 5123 if small else 5125, 'SCALAR', 34963)
        index = len(tree['meshes'])
        tree['meshes'].append({'name': name, 'primitives': [{'attributes': {'POSITION': pos, 'NORMAL': nrm, 'COLOR_0': col},
                                                          'indices': indices, 'material': 0, 'mode': 4}]})
        tree['nodes'].append({'mesh': index, 'name': name}); tree['scenes'][0]['nodes'].append(index)
    tree['buffers'] = [{'byteLength': len(binary)}]
    encoded = json.dumps(tree, separators=(',', ':')).encode('utf-8')
    encoded += b' ' * (-len(encoded) % 4)
    binary += b'\0' * (-len(binary) % 4)
    with path.open('wb') as stream:
        stream.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(encoded) + 8 + len(binary)))
        stream.write(struct.pack('<II', len(encoded), 0x4E4F534A)); stream.write(encoded)
        stream.write(struct.pack('<II', len(binary), 0x004E4942)); stream.write(binary)
    return tree
