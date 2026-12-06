-- The damage classifier's confidence gate: P(severe) of the combined suggestion and whether its top class reached the
-- model's confidence threshold (aiOverridden is only set for confident suggestions).
-- AlterTable
ALTER TABLE "assessments" ADD COLUMN     "aiConfident" BOOLEAN,
ADD COLUMN     "aiSevereProbability" DOUBLE PRECISION;
