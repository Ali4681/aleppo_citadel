-- Network outage analysis: which node of each network serves a building (written by npm run db:link-networks)
-- and nodes an administrator marked as service sources. The analysis itself never writes data.

-- CreateTable
CREATE TABLE "building_network_links" (
    "buildingId" UUID NOT NULL,
    "utilityType" "UtilityType" NOT NULL,
    "nodeId" UUID NOT NULL,
    "distanceM" DOUBLE PRECISION NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "building_network_links_pkey" PRIMARY KEY ("buildingId","utilityType")
);

-- CreateTable
CREATE TABLE "network_sources" (
    "nodeId" UUID NOT NULL,
    "markedById" UUID,
    "markedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "network_sources_pkey" PRIMARY KEY ("nodeId")
);

-- CreateIndex
CREATE INDEX "building_network_links_nodeId_idx" ON "building_network_links"("nodeId");

-- CreateIndex
CREATE INDEX "building_network_links_utilityType_idx" ON "building_network_links"("utilityType");

-- AddForeignKey
ALTER TABLE "building_network_links" ADD CONSTRAINT "building_network_links_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "building_network_links" ADD CONSTRAINT "building_network_links_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "NetworkNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "network_sources" ADD CONSTRAINT "network_sources_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "NetworkNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

