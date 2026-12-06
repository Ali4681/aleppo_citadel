# Damage classifier model files

The API classifies assessment photos on the server with this model (onnxruntime-node, no Python at runtime, no
external service; images never leave the server). Put **exactly these two files** in this folder
(`backend/models/damage/`), then restart the API:

| File | What it is |
|---|---|
| `damage.onnx` | The trained EfficientNet-B0 in **FP32** (not INT8: the INT8 export lost about 10 macro-F1 points in testing) |
| `model_config.json` | Classes, preprocessing, confidence threshold, model version and test metrics (format below) |

## Which `damage.onnx`

The dataset, the training notebook (Google Colab) and the export scripts are kept outside this repository, in the
separate dataset project; `<dataset>` below stands for that project's folder.

Use one of these two (both FP32, input `input` = N×3×224×224 float32, output `logits`):

1. **With heatmaps (preferred).** Run `<dataset>/tools/export_server_model.py` on the Colab checkpoint
   `best_model.pt`. It writes `damage.onnx` with a second output `cam` (class activation maps) plus
   `model_config.json`. Copy both here.
   ```
   pip install torch torchvision timm onnx onnxruntime pillow numpy
   python <dataset>/tools/export_server_model.py --checkpoint <dataset>/runs/colab_b0/best_model.pt --images <dataset>/merged/test --out-dir <dataset>/runs/colab_b0/server
   cp <dataset>/runs/colab_b0/server/damage.onnx <dataset>/runs/colab_b0/server/model_config.json backend/models/damage/
   ```
2. **Without heatmaps.** Copy the Colab run's `model_fp32.onnx` (`<dataset>/runs/colab_b0/model_fp32.onnx`) here
   as `damage.onnx` and keep the `model_config.json` that is in this folder. Suggestions work; there is no heatmap
   overlay, because that file has no `cam` output.

Never use `model_int8.onnx`.

The log then says `Damage model <version> loaded (intact / partial / severe, with heatmaps).` (or `no heatmap output`)
and `GET /api/v1/ai/status` answers
`{ "available": true, "modelVersion": "...", "classes": [...], "confidenceThreshold": 0.8, "heatmap": true, "metrics": {...} }`.

Without the files, or if they fail to load, the API logs a warning and runs in manual mode: photos are still stored,
assessments work as before, and there are no AI suggestions. Photos stored in manual mode are classified
automatically when their assessment is next submitted with the model loaded.

`damage.onnx` (16 MB) is committed (an exception to `*.onnx` in `.gitignore`), so a fresh clone has it. Other ONNX
files stay ignored. To use another folder, set `AI_MODEL_DIR`.

## `model_config.json`

```json
{
  "model_version": "damage-effb0-2026-12-04-fp32",
  "model_file": "damage.onnx",
  "architecture": "efficientnet_b0",
  "classes": ["intact", "partial", "severe"],
  "input_name": "input",
  "output_names": ["logits", "cam"],
  "input_size": 224,
  "resize_shorter": 255,
  "crop": "center",
  "mean": [0.485, 0.456, 0.406],
  "std": [0.229, 0.224, 0.225],
  "layout": "NCHW",
  "dtype": "float32",
  "confidence_threshold": 0.8,
  "test_metrics": { "n": 700, "accuracy": 0.729, "macro_f1": 0.634, "f1": { "intact": 0.626, "partial": 0.431, "severe": 0.846 } }
}
```

| Key | Meaning |
|---|---|
| `model_version` | Required. Shown in the app and the dashboard and stored with every result. |
| `model_file` | The ONNX file in this folder (default `damage.onnx`). |
| `classes` | Class names in output order. The API maps them to damage percentages: intact = 0 %, partial = 1–49 %, severe = 50–100 % (`src/ai/damage-classes.ts`). |
| `input_name` | The ONNX input name. |
| `output_names` | `[logits, cam]`. `logits` is `[N, 3]` raw scores (the API applies softmax). `cam` is optional, `[N, 3, 224, 224]`: when the model has it, the API renders the predicted class's map as a red semi-transparent PNG overlay (same pixel size as the photo, transparent outside the centre crop the model saw), stores it next to the photo and returns its link. Without it there is no heatmap. |
| `input_size`, `resize_shorter` | The photo's shorter side is resized to 255, then centre-cropped to 224 (training's eval transform). |
| `mean`, `std` | ImageNet normalisation, RGB, applied to pixel / 255. |
| `layout`, `dtype` | Must be `NCHW` and `float32`. |
| `confidence_threshold` | When the top class's probability (averaged over the assessment's photos) is below this, the app shows "Needs engineer judgement" and pre-selects no damage level. |
| `test_metrics` | Shown as-is in Settings. Measured on the 700-image test split. |

camelCase keys (`modelVersion`, `inputName`, …) are accepted too.

## Checked

With the Colab `model_fp32.onnx` as `damage.onnx`, the API's own preprocessing (sharp) on the 700 test images gives
recall intact 0.661, partial 0.437, severe 0.829 and accuracy 0.727, matching the PyTorch test results in
the run's model card (`<dataset>/runs/colab_b0/model_card.md`).
