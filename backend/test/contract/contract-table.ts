/**
 * The few per-route facts the contract test cannot read from the code. Keep each entry's reason.
 */

/** Query strings some GET routes need to answer 2xx ({externalId} is filled with a real building's, {roadExternalId} with a real road's). */
export const GET_QUERY: Record<string, string> = {
  'GET /api/v1/networks/outage/current': '?type=WATER',
  'GET /api/v1/networks/outage/critical': '?type=WATER',
  'GET /api/v1/networks/outage/affected': '?type=WATER',
  'GET /api/v1/assets/buildings/lookup': '?externalId={externalId}',
  'GET /api/v1/assets/roads/lookup': '?externalId={roadExternalId}',
  'GET /api/v1/telecom/coverage/building': '?externalId={externalId}',
  'GET /api/v1/map/assets.geojson': '?bbox=37.158,36.196,37.167,36.203',
  'GET /api/v1/networks/geojson': '?bbox=37.158,36.196,37.167,36.203',
};

/** Write routes whose body has no DTO in the OpenAPI document but that still validate (400 on an unknown field). */
export const NO_BODY_400 = new Set<string>([]);

/** Routes with an id in the path that do not answer 404 for an unknown id, and why. */
export const NOT_FOUND_EXCEPTIONS: Record<string, string> = {};
