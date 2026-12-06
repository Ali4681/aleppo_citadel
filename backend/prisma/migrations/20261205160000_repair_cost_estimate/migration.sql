-- Automatic repair-cost ESTIMATE on assessments (advice only; the official cost stays on the building, set by the
-- cost estimator). Columns map to the spec's estimated_cost_low / _high / estimated_cost / estimate_inputs / estimate_version.
-- AlterTable
ALTER TABLE "assessments" ADD COLUMN     "estimatedCostLow" DECIMAL(14,2),
ADD COLUMN     "estimatedCostHigh" DECIMAL(14,2),
ADD COLUMN     "estimatedCost" DECIMAL(14,2),
ADD COLUMN     "estimateInputs" JSONB,
ADD COLUMN     "estimateVersion" INTEGER;

-- PLACEHOLDER estimate settings (src/estimate/estimate.math.ts DEFAULT_ESTIMATE_CONFIG): replace them in
-- Settings → Repair cost estimate. "placeholder" turns false on the first save.
INSERT INTO "settings" ("key", "value", "updatedAt") VALUES ('costEstimate', '{
  "version": 1, "placeholder": true, "currency": "USD", "unitCostPerSqm": 300,
  "usageFactors": { "RESIDENTIAL": 1, "COMMERCIAL": 1.1, "MIXED_USE": 1.05, "RELIGIOUS": 1.3, "EDUCATIONAL": 1.2, "HEALTHCARE": 1.5, "INDUSTRIAL": 0.9, "GOVERNMENT": 1.2, "CULTURAL": 1.3, "STORAGE": 0.7, "OTHER": 1 },
  "heritageFactor": 1.6, "normalFactor": 1, "updatedAt": null, "updatedBy": null
}'::jsonb, CURRENT_TIMESTAMP) ON CONFLICT ("key") DO NOTHING;
