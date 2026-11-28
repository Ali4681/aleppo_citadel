ALTER TABLE "UtilityNetwork"
  ADD COLUMN "geometry" JSONB,
  ADD COLUMN "minLongitude" DECIMAL(11,8),
  ADD COLUMN "minLatitude" DECIMAL(10,8),
  ADD COLUMN "maxLongitude" DECIMAL(11,8),
  ADD COLUMN "maxLatitude" DECIMAL(10,8);

CREATE INDEX "UtilityNetwork_minLongitude_minLatitude_maxLongitude_maxLatitude_idx"
  ON "UtilityNetwork"("minLongitude", "minLatitude", "maxLongitude", "maxLatitude");
