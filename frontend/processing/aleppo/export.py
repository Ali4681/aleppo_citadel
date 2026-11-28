import json
import numpy as np


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')


def write_sparse(path, records):
    # x,y,nz,building_index: signed little-endian int32, no unsafe pickle.
    data = np.asarray(records, dtype='<i4').reshape(-1,4)
    np.savez_compressed(path, columns=data)
    return len(data)
