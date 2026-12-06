# Building gate model files

Every assessment photo is checked on upload, **before** it is stored or classified by the damage model: a photo
that does not show a building (a selfie, a crowd, a car, food, a screenshot, a blank or black frame) is refused with
`422 NOT_A_BUILDING`, is not stored, and only the refusal is logged (who, when, score, why; never the image). Admins
see the log and set the threshold in Settings → AI.

It is CLIP ViT-B/32 (`openai/clip-vit-base-patch32`) used zero-shot: no training, no external service, run in-process
with onnxruntime-node (`src/ai/building-gate.service.ts`). It is the same model the dataset build used to drop
non-building CrisisMMD photos.

| File | What it is |
|---|---|
| `building_gate.onnx` | CLIP's image encoder, FP32 (≈ 335 MB): `pixel_values` [N,3,224,224] → `image_embeds` [N,512], L2-normalised |
| `gate_config.json` | Prompts, their precomputed text embeddings, logit scale, preprocessing, default threshold, version |
| `export_report.json` | ONNX vs PyTorch check and the reference scores used for the Node parity check |
| `eval_labels.json` | Hand labels: test-split photos that show no building (or only in the background) |
| `eval_report.json` | The last `npm run ai:eval-gate` |

`building_gate.onnx` is **not** committed: at about 335 MB it is over GitHub's 100 MB file limit. Copy it into this
folder by hand on each machine (or make it with the export script below). The JSON files here are committed. To use
another folder, set `AI_GATE_DIR`.

**Without the files** (or if they fail to load, or the model fails on one photo) the API logs a warning and lets
the photo through: uploads work exactly as before the gate. `GET /api/v1/ai/status` reports
`gate: { available, threshold }`.

## Making the files

The export script is kept outside this repository, in the separate dataset project (`<dataset>` below):

```
<dataset>/.venv/Scripts/python <dataset>/tools/export_clip_gate.py --images <dataset>/merged/test
```

It writes straight into this folder (use `--out-dir` for another), from the Hugging Face cache (`HF_HUB_OFFLINE=1`),
and checks on 24 real photos that the ONNX embeddings plus the stored text embeddings and scale reproduce
`CLIPModel(...).logits_per_image.softmax(-1)` (max accept-mass difference 2e-6). Restart the API afterwards.

## How a photo is scored

1. Checks before the model, on the upright photo: shorter side < 128 px → `too_small`; 64×64 greyscale standard
   deviation < 4 → `blank`; 98th-percentile brightness < 24 → `too_dark`. None of the 300 test photos fails them.
2. CLIP preprocessing as Hugging Face does it: shorter side to 224 (bicubic, long side rounded down), centre crop 224
   (offset rounded down), CLIP mean/std. Node vs PyTorch accept mass on 24 photos: max difference 0.009.
3. `softmax(logit_scale · image · text)` over all 25 prompts; **score = summed probability of the 11 building
   prompts**; accepted when score ≥ threshold.

Building prompts: a photo of a building · a damaged building · a destroyed building · a collapsed building · rubble of a
building · a close-up of a cracked wall · a damaged facade · a stone wall of an old building · the inside of a damaged
room · a damaged roof · a building in a narrow old street.

Other prompts: a selfie · a person · a group of people · a car · food · an animal · a screenshot of a phone · a document
or text · a map · the sky · a tree · an empty road · a blank or dark photo · a blurry photo.

## Threshold: 0.35 (measured, 2026-12-05)

`npm run ai:eval-gate` runs the API's own code on 100 test photos per class (re-encoded as an upload is stored).

**The test split is not all buildings.** EIDSeg photos labelled "no damage" (their masks have no damaged pixels)
include selfies, crowds and dogs. They were labelled by hand (`eval_labels.json`, every test photo scoring below 0.6:
52 show no building, 7 show one only in the background) and are counted as photos the gate *should* refuse.

At the default **0.35**, 100 photos per class (300; 43 show no building, 6 borderline):

| | n | passed |
|---|---|---|
| Building photos, all | 251 | **98.8 %** (3 refused) |
| intact | 57 | 96.5 % |
| partial | 94 | 98.9 % |
| severe | 100 | 100 % |
| Photos with no building (selfies, crowds…), labelled* | 43 | 2.3 % (97.7 % refused) |
| Synthetic white / black / grey / lens cap / 100×80 | 5 | 0 (all refused) |

\* Only photos scoring below 0.6 were labelled, so this refusal rate is an **upper bound**: a non-building photo
scoring 0.6 or more was never labelled and counts as a building photo that passed (see "What gets through" below).

Raw rates (every test photo counted as a building photo, whatever it shows), 100 per class: 0.35 → intact 58 %,
partial 96 %, severe 100 %; 0.5 → intact 51 %, partial 96 %, severe 100 %. The low intact rate is the non-building
photos in that class. Counting the 6 borderline photos as building photos: 4 of 257 refused (1.6 %).

On the whole test split (641 building photos, scored in Python) 0.78 % of building photos are refused at 0.35.

The three refused building photos are crowds in front of buildings (top prompt "a group of people") and a flooded
street with cars ("a car"). The damage classes pass at 99–100 %.

| Threshold | Building photos passed | No-building photos refused (upper bound) |
|---|---|---|
| 0.20 | 100 % | 79 % |
| 0.30 | 99.2 % | 91 % |
| **0.35** | **98.8 %** | **98 %** |
| 0.40 | 98.0 % | 98 % |
| 0.50 (first choice) | 97.2 % | 100 % |
| 0.60 | 96.4 % | 100 % |

0.5 refused 2.8 % of building photos in this sample (1.4 % over the whole split), above the 2 % target, so the
default was lowered to 0.35. The prompts were left as specified. Adding "a house" and "an apartment building" to the
building prompts would refuse fewer building photos (0.9 % at 0.5 on the whole split) but also fewer non-building ones
(92 % instead of 94 %). Adding "people in front of a building" lets most crowd photos through (60 % refused), so it was
not used.

## What gets through

A look at the 30 intact EIDSeg photos that pass at 0.35 found about 9 with no building as the subject: rescue crowds,
relief tents, a cracked road, an overturned truck, police at a gate, a "pray for Nepal" graphic. All but one score
0.77 or more, so no threshold stops them: the "damaged / collapsed building" prompts also match disaster scenes
without a building. The gate reliably stops everyday non-building photos (selfies, people, animals, food, screenshots,
documents, blank or black frames); it does not stop disaster scenes. Reject prompts such as "a cracked road", "a crowd
of rescue workers" or "a vehicle accident" might help; they are not in the prompt list and were not measured.

The CrisisMMD photos the dataset build's own CLIP filter removed are a rough negative set (some show damaged houses,
flooded streets, wildfire): 27.5 % of 200 are refused at 0.35. They are not used to choose the threshold.
