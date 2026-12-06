# Aleppo Atlas — Old City

**A platform for recording the damage to the buildings and infrastructure of Old Aleppo, seeing it on a 3D model of
the city, and deciding what to repair first.**

Damage information about Old Aleppo is scattered across paper reports, photos and partial surveys. Aleppo Atlas
brings it into one register: every building, road and utility network around the citadel, its assessed damage, the
estimated repair cost, and a suggested intervention order, all shown on a 3D model of the city and traceable to who
changed what and when.

The interface is fully Arabic and English (right to left and left to right), in light and dark themes.

## What it does

- **3D city.** Old Aleppo and its citadel rendered in the browser (Three.js) from OpenStreetMap data processed in QGIS
  and Python. Buildings are coloured by damage, priority or network service.
- **Asset register.** Buildings, roads, utility networks, network facilities and segments, with search, filters,
  history, soft delete and restore, CSV and GeoJSON export.
- **Field assessments.** Field engineers assess buildings on their phones, offline if needed, with photos, GPS and
  time. Reviewers approve or reject (with a reason); only approved values reach the register and the map.
- **AI damage suggestion.** An EfficientNet-B0 model on the server classifies each photo as intact, partial or
  severe and shows heatmaps of where it looked. A CLIP gate refuses photos that do not show a building. Low-confidence
  results are marked "needs engineer judgement": the AI suggests, the engineer decides.
- **Repair-cost estimate.** Area × floors × damage × unit cost × usage and heritage factors, as a range, for the cost
  estimator to confirm.
- **Intervention priority.** A score from five criteria (damage, usage importance, heritage, collapse risk, cost
  efficiency) weighted by AHP and combined by SAW, with a consistency check and an expert evaluation
  (Precision@10). See [docs/priority-algorithm.pdf](docs/priority-algorithm.pdf).
- **Network outage analysis.** Which buildings lose water, power, wastewater or telephone service when parts of a
  network are damaged, what-if scenarios, and the critical segments whose loss would cut off the most buildings.
- **Access control.** Seven roles, permission-based checks on every route and field, neighbourhood scoping, password
  policy and lock-out, a security log and a full change log.

## How it works, end to end

1. **The city is built once, offline.** Buildings, roads, trees and landmarks of Old Aleppo were exported from
   OpenStreetMap through QGIS (`frontend/qgis/`). A Python pipeline (`frontend/processing/`) projects them to UTM 37N,
   gives each building a height (from its tags, or an estimate), and turns the footprints into voxels at 1, 2 and 5 m.
   The citadel and the Great Mosque are separate 3D models placed on the map. The same buildings and roads are
   imported into PostgreSQL (`npm run db:import-map`), each keeping its OSM id so the map and the database match.
2. **People and areas are set up.** An administrator creates users, gives each a role, and limits field engineers
   to their neighbourhoods. Every API route checks permissions, and area-limited users only ever see their own
   neighbourhoods.
3. **A field engineer assesses a building** in the mobile app: picks the building from their neighbourhoods, sets the
   damage level and percentage, writes notes and takes photos. GPS position and time are added, and the app shows a
   repair-cost estimate for the entered damage, which is stored with the assessment. Without a network,
   everything is saved on the phone and sent later.
4. **The server checks and classifies the photos.** A CLIP model refuses photos that do not show a building. An
   EfficientNet-B0 model labels the rest intact, partial or severe and draws a heatmap of the areas it used. The
   averaged result goes back to the engineer and to the reviewer as a suggestion, or as "needs engineer judgement"
   when the model is not confident.
5. **A reviewer approves or rejects** the assessment in the web console, seeing the photos, heatmaps and the AI
   suggestion next to the engineer's values. A rejection needs a reason and goes back to the engineer.
6. **Approval updates everything.** The approved values are written to the building record, logged in the change
   log with before and after values, and the building's priority score is recomputed in the same transaction. The
   3D map recolours the building and the dashboard totals move.
7. **Specialists complete the record.** The cost estimator confirms the official repair cost, using the estimate
   (a range from area, floors, damage, use and heritage status) as advice; the heritage specialist sets heritage
   fields.
8. **Decision makers read the result**: the dashboard (damage distribution, assessment progress, costs), the
   priority ranking with the reason for each score, the outage analysis showing which buildings lose water, power,
   wastewater or telephone service, and CSV / GeoJSON exports.

## Architecture

```
┌──────────────────────┐      ┌──────────────────────┐
│  Web console + 3D    │      │  Field app           │
│  Next.js · Three.js  │      │  Expo · React Native │
│  frontend/           │      │  mobile/             │
└──────────┬───────────┘      └──────────┬───────────┘
           │        REST /api/v1 (JWT)   │
           └──────────────┬──────────────┘
                ┌─────────▼─────────┐
                │  API              │   ONNX models (damage, building gate)
                │  NestJS · Prisma  │── onnxruntime-node, in process
                │  backend/         │
                └─────────┬─────────┘
                ┌─────────▼─────────┐
                │  PostgreSQL       │   geometry as GeoJSON (WGS84) + bbox index
                └───────────────────┘
```

| Part | Stack | README |
| --- | --- | --- |
| [`backend/`](backend) | NestJS 12, Prisma 7, PostgreSQL, onnxruntime-node, sharp, Vitest | [backend/README.md](backend/README.md) |
| [`frontend/`](frontend) | Next.js 16 (App Router), React 19, Three.js, TypeScript; Python voxel pipeline | [frontend/README.md](frontend/README.md) |
| [`mobile/`](mobile) | Expo SDK 58, Expo Router, SQLite, TanStack Query | [mobile/README.md](mobile/README.md) |
| [`docs/`](docs) | Priority algorithm write-up (HTML, PDF) and the scripts that build it | |

## Quick start

You need Node.js 20.9+, npm and PostgreSQL 16+ (or Docker). Run each part in its own terminal.

**1. API**

```bash
cd backend
cp .env.example .env              # set DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose up -d postgres     # skip if you have PostgreSQL already
npm install
npm run dev                       # sets up the database, then http://localhost:8000/api/v1 (docs at /api/docs)
```

**2. Web console**

```bash
cd frontend
cp .env.example .env.local        # NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
npm install
npm run data:build
npm run dev                       # http://localhost:3000
```

Sign in with the `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `backend/.env`.

**3. Field app (optional)**

```bash
cd mobile
npm install
npx expo start                    # scan the QR code with Expo Go, same Wi-Fi
```

Sign in with a field engineer account. Test accounts for every role:
`TEST_USERS_PASSWORD='…' npm run db:seed-test-users` in `backend/`.

**Optional extras**

- AI models: the damage classifier is in the repository. The building gate (`building_gate.onnx`, 336 MB) is too big
  for GitHub: copy it into `backend/models/building_gate/` by hand. Without it, photos are accepted unchecked.
- Demo data for the priority ranking: `npm run db:seed-priority-demo` in `backend/` (`-- --remove` undoes it).
- Rebuilding the voxel city models (they are in the repository): `npm run voxel:build` in `frontend/` (needs Python).

## Roles

| Role | Can |
| --- | --- |
| System administrator | everything: users, roles, neighbourhoods, settings, security log, delete and restore |
| Director | view all, approve or reject assessments, export, change log |
| Field engineer | assess buildings in their neighbourhoods (from the field app); changes wait for review |
| Reviewer | view all, approve or reject assessments |
| Cost estimator | view all, edit repair costs, export cost reports |
| Heritage specialist | view all, edit heritage fields |
| Read-only official | dashboard, map and lists |

## Data and its limits

- Buildings and roads come from OpenStreetMap, processed in QGIS. Missing heights and façade details are estimated;
  the 3D model is a visual model, not a photographic or surveyed reconstruction.
- The utility networks are **generated sample data**, labelled as such everywhere; they are not real infrastructure.
- Current damage comes only from approved assessments. Old damage tags in the source data do not prove the current
  state.
- Repair-cost unit prices and factors are placeholders until set in Settings.
- Priority scores and AI results are suggestions for people to check, not decisions.

## Documentation

| Topic | Where |
| --- | --- |
| API: setup, scripts, access control, assessments, AI, cost estimate, priority, outage analysis, data model, routes | [backend/README.md](backend/README.md) |
| Database and migrations | [backend/README-prisma.md](backend/README-prisma.md) |
| Damage classifier: model files, preprocessing, accuracy | [backend/models/damage/README.md](backend/models/damage/README.md) |
| Building gate: model files, scoring, threshold | [backend/models/building_gate/README.md](backend/models/building_gate/README.md) |
| Priority algorithm (AHP + SAW), full write-up | [docs/priority-algorithm.pdf](docs/priority-algorithm.pdf) |
| Web console and 3D map: setup, routes, pages, map data | [frontend/README.md](frontend/README.md) |
| Design system (colours, type, components) | [frontend/DESIGN.md](frontend/DESIGN.md) |
| Voxel pipeline: heights, voxel rules, output format | [frontend/processing/README.md](frontend/processing/README.md) |
| Reference data on the map (labels, trees, search) | [frontend/processing/REFERENCE_OVERLAYS.md](frontend/processing/REFERENCE_OVERLAYS.md) |
| Viewer interface and camera | [frontend/processing/VIEWER_DESIGN.md](frontend/processing/VIEWER_DESIGN.md) |
| Arabic / English | [frontend/processing/LOCALIZATION.md](frontend/processing/LOCALIZATION.md) |
| Citadel models: sources, licence, accuracy | [frontend/processing/citadel/README.md](frontend/processing/citadel/README.md), [citadel_scan/README.md](frontend/processing/citadel_scan/README.md), [citadel/CURRENT_CONDITION.md](frontend/processing/citadel/CURRENT_CONDITION.md) |
| Great Mosque model | [frontend/processing/grand_mosque/README.md](frontend/processing/grand_mosque/README.md) |
| Field app: features, running on a phone, offline sync | [mobile/README.md](mobile/README.md) |
| Project brief for the presentation (Arabic) | [PRESENTATION_BRIEF.md](PRESENTATION_BRIEF.md) |

Files named `RESULTS.md`, `SECURITY_UPGRADE.md` and the `citadel_voxel/reports/` folders are dated records of past
work; their numbers are from those runs.

## Tests

```bash
(cd backend  && npm test && npm run test:e2e)   # unit tests and per-route access checks
(cd frontend && npm run typecheck && npm run check)
(cd mobile   && npx tsc --noEmit && npm run lint)
```

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the ODbL. The citadel model's
sources and licence are listed in [frontend/processing/citadel/README.md](frontend/processing/citadel/README.md).
