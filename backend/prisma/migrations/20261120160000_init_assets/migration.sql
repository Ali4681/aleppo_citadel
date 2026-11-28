-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('PLANNED', 'ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'DAMAGED', 'DESTROYED', 'DECOMMISSIONED');

-- CreateEnum
CREATE TYPE "AssetCondition" AS ENUM ('EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'CRITICAL', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "BuildingUse" AS ENUM ('RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'RELIGIOUS', 'EDUCATIONAL', 'HEALTHCARE', 'INDUSTRIAL', 'GOVERNMENT', 'CULTURAL', 'STORAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "BuildingMaterial" AS ENUM ('STONE', 'LIMESTONE', 'BASALT', 'BRICK', 'CONCRETE', 'REINFORCED_CONCRETE', 'STEEL', 'MUD_BRICK', 'MIXED', 'OTHER', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "RoadClass" AS ENUM ('MOTORWAY', 'TRUNK', 'PRIMARY', 'SECONDARY', 'TERTIARY', 'RESIDENTIAL', 'LIVING_STREET', 'SERVICE', 'PEDESTRIAN', 'FOOTWAY', 'TRACK', 'OTHER');

-- CreateEnum
CREATE TYPE "RoadSurface" AS ENUM ('ASPHALT', 'CONCRETE', 'PAVING_STONES', 'COBBLESTONE', 'GRAVEL', 'DIRT', 'SAND', 'UNPAVED', 'OTHER', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "UtilityType" AS ENUM ('WATER', 'WASTEWATER', 'STORMWATER', 'ELECTRICITY', 'TELECOMMUNICATIONS');

-- CreateEnum
CREATE TYPE "NetworkAssetKind" AS ENUM ('PIPE', 'CONDUIT', 'CABLE', 'OVERHEAD_LINE', 'CHANNEL');

-- CreateEnum
CREATE TYPE "NetworkNodeKind" AS ENUM ('JUNCTION', 'MANHOLE', 'VALVE', 'HYDRANT', 'PUMP', 'TANK', 'RESERVOIR', 'WELL', 'INTAKE', 'OUTFALL', 'DRAIN', 'CATCH_BASIN', 'POLE', 'TRANSFORMER', 'SUBSTATION', 'CABINET', 'HANDHOLE', 'TOWER', 'GENERATOR', 'METER', 'OTHER');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'RESTORE');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'EDITOR');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'EDITOR',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Building" (
    "id" UUID NOT NULL,
    "externalId" TEXT,
    "source" TEXT,
    "name" TEXT,
    "nameAr" TEXT,
    "use" "BuildingUse" NOT NULL DEFAULT 'OTHER',
    "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "condition" "AssetCondition" NOT NULL DEFAULT 'UNKNOWN',
    "material" "BuildingMaterial" NOT NULL DEFAULT 'UNKNOWN',
    "levels" INTEGER,
    "heightMeters" DECIMAL(8,2),
    "footprintAreaSqm" DECIMAL(12,2),
    "constructionYear" INTEGER,
    "address" TEXT,
    "district" TEXT,
    "heritageProtected" BOOLEAN NOT NULL DEFAULT false,
    "damageNotes" TEXT,
    "inspectionDate" DATE,
    "nextInspectionDate" DATE,
    "geometry" JSONB NOT NULL,
    "minLongitude" DECIMAL(11,8) NOT NULL,
    "minLatitude" DECIMAL(10,8) NOT NULL,
    "maxLongitude" DECIMAL(11,8) NOT NULL,
    "maxLatitude" DECIMAL(10,8) NOT NULL,
    "properties" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Building_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Road" (
    "id" UUID NOT NULL,
    "externalId" TEXT,
    "source" TEXT,
    "name" TEXT,
    "nameAr" TEXT,
    "roadClass" "RoadClass" NOT NULL DEFAULT 'RESIDENTIAL',
    "surface" "RoadSurface" NOT NULL DEFAULT 'UNKNOWN',
    "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "condition" "AssetCondition" NOT NULL DEFAULT 'UNKNOWN',
    "lanes" INTEGER,
    "widthMeters" DECIMAL(7,2),
    "speedLimitKph" INTEGER,
    "oneWay" BOOLEAN NOT NULL DEFAULT false,
    "lit" BOOLEAN,
    "addressFrom" TEXT,
    "addressTo" TEXT,
    "district" TEXT,
    "lastInspectedAt" TIMESTAMP(3),
    "geometry" JSONB NOT NULL,
    "minLongitude" DECIMAL(11,8) NOT NULL,
    "minLatitude" DECIMAL(10,8) NOT NULL,
    "maxLongitude" DECIMAL(11,8) NOT NULL,
    "maxLatitude" DECIMAL(10,8) NOT NULL,
    "properties" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Road_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UtilityNetwork" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "utilityType" "UtilityType" NOT NULL,
    "operator" TEXT,
    "description" TEXT,
    "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "district" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "UtilityNetwork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkNode" (
    "id" UUID NOT NULL,
    "networkId" UUID NOT NULL,
    "externalId" TEXT,
    "name" TEXT,
    "nodeKind" "NetworkNodeKind" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "condition" "AssetCondition" NOT NULL DEFAULT 'UNKNOWN',
    "elevationM" DECIMAL(9,3),
    "installDate" DATE,
    "lastInspectedAt" TIMESTAMP(3),
    "geometry" JSONB NOT NULL,
    "minLongitude" DECIMAL(11,8) NOT NULL,
    "minLatitude" DECIMAL(10,8) NOT NULL,
    "maxLongitude" DECIMAL(11,8) NOT NULL,
    "maxLatitude" DECIMAL(10,8) NOT NULL,
    "properties" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "NetworkNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkSegment" (
    "id" UUID NOT NULL,
    "networkId" UUID NOT NULL,
    "externalId" TEXT,
    "name" TEXT,
    "assetKind" "NetworkAssetKind" NOT NULL DEFAULT 'PIPE',
    "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "condition" "AssetCondition" NOT NULL DEFAULT 'UNKNOWN',
    "fromNodeId" UUID,
    "toNodeId" UUID,
    "material" TEXT,
    "diameterMm" DECIMAL(8,2),
    "lengthMeters" DECIMAL(12,2),
    "depthMeters" DECIMAL(8,2),
    "slopePercent" DECIMAL(7,3),
    "pressureBar" DECIMAL(8,2),
    "capacity" DECIMAL(12,3),
    "capacityUnit" TEXT,
    "voltageKv" DECIMAL(8,3),
    "phases" INTEGER,
    "fiberCount" INTEGER,
    "bandwidthMbps" DECIMAL(12,2),
    "installDate" DATE,
    "lastInspectedAt" TIMESTAMP(3),
    "district" TEXT,
    "geometry" JSONB NOT NULL,
    "minLongitude" DECIMAL(11,8) NOT NULL,
    "minLatitude" DECIMAL(10,8) NOT NULL,
    "maxLongitude" DECIMAL(11,8) NOT NULL,
    "maxLatitude" DECIMAL(10,8) NOT NULL,
    "properties" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "NetworkSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "action" "AuditAction" NOT NULL,
    "entityType" TEXT NOT NULL DEFAULT 'unknown',
    "entityId" UUID,
    "actor" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "buildingId" UUID,
    "roadId" UUID,
    "networkSegmentId" UUID,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_isActive_idx" ON "User"("role", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Building_externalId_key" ON "Building"("externalId");

-- CreateIndex
CREATE INDEX "Building_status_condition_idx" ON "Building"("status", "condition");

-- CreateIndex
CREATE INDEX "Building_district_idx" ON "Building"("district");

-- CreateIndex
CREATE INDEX "Building_use_idx" ON "Building"("use");

-- CreateIndex
CREATE INDEX "Building_deletedAt_idx" ON "Building"("deletedAt");

-- CreateIndex
CREATE INDEX "Building_minLongitude_minLatitude_maxLongitude_maxLatitude_idx" ON "Building"("minLongitude", "minLatitude", "maxLongitude", "maxLatitude");

-- CreateIndex
CREATE UNIQUE INDEX "Road_externalId_key" ON "Road"("externalId");

-- CreateIndex
CREATE INDEX "Road_roadClass_status_idx" ON "Road"("roadClass", "status");

-- CreateIndex
CREATE INDEX "Road_district_idx" ON "Road"("district");

-- CreateIndex
CREATE INDEX "Road_deletedAt_idx" ON "Road"("deletedAt");

-- CreateIndex
CREATE INDEX "Road_minLongitude_minLatitude_maxLongitude_maxLatitude_idx" ON "Road"("minLongitude", "minLatitude", "maxLongitude", "maxLatitude");

-- CreateIndex
CREATE INDEX "UtilityNetwork_utilityType_status_idx" ON "UtilityNetwork"("utilityType", "status");

-- CreateIndex
CREATE INDEX "UtilityNetwork_district_idx" ON "UtilityNetwork"("district");

-- CreateIndex
CREATE INDEX "UtilityNetwork_deletedAt_idx" ON "UtilityNetwork"("deletedAt");

-- CreateIndex
CREATE INDEX "NetworkNode_networkId_nodeKind_status_idx" ON "NetworkNode"("networkId", "nodeKind", "status");

-- CreateIndex
CREATE INDEX "NetworkNode_deletedAt_idx" ON "NetworkNode"("deletedAt");

-- CreateIndex
CREATE INDEX "NetworkNode_minLongitude_minLatitude_maxLongitude_maxLatitu_idx" ON "NetworkNode"("minLongitude", "minLatitude", "maxLongitude", "maxLatitude");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkNode_networkId_externalId_key" ON "NetworkNode"("networkId", "externalId");

-- CreateIndex
CREATE INDEX "NetworkSegment_networkId_status_condition_idx" ON "NetworkSegment"("networkId", "status", "condition");

-- CreateIndex
CREATE INDEX "NetworkSegment_fromNodeId_idx" ON "NetworkSegment"("fromNodeId");

-- CreateIndex
CREATE INDEX "NetworkSegment_toNodeId_idx" ON "NetworkSegment"("toNodeId");

-- CreateIndex
CREATE INDEX "NetworkSegment_deletedAt_idx" ON "NetworkSegment"("deletedAt");

-- CreateIndex
CREATE INDEX "NetworkSegment_minLongitude_minLatitude_maxLongitude_maxLat_idx" ON "NetworkSegment"("minLongitude", "minLatitude", "maxLongitude", "maxLatitude");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkSegment_networkId_externalId_key" ON "NetworkSegment"("networkId", "externalId");

-- CreateIndex
CREATE INDEX "AuditEvent_buildingId_createdAt_idx" ON "AuditEvent"("buildingId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_roadId_createdAt_idx" ON "AuditEvent"("roadId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_networkSegmentId_createdAt_idx" ON "AuditEvent"("networkSegmentId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_entityType_entityId_createdAt_idx" ON "AuditEvent"("entityType", "entityId", "createdAt");

-- AddForeignKey
ALTER TABLE "NetworkNode" ADD CONSTRAINT "NetworkNode_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "UtilityNetwork"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkSegment" ADD CONSTRAINT "NetworkSegment_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "UtilityNetwork"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkSegment" ADD CONSTRAINT "NetworkSegment_fromNodeId_fkey" FOREIGN KEY ("fromNodeId") REFERENCES "NetworkNode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkSegment" ADD CONSTRAINT "NetworkSegment_toNodeId_fkey" FOREIGN KEY ("toNodeId") REFERENCES "NetworkNode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_roadId_fkey" FOREIGN KEY ("roadId") REFERENCES "Road"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_networkSegmentId_fkey" FOREIGN KEY ("networkSegmentId") REFERENCES "NetworkSegment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

