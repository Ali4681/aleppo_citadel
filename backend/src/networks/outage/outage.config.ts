import type { AssetCondition, AssetStatus, NetworkNodeKind, UtilityType } from '../../generated/prisma/enums.js';

/**
 * Network outage analysis: the one place that says what feeds each network and what counts as out of service.
 *
 * Sources: node kinds that feed a network. Sewers and stormwater drain the other way (toward the outfall), so their
 * "sources" are the sinks and the map's flow animation runs toward them. An administrator can also mark any node
 * as a source (table network_sources) when the data has none of these kinds. Without any source, a network is
 * analysed in "assumedLargest" mode (see graph.ts) and the API says so.
 */
export const SOURCE_KINDS: Record<UtilityType, readonly NetworkNodeKind[]> = {
  WATER: ['TANK', 'RESERVOIR', 'PUMP', 'WELL', 'INTAKE'],
  WASTEWATER: ['OUTFALL'],
  STORMWATER: ['OUTFALL'],
  ELECTRICITY: ['SUBSTATION', 'GENERATOR'],
  TELECOMMUNICATIONS: ['EXCHANGE'],
};

/** Flow runs away from the sources, except in drainage networks, where it runs toward them. */
export const FLOWS_TO_SOURCE: Record<UtilityType, boolean> = {
  WATER: false,
  WASTEWATER: true,
  STORMWATER: true,
  ELECTRICITY: false,
  TELECOMMUNICATIONS: false,
};

/**
 * A segment or node is out of service when its status is one of these (AssetStatus). UNDER_MAINTENANCE counts: the
 * part is shut while it is worked on. No AssetCondition value alone takes a part out of service (CRITICAL still
 * carries service until its status changes).
 */
export const OUT_OF_SERVICE_STATUSES: readonly AssetStatus[] = ['DAMAGED', 'DESTROYED', 'INACTIVE', 'UNDER_MAINTENANCE', 'DECOMMISSIONED'];
/**
 * Not built yet: left out of the graph entirely (not broken, not in the km totals, never linked to a building). A
 * segment that ends at such a node is left out with it.
 */
export const NOT_BUILT_STATUSES: readonly AssetStatus[] = ['PLANNED'];
export const OUT_OF_SERVICE_CONDITIONS: readonly AssetCondition[] = [];

/** A building is linked to the nearest node of each network within this distance of its footprint. */
export const LINK_MAX_DISTANCE_M = Number(process.env.NETWORK_LINK_MAX_DISTANCE_M) > 0 ? Number(process.env.NETWORK_LINK_MAX_DISTANCE_M) : 50;
