# Aleppo Atlas — API (backend)

NestJS 12 API backed by PostgreSQL and Prisma 7. It manages the buildings, roads and utility networks of Old Aleppo,
field damage assessments with photos and AI suggestions, repair-cost estimates, network
outage analysis, users, roles and the change log. The web console (`../frontend`) and the field app (`../mobile`)
are its only clients.

- Base URL: `http://localhost:8000/api/v1`
- OpenAPI docs: `http://localhost:8000/api/docs`
- Every route needs sign-in except `POST /auth/login` (see [Access control](#access-control)).

## Requirements

- Node.js 20.9 or later and npm
- PostgreSQL 16 or later (developed on 18). No PostGIS: geometry is stored as GeoJSON (see [Data model](#data-model)).
- Optional: Docker, to run PostgreSQL from `docker-compose.yml`
- Optional: the AI model files in `models/` (the API runs without them, in manual mode)

## Local setup

```powershell
copy .env.example .env          # then edit it, see the table below
docker compose up -d postgres   # or use a PostgreSQL you already have
npm install                     # also runs prisma generate
npm run dev                     # migrations + seeds (only what is missing), then the API with reload on :8000
```

`npm run dev` runs `db:setup` (`scripts/dev-setup.ts`) before starting, through npm's `predev` hook, so it does not
run again on watch restarts. It prints one line per step and never blocks the server: a failing step is reported and
the next one runs, and the whole setup gives up after 120 s. In order:

| Step | What it adds | Alone |
| --- | --- | --- |
| migrations | `prisma migrate deploy`, only when a migration folder is not applied yet | `npm run db:deploy` |
| access | permissions and built-in roles from `src/access/catalog.ts` (also synced at API start); one-time grants | `npm run db:seed-access` |
| settings | default settings (the coverage model, below) | `npm run db:seed-settings` |
| map | the buildings and roads import, once | `npm run db:import-map` |
| networks | missing sample networks, sources and ties | `npm run db:seed-networks` |
| operators | the two sample telecom operators (MTN and Syriatel) as rows of `telecom_operators` | `npm run db:seed-operators` |
| towers | 16 sample telecom towers of those operators, then the coverage cache | `npm run db:seed-towers` |
| test-users | one test account per role (needs `TEST_USERS_PASSWORD` in the shell; skipped without it) | `npm run db:seed-test-users` |

Every seed is **add-only and idempotent**: records have stable IDs, and each one added is recorded in `seed_markers`
(seed + record id). A record that is already marked is never created again, so a sample tower or test account that
someone edited keeps its edits, and one someone deleted stays deleted. An operator row that exists without a marker
(the migration that replaced the operator enum creates them for existing towers) is adopted, never changed; an operator
whose code is already used is not added; a sample tower whose operator is missing or deleted waits for it. When nothing is missing the whole setup takes
about a second. Sample records say so: towers are named "(sample data)" / "(بيانات تجريبية)" with `source = simulated`.
`db:seed-test-users -- --reset` restores the test accounts' passwords and roles (the old behaviour), `-- --remove`
deletes them.

The first administrator is created at startup from `ADMIN_EMAIL` and `ADMIN_PASSWORD` when the database has no
active system administrator. To get one test account per role:

```powershell
$env:TEST_USERS_PASSWORD='a-long-password-here'; npm run db:seed-test-users   # add -- --remove to delete them
```

Then start the console in `../frontend` with `NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1` in its `.env.local`.

### Environment (`.env`)

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Used by `docker-compose.yml` only |
| `PORT`, `HOST` | Listen port (8000) and interface (`0.0.0.0` lets phones on the LAN reach the API) |
| `JWT_SECRET` | At least 32 random bytes; changing it signs everyone out |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | The first administrator |
| `CORS_ORIGIN` | Comma-separated allowed origins. Add the console's LAN address when the field app embeds the 3D map |
| `UPLOAD_DIR` | Where assessment photos and heatmaps are stored (default `uploads`) |
| `AI_MODEL_DIR` | Damage classifier files (default `models/damage`) |
| `AI_GATE_DIR` | Building-gate files (default `models/building_gate`) |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs `db:setup` first, then starts the API with reload. `npm run build` + `npm run start:prod` for production |
| `npm run dev:fast` | Starts the API with reload, without `db:setup` (about 25 s faster when the database is already set up) |
| `npm run db:setup` | Everything `npm run dev` runs first (see the table above). Every step is safe to rerun and keeps edits made in the console |
| `npm test` | Unit tests (Vitest). `npm run test:e2e` checks every route's access policy |
| `npm run lint`, `npm run format` | oxlint and Prettier |
| `npm run db:migrate -- --name <change>` | Create a migration after editing `prisma/schema.prisma` |
| `npm run db:deploy` | Apply committed migrations |
| `npm run db:studio` | Prisma Studio |
| `npm run db:import-map` | Import buildings and roads from the existing GeoJSON (safe to rerun) |
| `npm run db:seed-networks` | Sample networks (`-- --reset`, `-- --check`, `-- --sources-only`) |
| `npm run db:seed-test-users` | One test account per role, add-only (needs `TEST_USERS_PASSWORD`; `-- --reset`, `-- --remove`) |
| `npm run db:seed-access` | Permissions, built-in roles and one-time grants |
| `npm run db:seed-settings` | Default settings that are missing |
| `npm run db:seed-operators` | Sample telecom operators that were never added |
| `npm run db:seed-towers` | Sample telecom towers that were never added, then the coverage cache |
| `npm run db:link-networks` | Rebuild building ↔ network links (`-- --max-distance 50`) |
| `npm run db:import-neighbourhoods -- --file <geojson>` | Store neighbourhood boundaries |
| `npm run db:assign-districts` | Set the district of network nodes and segments from the boundaries |
| `npm run db:outage-report` | Print sources, current outage and critical segments (read only) |
| `npm run ai:rerender-heatmaps` | Re-create the heatmap PNGs of stored photos |
| `npm run ai:eval-gate` | Measure the building gate on the labelled test photos |

`db:import-map` imports polygon buildings and roads once, derives footprint areas and line lengths, keeps each
feature's source tags, and leaves unverified condition and status as **unknown**. Existing damage tags are kept.

## Code layout

```
src/
  access/       global guard, permission catalog, built-in roles
  auth/         sign-in, tokens, password policy, /me
  admin/        users, roles, neighbourhoods, settings, security log
  assets/       buildings, roads, networks, nodes, segments, dashboard, exports, map GeoJSON
  assessments/  assessment workflow and photo upload
  ai/           damage classifier, building gate, photo storage, /files
  field/        endpoints for the field app
  estimate/     automatic repair-cost estimate
  networks/     network GeoJSON and outage/ (graph analysis)
  security/     security event log
  prisma/       Prisma service
prisma/         schema, migrations, seed and maintenance scripts
scripts/        map import, heatmap re-render, gate evaluation
models/         ONNX model files (damage.onnx committed; building_gate.onnx copied by hand, see each README)
test/           end-to-end tests
```

## Access control

This is an internal system: there is no anonymous access. One global guard (`src/access/access.guard.ts`) signs
every request in and checks **permissions**, never role names; a route without an access policy is refused.
`test/app.e2e-spec.ts` checks every route.

Permissions are data (tables `permissions`, `roles`, `role_permissions`, `user_roles`, `user_areas`,
`neighborhoods`). The catalog and the eleven built-in roles live in `src/access/catalog.ts` and are synced at startup
(`src/access/sync.ts`); new roles are created in the console.

| Role | Can |
| --- | --- |
| `system_admin` | everything, including users, roles, neighbourhoods, the security log, settings, deleting and restoring |
| `director` | view all, approve/reject assessments, export, change log |
| `field_engineer` | view and assess records in their neighbourhoods only; changes wait for review; own change-log entries |
| `reviewer` | view all, approve/reject (a reason is required to reject), change log |
| `cost_estimator` | view all, edit only `repairCost` and `costCurrency`, export cost reports |
| `heritage_specialist` | view all, edit only `heritageProtected`, `constructionYear`, `material`, `heritageNotes` |
| `read_only_official` | dashboard, map and lists; internal notes hidden |
| `water_company` | dashboard, map, change log (own), the water network: view, edit, outage, what-if, critical segments |
| `electricity_company` | the same for the electricity network |
| `wastewater_company` | the same for the wastewater and stormwater networks |
| `telecom_company` | the same for the telecommunications network, plus the operators (`operators.manage`), every tower (`towers.view`, `towers.edit`) and the coverage |

- **Utility scope**: `utility.water`, `utility.electricity`, `utility.wastewater` (also stormwater) and
  `utility.telecom` limit a person to those networks; `utilities.all` sees every network (granted once to the roles
  that had `networks.view` before). Without either, no network is visible (fail closed). `src/access/access.ts`
  (`utilityScope`, `demandUtility`) applies it to every network, node, segment, outage, what-if, critical-segment,
  GeoJSON, dashboard, tower and coverage endpoint; another network type answers 403 `UTILITY_FORBIDDEN`. Area scoping
  still applies on top. Tests: `src/access/utility-scope.spec.ts`.
- **Utility companies and buildings**: the company roles have no `buildings.view`. They see a building only as
  "affected by my network" (`GET /networks/outage/affected`: name, location, use, service status), never damage, costs,
  heritage, users or other networks; the dashboard sends `buildings: null` to them.

- **Field permissions** are enforced in the API: a body with a field the role may not change is refused with 403 and
  the field names.
- **Area scoping**: users without `areas.all` (or the "all neighbourhoods" flag) see only records whose district is
  one of their neighbourhoods, in lists, records, counts, the dashboard, the map and exports. Records with no district
  are visible only to users who see all neighbourhoods.
- **Lock-out protection**: at least one active `system_admin` always remains, its permissions cannot be reduced, and
  nobody can remove their own admin role or suspend themselves.
- **Passwords**: at least 12 characters and not a common password (`src/auth/password-policy.ts`), hashed with
  scrypt. Accounts whose stored password is below the policy sign in once and must change it first. Five wrong
  passwords lock an account for 15 minutes. Sign-ins, lockouts and account changes go to the security log.
- **Tokens**: HS256 JWTs that expire after eight hours. A password change, reset, role change or suspension revokes
  active sessions. Requests are rate limited (240 per minute per client; 10 sign-in attempts per minute).

## Assessments

draft → submitted → approved (the proposed values are applied to the record) or rejected (with a reason; the author
can edit and resubmit). The dashboard and map show approved data; approvers can pass `includePending=true`. Each
assessment and photo carries a client id, so the field app can retry uploads without creating duplicates.

## AI: damage suggestion and building gate

Both models run inside the API with `onnxruntime-node`; photos never leave the server.

- **Building gate** (`models/building_gate/`, CLIP ViT-B/32, zero-shot): a photo that does not show a building is
  refused on upload with `422 NOT_A_BUILDING` and is not stored. Admins set the threshold and see the refusals in
  Settings → AI. Without the files, uploads are let through unchecked.
- **Damage classifier** (`models/damage/`, EfficientNet-B0, FP32): each stored photo is classified as intact,
  partial or severe; the assessment shows the averaged probabilities and, when the model has a `cam` output, a
  heatmap per photo. Below the model's `confidence_threshold` the suggestion reads "needs engineer judgement". Without
  the files the API runs in manual mode and classifies stored photos once the model is present.

`models/damage/damage.onnx` (16 MB) is committed, so damage suggestions work after a clone. `building_gate.onnx`
(336 MB) is over GitHub's 100 MB file limit and is not: copy it into `models/building_gate/` by hand; without it
uploads are allowed unchecked. How to produce and install them:
[models/damage/README.md](models/damage/README.md) and
[models/building_gate/README.md](models/building_gate/README.md). `GET /ai/status` reports what is loaded.

## Repair-cost estimate

`src/estimate/estimate.math.ts`:
`footprint area × floors × damage ratio × unit cost per m² × usage factor × heritage factor`, with a low–high range
from the damage level. It is advice for the cost estimator, never the official cost. The unit costs and factors are
**placeholder values** seeded by a migration; set real values in the console (Settings → Cost estimate).

## Utility networks and outage analysis

`npm run db:seed-networks` writes sample electricity, wastewater, telecommunications and water networks (16,901
nodes, 17,216 segments) generated from the map roads by `prisma/network-generator.ts`, with 2–4 source nodes per
network (water tank or pump, wastewater outfall, substation, telephone exchange). Every record has
`source = "simulated"` and the console labels it as sample data.

The outage analysis (`src/networks/outage/`, settings in `outage.config.ts`) walks each network from its sources:
nodes and segments out of service cut off everything downstream, and buildings linked to a cut-off node lose that
service. It also offers a what-if (break given parts, nothing is saved) and critical segments (bridges, Tarjan)
ranked by the buildings each alone would cut off. Sources are found by node kind; a user with `networks.edit` or
`settings.manage` can also mark any node as a source from the map (table `network_sources`). Building links (nearest built node
of each network within 50 m of the footprint) are computed by the server from the buildings and nodes, so a new or moved
building or node counts at once, with no restart; `npm run db:link-networks` only writes a stored copy for reports and SQL.

## Telecom towers and coverage

Operators (`telecom_operators`, `src/telecom/operators.service.ts`) are a managed list, not fixed values: Arabic and
English names, a short code (unique, capitals), a colour from the allowed token names (`operator-colors.ts`: never red,
violet, green or amber), an optional logo (PNG/JPEG/WebP up to 200 KB, checked by its bytes, stored in the row and served
as a data URL by this API only), status ACTIVE / INACTIVE, sort order and notes. Everyone with `towers.view` reads them
(`GET /telecom/operators`); `operators.manage` (system administrator, telecom company) adds and edits them
(`POST`, `PATCH /telecom/operators/:id`, `POST|DELETE /telecom/operators/:id/logo`); with `records.delete` also
`DELETE` and `POST …/restore` (soft delete). Deleting answers 409 `OPERATOR_IN_USE` while a tower that is not deleted
uses the operator; `POST /telecom/operators/:id/reassign { toOperatorId }` moves all its towers first (each move is a
tower change in the log). Every change is in the change log (`entityType = operator`). An inactive operator is hidden
from pickers and filters; its towers stay visible with a note and do not count in the coverage. A new tower must use an
active operator.

Towers (`telecom_towers`, `src/telecom/`): operator (`operatorId`), position, ground elevation, antenna height,
technologies 2G–5G each with EIRP (dBm) and band (MHz), 0–3 sectors (azimuth, beamwidth; none = omnidirectional),
status ACTIVE / DOWN / MAINTENANCE / PLANNED. Create, edit, move, status, delete and restore go to the change log
(`entityType = tower`). Only ACTIVE towers serve.

The coverage is an **estimate from a propagation model, not field measurement** (`coverage.math.ts`,
`coverage.engine.ts`). A grid of 15 m cells (10–50 m in settings) around the towers; per cell and operator id × technology
the best server's received level (only towers of ACTIVE operators). "Best of all operators" (`ALL`) takes the strongest
operator per cell, so a new operator's coverage appears as soon as it has an active tower:

`received = EIRP + sector gain − path loss − obstruction − reference offset`

| Tech | Path loss | Measured as | Excellent | Good | Weak | None |
| --- | --- | --- | --- | --- | --- | --- |
| 2G | COST-231 Hata, urban (Cm = 3 dB) | RxLev | ≥ −70 | ≥ −85 | ≥ −100 | < −100 dBm |
| 3G | COST-231 Hata, urban | RSCP (CPICH ≈ 10 % of power, −10 dB) | ≥ −75 | ≥ −90 | ≥ −105 | < −105 dBm |
| 4G | COST-231 Hata, urban | RSRP (per resource element, −30.8 dB) | ≥ −80 | ≥ −95 | ≥ −110 | < −110 dBm |
| 5G | 3GPP TR 38.901 UMa (LOS when the ray is clear, else NLOS) | SS-RSRP (−35.2 dB) | ≥ −80 | ≥ −95 | ≥ −110 | < −110 dBm |

Sector gain follows 3GPP TR 36.814 (A(θ) = −min(12 (θ/θ3dB)², 25 dB)); every building whose voxel height crosses
the ray costs 4 dB, at most 20 dB. The thresholds and parameters are in Settings → Telecom coverage (stored as the
`coverage` setting, audited). The result is cached per tower in memory and in `coverage_cache` (keyed by a hash of
the towers, operators, settings and buildings), recomputed in the background after any change; requests are answered from the
last result meanwhile. Buildings get the level at their centroid cell. Endpoints: `GET /telecom/towers`,
`/telecom/coverage` (Int8 rasters), `/telecom/coverage/buildings` (counts per level), `/telecom/coverage/buildings/:id`,
`POST /telecom/coverage/what-if` (towers switched off, nothing saved: rasters, counts, drops and the buildings that drop
a level), `GET/PATCH /telecom/coverage/settings`. All need `towers.view` and the telecom utility.

## Data model

- **Building**: names, use, material, floors, dimensions, year, district and address, heritage status, damage,
  repair cost, inspection dates, condition and footprint.
- **Road**: Arabic and English names, class, surface, status and condition, lanes, width, speed, lighting and route.
- **UtilityNetwork**, **NetworkNode** (valves, manholes, poles, transformers, sources, …) and **NetworkSegment**
  (pipes, cables, lines, with endpoints and technical details).
- **Assessment** and **AssessmentPhoto** (with AI results), cost-estimate
  settings, **User**, **Role**, **Neighborhood**, **SecurityEvent**.
- **AuditEvent**: actor, time, IP, action and before/after snapshots for every change.

Removals are soft deletes and can be restored. Geometry is GeoJSON in WGS84 (EPSG:4326, `[longitude, latitude]`) in
a `jsonb` column, with indexed bounding-box columns so the 3D map loads only what is in view.

## API routes

All under `/api/v1`. The full list with request and response shapes is in the OpenAPI docs.

| Area | Routes |
| --- | --- |
| Auth | `POST /auth/login`, `GET /auth/me`, `GET\|PATCH /me`, `POST /me/change-password` |
| Assets | `GET\|POST /assets/{buildings,roads,networks,network-nodes,network-segments}`, `GET\|PATCH\|DELETE …/:id`, `PATCH …/:id/restore`, `GET /assets/{buildings,roads,networks}/facets` (filter values with counts), `GET /assets/buildings/lookup?externalId=` (map feature → record) |
| Dashboard and exports | `GET /assets/summary`, `GET /assets/dashboard`, `GET /assets/worklists/{costs,heritage}`, `GET /assets/export/{buildings,costs}.csv`, `GET /assets/geojson`, `GET /assets/audit` |
| Map | `GET /map/assets.geojson?bbox=minLon,minLat,maxLon,maxLat`, `GET /networks/geojson?bbox=…&types=…`, `GET /networks/export.geojson` |
| Assessments | `GET\|POST /assessments`, `GET\|PATCH\|DELETE /assessments/:id`, `POST /assessments/:id/{submit,approve,reject}`, `POST /assessments/:id/photos`, `DELETE /assessments/:id/photos/:photoId`, `GET\|POST /assessments/:id/estimate`, `GET /assessments/counts` |
| Field app | `GET /field/areas`, `GET /field/buildings`, `GET /field/buildings/:id` |
| AI | `GET /ai/status`, `GET\|PATCH /ai/gate`, `GET /ai/gate/rejections`, `GET /files/assessment-photos/:id/:kind` |
| Cost estimate | `GET\|PATCH /cost-estimates/config`, `GET /cost-estimates/buildings/:id` |
| Outage | `GET /networks/outage`, `GET /networks/outage/{config,current,critical}`, `POST /networks/outage/what-if`, `GET /networks/outage/buildings/:id`, `PUT /networks/outage/sources/:nodeId` (mark a node as a source; `networks.edit` or `settings.manage`) |
| Administration | `GET\|POST /admin/users`, `PATCH /admin/users/:id`, `POST /admin/users/:id/{suspend,reactivate,reset-password,unlock}`, `GET\|POST /admin/roles`, `PATCH\|DELETE /admin/roles/:id`, `GET /admin/permissions`, `POST\|PATCH\|DELETE /admin/neighborhoods`, `PATCH /admin/settings`, `GET /admin/security-events`, `GET /neighborhoods`, `GET /settings` |

List endpoints accept `page`, `limit` (maximum 100), `search`, `status`, `condition` and `district` where they apply,
and answer with `data` and pagination metadata.

More on Prisma and the database: [README-prisma.md](README-prisma.md).
