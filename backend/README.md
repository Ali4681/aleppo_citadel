# Aleppo Atlas — API (backend)

NestJS 12 API backed by PostgreSQL and Prisma 7. It manages the buildings, roads and utility networks of Old Aleppo,
field damage assessments with photos and AI suggestions, intervention priorities, repair-cost estimates, network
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
npm run dev                     # migrations + map import + sample networks, then the API with reload on :8000
```

`npm run dev` runs `db:setup` before starting (npm's `predev` hook): pending migrations, the map import (skipped once
done) and the sample networks (only what is missing). Test accounts are **not** part of it, because that seed resets
their passwords and roles each time.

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
| `npm run db:setup` | Apply migrations, import the map, add missing sample networks. Every step is safe to rerun and keeps edits made in the console |
| `npm test` | Unit tests (Vitest). `npm run test:e2e` checks every route's access policy |
| `npm run lint`, `npm run format` | oxlint and Prettier |
| `npm run db:migrate -- --name <change>` | Create a migration after editing `prisma/schema.prisma` |
| `npm run db:deploy` | Apply committed migrations |
| `npm run db:studio` | Prisma Studio |
| `npm run db:import-map` | Import buildings and roads from the existing GeoJSON (safe to rerun) |
| `npm run db:seed-networks` | Sample networks (`-- --reset`, `-- --check`, `-- --sources-only`) |
| `npm run db:seed-test-users` | One test account per role (needs `TEST_USERS_PASSWORD`) |
| `npm run db:link-networks` | Rebuild building ↔ network links (`-- --max-distance 50`) |
| `npm run db:import-neighbourhoods -- --file <geojson>` | Store neighbourhood boundaries |
| `npm run db:assign-districts` | Set the district of network nodes and segments from the boundaries |
| `npm run db:outage-report` | Print sources, current outage and critical segments (read only) |
| `npm run db:recompute-priorities` | Recompute every priority score |
| `npm run db:seed-priority-demo` | Demo damage values on 80 buildings (`-- --remove` restores them) |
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
  priority/     intervention priority (AHP + SAW)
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
`neighborhoods`). The catalog and the seven built-in roles live in `src/access/catalog.ts` and are synced at startup;
new roles are created in the console.

| Role | Can |
| --- | --- |
| `system_admin` | everything, including users, roles, neighbourhoods, the security log, settings, deleting and restoring |
| `director` | view all, approve/reject assessments, export, change log |
| `field_engineer` | view and assess records in their neighbourhoods only; changes wait for review; own change-log entries |
| `reviewer` | view all, approve/reject (a reason is required to reject), change log |
| `cost_estimator` | view all, edit only `repairCost` and `costCurrency`, export cost reports |
| `heritage_specialist` | view all, edit only `heritageProtected`, `constructionYear`, `material`, `heritageNotes` |
| `read_only_official` | dashboard, map and lists; internal notes hidden |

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

## Intervention priority

A suggested repair order: the score **suggests**; people decide. Code in `src/priority/`; the maths is pure and unit
tested (`priority.math.ts`). A full write-up is in [../docs/priority-algorithm.pdf](../docs/priority-algorithm.pdf).

- **Criteria**, each on 0..1, approved values only: damage = `damagePercent / 100`; usage importance from an editable
  table per building use (healthcare 1.0 … storage and other 0.2); heritage = 1 when protected; collapse risk =
  damage × (1 within 15 m of a primary, secondary or tertiary road, else 0.5); cost efficiency = 1 − cost / largest
  cost among scored buildings (0.5 when the cost is unknown or not in the default currency).
- **Weights** come from AHP: a 5×5 pairwise comparison on the Saaty 1–9 scale, principal eigenvector, CR = CI / 1.12.
  Saving is refused with 400 `INCONSISTENT` (and the most inconsistent comparisons) when CR ≥ 0.10. Every saved
  version is kept in `priority_configs`. Defaults: 0.398 / 0.197 / 0.152 / 0.152 / 0.100, CR 0.061.
- **Score** = Σ(weight × value) × 100, stored with each criterion's contribution in `priority_scores`. Only buildings
  with an approved damage value have one.
- **Recomputed** in the same transaction as an approved assessment or a relevant building edit, and in a background
  batch when the weights, the usage table, the largest cost or a main road change.
- **Evaluation**: an expert ranks a random sample of 30 buildings; Precision@10 against the system's top 10 is saved
  in `priority_evaluations`.

## Utility networks and outage analysis

`npm run db:seed-networks` writes sample electricity, wastewater, telecommunications and water networks (16,901
nodes, 17,216 segments) generated from the map roads by `prisma/network-generator.ts`, with 2–4 source nodes per
network (water tank or pump, wastewater outfall, substation, telephone exchange). Every record has
`source = "simulated"` and the console labels it as sample data.

The outage analysis (`src/networks/outage/`, settings in `outage.config.ts`) walks each network from its sources:
nodes and segments out of service cut off everything downstream, and buildings linked to a cut-off node lose that
service. It also offers a what-if (break given parts, nothing is saved) and critical segments (bridges, Tarjan)
ranked by the buildings each alone would cut off. Sources are found by node kind; a user with `networks.edit` or
`settings.manage` can also mark any node as a source from the map (table `network_sources`). Building links come from `npm run db:link-networks` (nearest node
of each network within 50 m of the footprint).

## Data model

- **Building**: names, use, material, floors, dimensions, year, district and address, heritage status, damage,
  repair cost, inspection dates, condition and footprint.
- **Road**: Arabic and English names, class, surface, status and condition, lanes, width, speed, lighting and route.
- **UtilityNetwork**, **NetworkNode** (valves, manholes, poles, transformers, sources, …) and **NetworkSegment**
  (pipes, cables, lines, with endpoints and technical details).
- **Assessment** and **AssessmentPhoto** (with AI results), **PriorityScore**, **PriorityConfig**, cost-estimate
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
| Priority | `GET /priorities`, `GET /priorities/map`, `GET /priorities/buildings/:id`, `GET\|PATCH /priorities/config`, `GET /priorities/config/history`, `POST /priorities/recompute`, `GET /priorities/export/priorities.csv`, `GET\|POST /priorities/evaluations`, `GET /priorities/evaluations/sample` |
| Outage | `GET /networks/outage`, `GET /networks/outage/{config,current,critical}`, `POST /networks/outage/what-if`, `GET /networks/outage/buildings/:id`, `PUT /networks/outage/sources/:nodeId` (mark a node as a source; `networks.edit` or `settings.manage`) |
| Administration | `GET\|POST /admin/users`, `PATCH /admin/users/:id`, `POST /admin/users/:id/{suspend,reactivate,reset-password,unlock}`, `GET\|POST /admin/roles`, `PATCH\|DELETE /admin/roles/:id`, `GET /admin/permissions`, `POST\|PATCH\|DELETE /admin/neighborhoods`, `PATCH /admin/settings`, `GET /admin/security-events`, `GET /neighborhoods`, `GET /settings` |

List endpoints accept `page`, `limit` (maximum 100), `search`, `status`, `condition` and `district` where they apply,
and answer with `data` and pagination metadata.

More on Prisma and the database: [README-prisma.md](README-prisma.md).
