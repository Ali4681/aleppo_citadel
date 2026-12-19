# Test fixtures

Files the backend tests read. None of them is used by the running product.

| File | What it is | Source |
| --- | --- | --- |
| `neighbourhoods.geojson` | **Placeholder.** Two simple boxes named القلعة and حي الكلاسة, so the test database has neighbourhoods for area scoping and district assignment. Not real boundaries. | Made for the tests |
| `photos/building-intact-1.jpg`, `building-partial-1.jpg`, `building-partial-2.jpg`, `building-severe-1.jpg`, `building-severe-2.jpg` | Real damaged-building photos, resized to 320 px wide | CrisisMMD (see below) |
| `photos/blank-white.jpg` | Plain white image: refused before the model runs | Generated |
| `photos/too-small.jpg` | 40 × 30 image: refused as too small | Generated |
| `photos/sky-not-building.jpg` | Blurred sky gradient: the fake building gate scores it as "not a building" | Generated |
| `operator-logo.png` | Small logo for the telecom operator upload | Generated |
| `models/damage/model_config.json` | **Placeholder** model config with no `damage.onnx` beside it: tests that the service reports "unavailable" | Made for the tests |
| `models/building_gate/gate_config.json` | **Placeholder** gate config with no `.onnx` beside it: same, for the building gate | Made for the tests |

## Photo licence

The five building photos come from **CrisisMMD: Multimodal Twitter Datasets from Natural Disasters**
(Alam, Ofli and Imran, ICWSM 2018), <https://crisisnlp.qcri.org/crisismmd>, under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). They were resized; nothing else was changed.
NonCommercial and ShareAlike apply to these files: if the repository is ever used commercially, replace them with your
own photos (any five clear building photos work; the tests check behaviour, not what the model says about each one).

## How the tests use them

The tests run with fake models (`test/support/fake-ai.ts`): the damage result is fixed ("severe") and the building gate
looks only at image sharpness, so the photos must be sharp. A photo replacing one of them should measure a sharpness of
at least 2 (the current ones measure 4.2 or more); a new "not a building" photo should be blurred.
`src/ai/ai.models.spec.ts` runs the real damage model on these photos when `models/damage/damage.onnx` is present, and
skips with a notice when it is not.
