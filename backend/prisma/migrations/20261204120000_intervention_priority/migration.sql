-- CreateTable
CREATE TABLE "priority_configs" (
    "id" UUID NOT NULL,
    "comparisons" JSONB NOT NULL,
    "weights" JSONB NOT NULL,
    "lambdaMax" DOUBLE PRECISION NOT NULL,
    "consistencyRatio" DOUBLE PRECISION NOT NULL,
    "usage" JSONB NOT NULL,
    "changedById" UUID,
    "changedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "priority_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "priority_scores" (
    "buildingId" UUID NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "damage" DOUBLE PRECISION NOT NULL,
    "usage" DOUBLE PRECISION NOT NULL,
    "heritage" DOUBLE PRECISION NOT NULL,
    "collapseRisk" DOUBLE PRECISION NOT NULL,
    "cost" DOUBLE PRECISION NOT NULL,
    "damagePoints" DOUBLE PRECISION NOT NULL,
    "usagePoints" DOUBLE PRECISION NOT NULL,
    "heritagePoints" DOUBLE PRECISION NOT NULL,
    "collapseRiskPoints" DOUBLE PRECISION NOT NULL,
    "costPoints" DOUBLE PRECISION NOT NULL,
    "nearMajorRoad" BOOLEAN NOT NULL,
    "costKnown" BOOLEAN NOT NULL,
    "maxCost" DOUBLE PRECISION,
    "configId" UUID,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "priority_scores_pkey" PRIMARY KEY ("buildingId")
);

-- CreateTable
CREATE TABLE "priority_evaluations" (
    "id" UUID NOT NULL,
    "sampleIds" JSONB NOT NULL,
    "expertIds" JSONB NOT NULL,
    "systemIds" JSONB NOT NULL,
    "k" INTEGER NOT NULL,
    "precision" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "configId" UUID,
    "createdById" UUID,
    "createdByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "priority_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "priority_configs_createdAt_idx" ON "priority_configs"("createdAt");

-- CreateIndex
CREATE INDEX "priority_scores_score_idx" ON "priority_scores"("score");

-- CreateIndex
CREATE INDEX "priority_evaluations_createdAt_idx" ON "priority_evaluations"("createdAt");

-- AddForeignKey
ALTER TABLE "priority_configs" ADD CONSTRAINT "priority_configs_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "priority_scores" ADD CONSTRAINT "priority_scores_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "priority_scores" ADD CONSTRAINT "priority_scores_configId_fkey" FOREIGN KEY ("configId") REFERENCES "priority_configs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "priority_evaluations" ADD CONSTRAINT "priority_evaluations_configId_fkey" FOREIGN KEY ("configId") REFERENCES "priority_configs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "priority_evaluations" ADD CONSTRAINT "priority_evaluations_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed: the default comparisons (src/priority/priority.math.ts DEFAULT_COMPARISONS) with the weights and CR computed
-- from them, and the default usage table. Scores are computed by the API at startup (PriorityService backfill).
INSERT INTO "priority_configs" ("id", "comparisons", "weights", "lambdaMax", "consistencyRatio", "usage", "changedByEmail", "createdAt")
VALUES (
  'a0000000-0000-4000-8000-000000000001',
  '[3, 2, 2, 5, 2, 2, 1, 1, 2, 2]',
  '{"damage": 0.39818867572622446, "usage": 0.19701561552283597, "heritage": 0.1522207582159989, "collapseRisk": 0.1522207582159989, "cost": 0.10035419231894185}',
  5.273604310626181,
  0.06107239076477263,
  '{"HEALTHCARE": 1, "EDUCATIONAL": 0.9, "RELIGIOUS": 0.8, "GOVERNMENT": 0.7, "CULTURAL": 0.7, "RESIDENTIAL": 0.6, "MIXED_USE": 0.55, "COMMERCIAL": 0.5, "INDUSTRIAL": 0.3, "STORAGE": 0.2, "OTHER": 0.2}',
  'system (default)',
  '2026-12-04T12:00:00Z'
);
