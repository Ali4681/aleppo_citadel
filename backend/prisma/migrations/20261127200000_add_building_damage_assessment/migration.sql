ALTER TABLE "Building"
  ADD COLUMN "damagePercent" INTEGER,
  ADD COLUMN "repairCost" DECIMAL(14,2),
  ADD COLUMN "costCurrency" VARCHAR(3);

ALTER TABLE "Building"
  ADD CONSTRAINT "Building_damagePercent_range" CHECK ("damagePercent" IS NULL OR ("damagePercent" >= 0 AND "damagePercent" <= 100)),
  ADD CONSTRAINT "Building_repairCost_nonnegative" CHECK ("repairCost" IS NULL OR "repairCost" >= 0);
