# Aleppo Urban Assets API

NestJS 12 API backed by PostgreSQL and Prisma 7. The service manages historic buildings, streets, utility networks, network facilities, and network segments.

## Local setup

Copy `.env.example` to `.env` and set a PostgreSQL connection, a unique `JWT_SECRET` with at least 32 random bytes, and an initial administrator email and password. The first administrator is provisioned automatically on API startup when the database contains no administrator.

```powershell
npm install
npm run db:generate
npm run db:deploy
npm run db:import-map
npm run db:seed-networks
npm run start:dev
```

`db:import-map` is safe to rerun. It imports polygon buildings and roads from the project’s existing GeoJSON once, derives footprint/line lengths, preserves each feature’s source tags, and leaves unverified condition/status as **unknown**. Existing damage tags are retained and shown in red on the map.

The local Docker Compose service is available when Docker is installed:

```powershell
docker compose up -d postgres
```

Set `NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1` in `../frontend/.env.local`, then start the frontend from `../frontend` with `npm run dev`. Every page and route needs sign-in, the 3D map and its data included.

OpenAPI documentation is served at `http://localhost:8000/api/docs`.

## Access control

This is an internal system: there is no anonymous access. One global guard (`src/access/access.guard.ts`) signs every request in and checks **permissions**, never role names; a route without an access policy is refused, and only `POST /auth/login` is public. `test/app.e2e-spec.ts` checks every route.

Permissions are data (tables `permissions`, `roles`, `role_permissions`, `user_roles`, `user_areas`, `neighborhoods`). The catalog and the seven built-in roles live in `src/access/catalog.ts` and are synced at startup; new roles are created in the console.

| Role | Can |
| --- | --- |
| `system_admin` | everything, including users, roles, neighbourhoods, the security log, settings, deleting and restoring |
| `director` | view all, approve/reject assessments, export, change log |
| `field_engineer` | view and assess records in their neighbourhoods only; changes wait for review; own change-log entries |
| `reviewer` | view all, approve/reject (a reason is required to reject), change log |
| `cost_estimator` | view all, edit only `repairCost` and `costCurrency`, export cost reports |
| `heritage_specialist` | view all, edit only `heritageProtected`, `constructionYear`, `material`, `heritageNotes` |
| `read_only_official` | dashboard, map and lists; internal notes hidden |

- **Field permissions** are enforced in the API: a body with a field the role may not change is refused with 403 and the field names.
- **Area scoping**: users without `areas.all` (or the "all neighbourhoods" flag) see only records whose district is one of their neighbourhoods, in lists, records, counts, the dashboard, the map and exports. Records with no district are visible only to users who see all neighbourhoods.
- **Assessments**: draft → submitted → approved (applied to the record) or rejected (with a reason). The dashboard and map show approved data; approvers can pass `includePending=true`.
- **Lock-out protection**: at least one active `system_admin` always remains, its permissions cannot be reduced, and nobody can remove their own admin role or suspend themselves.
- **Passwords**: at least 12 characters and not a common password (`src/auth/password-policy.ts`). Accounts whose stored password is below the policy sign in once and must change it before anything else answers. Five wrong passwords lock an account for 15 minutes. Sign-ins, lockouts and account administration go to the security log.
- Access tokens expire after eight hours. Changing a password, a reset or a suspension revokes active sessions.

The first administrator comes from `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` when no active system administrator exists. One test account per role: `TEST_USERS_PASSWORD='…' npm run db:seed-test-users` (`-- --remove` deletes them).

## Utility networks (sample data)

`npm run db:seed-networks` writes the sample electricity, wastewater, telecommunications and water networks (16,891 nodes, 17,206 segments) generated from the map roads by `prisma/network-generator.ts`. Every record has `source = "simulated"` and the console and map label it as sample data. The seed is idempotent; `-- --reset` restores the generated state and `-- --check` compares the database with the generator.

## Data model

- **Building**: names, use, construction material, floor count, dimensions, year, district/address, heritage status, damage notes, inspection dates, condition, and footprint.
- **Road**: Arabic and English names, road class, surface, status/condition, lanes, width, speed, one-way and lighting details, addresses, and route.
- **UtilityNetwork**: water, wastewater, stormwater, electricity, or telecommunications network and operator.
- **NetworkNode**: point facilities such as valves, manholes, hydrants, pumps, tanks, poles, transformers, and cabinets.
- **NetworkSegment**: connected pipes, cables, conduits, overhead lines, and channels, with endpoint nodes, material, dimensions, depth, slope, pressure, capacity, voltage, phases, or fiber details.
- **AuditEvent**: actor, time, IP, action, and before/after snapshots for every asset change.

Asset removals are soft deletes. Each geometry is stored as GeoJSON in WGS84 (EPSG:4326), with `[longitude, latitude]` coordinate order. Buildings accept Polygon/MultiPolygon; roads and segments accept LineString/MultiLineString; facilities accept Point. Geometry validation calculates indexed bounding boxes so the 3D city map can load just the features within its current view.

## API routes

All routes below are versioned under `/api/v1`.

- `POST /auth/login`, `GET /auth/me` (roles, permissions, neighbourhoods, landing page), `GET|PATCH /me`, `POST /me/change-password`
- `GET|POST /assets/buildings`, `GET|PATCH|DELETE /assets/buildings/:id`
- `PATCH /assets/buildings/:id/restore` restores a soft-deleted record; the same restore route is available for roads, networks, nodes, and segments.
- `GET|POST /assets/roads`, `GET|PATCH|DELETE /assets/roads/:id`
- `GET|POST /assets/networks`, `GET|PATCH|DELETE /assets/networks/:id`
- `GET|POST /assets/network-nodes`, `GET|PATCH|DELETE /assets/network-nodes/:id`
- `GET|POST /assets/network-segments`, `GET|PATCH|DELETE /assets/network-segments/:id`
- `GET /assets/summary`, `GET /assets/geojson` (export), `GET /assets/audit` (audit.view, or audit.view_own for your own changes)
- `GET /map/assets.geojson?bbox=minLon,minLat,maxLon,maxLat[&includePending=true]`: edited buildings and roads for the 3D map.
- `GET /networks/geojson?bbox=…&types=WATER,ELECTRICITY` and `GET /networks/export.geojson`: utility networks from the database.
- `GET|POST /assessments`, `PATCH|DELETE /assessments/:id`, `POST /assessments/:id/submit|approve|reject`, `GET /assessments/counts`
- `GET /assets/dashboard[?includePending=true]`, `GET /assets/worklists/costs`, `GET /assets/worklists/heritage`, `GET /assets/export/buildings.csv`, `GET /assets/export/costs.csv`
- `GET|POST /admin/users`, `PATCH /admin/users/:id`, `POST /admin/users/:id/suspend|reactivate|reset-password|unlock`, `GET|POST /admin/roles`, `PATCH|DELETE /admin/roles/:id`, `GET /admin/permissions`, `POST|PATCH|DELETE /admin/neighborhoods`, `PATCH /admin/settings`, `GET /admin/security-events`, `GET /neighborhoods`, `GET /settings`

List endpoints accept `page`, `limit` (maximum 100), `search`, `status`, `condition`, and `district` where applicable. Responses include `data` and pagination metadata.

Add schema changes in `prisma/schema.prisma`, create a named migration with `npm run db:migrate -- --name <change>`, and apply committed migrations with `npm run db:deploy`.
