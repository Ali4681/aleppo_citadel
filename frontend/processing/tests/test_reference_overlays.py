import importlib.util
from pathlib import Path
import numpy as np
import pytest

spec=importlib.util.spec_from_file_location('reference_overlay_builder',Path(__file__).resolve().parents[1]/'build_reference_overlays.py')
builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)


def linear(hexcolor):
    srgb=np.array([int(hexcolor[i:i+2],16)/255 for i in [1,3,5]])
    return np.round(np.where(srgb<=.04045,srgb/12.92,((srgb+.055)/1.055)**2.4)*255).astype(np.uint8)


@pytest.mark.parametrize('tags,expected',[
    ({'building':'mosque'},'#ece7d9'),
    ({'amenity':'marketplace'},'#c5b28d'),
    ({'barrier':'city_wall'},'#b9b2a2'),
    ({'ruins':'yes','building:colour':'#ffffff'},'#8a857b'),
    ({'building:colour':'#123456'},'#123456'),
])
def test_source_colour_categories(tags,expected):
    assert np.array_equal(builder.shade(tags),linear(expected))


def test_refuse_to_replace_unrelated_directory(tmp_path):
    path=tmp_path/'source';path.mkdir();(path/'input.geojson').write_text('preserve me')
    with pytest.raises(ValueError,match='unrecognized'):
        builder.run(path,True)
    assert (path/'input.geojson').read_text()=='preserve me'
