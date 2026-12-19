# Testing and quality checks

Every check in this repository, how to run it, and what to fill in before some of them can run fully.
Three apps, each with its own `package.json`: `backend/` (NestJS + Prisma), `frontend/` (Next.js), `mobile/` (Expo).
The root `package.json` holds shared tooling (Prettier, git hooks, commit rules) and scripts that run every app.

## Quick start

```bash
npm install                      # root tooling (and the git hooks)
(cd backend && npm install) ; (cd frontend && npm install) ; (cd mobile && npm install)

npm test           # unit + component tests of all three apps (no database)
npm run test:e2e   # backend HTTP tests (test database) + frontend Playwright
npm run test:flows # backend flow scenarios (test database)
npm run check      # everything CI runs except E2E: format, lint, types, unit, architecture, generated files
```

## The test database (backend)

Tests that need PostgreSQL **never use the development database**. They use `<your dev database>_test` (for example
`aleppo_map_test`), or `TEST_DATABASE_URL` from `backend/.env.test`. The run refuses to start when the name does not end
in `_test` or equals the development database.

- First run: the test run builds a template database `<name>_test_template` (migrations, then every seed, the map import,
  sample networks, towers, operators, one test account per role, the placeholder neighbourhoods in
  `backend/test/fixtures/neighbourhoods.geojson`, district assignment and network links). About 40 seconds.
- Every later run copies the template (about one second). The template is rebuilt by itself when a migration, a seed,
  the map data or the role catalogue changes (a fingerprint is stored in it).
- `npm run test:db:prepare` (in `backend/`) builds it now, `test:db:rebuild` forces a rebuild, `test:db:drop` drops both.
- The database role needs `CREATEDB`.
- Photos and heatmaps written by tests go to a temporary folder, never `backend/uploads`. Tokens are signed with a random
  secret per run. The AI models are replaced by fakes (`backend/test/support/fake-ai.ts`) unless a test asks for the real one.

## Backend checks (`cd backend`)

| Command | What it checks | Needs |
| --- | --- | --- |
| `npm run test:unit` | Pure logic: estimate maths, coverage, outage graph, password policy, districts, AI helpers, access rules. Coverage thresholds on the pure modules (`--coverage`). | nothing |
| `npm run test:e2e` | HTTP contract of every route (`test/contract`): 400 on a bad body, 404 on an unknown id, success shape (snapshot), 401 without/with a forged token. The **RBAC matrix** (`test/rbac/matrix.ts`): every route × the 11 roles. Area and utility scoping (`test/scoping`). Login throttling. | test database |
| `npm run test:db` | Database rules (`test/db`): constraints, cascades, unique keys, soft delete and restore, change log, seeds that run twice change nothing. | test database |
| `npm run test:flows` | Scenarios across many requests (`test/flows`): field assessment from upload to approval, accounts (lockout, password change, reset), network outage, towers and coverage, cost estimates, admin. | test database |
| `npm run lint` | oxlint with type information over `src/ test/ scripts/ prisma/`. | nothing |
| `npm run typecheck` | `tsc --noEmit` over the same folders. | nothing |
| `npm run format:check` | Prettier (rules in the root `.prettierrc.json`). | nothing |
| `npm run check:architecture` | dependency-cruiser rules (`.dependency-cruiser.cjs`): no cycles, controllers call services (not Prisma), modules do not reach into each other's internals, `src` does not import tests/scripts/seeds or dev-only packages. Known violations are listed in `.dependency-cruiser-known-violations.json`; a new one fails. | nothing |
| `npm run check:openapi` | Compares `openapi/openapi.json` with the base branch and fails on a breaking change (removed route, parameter or field, newly required field, type change, removed enum value, tighter limit). An intended break: add its line to `openapi/allowed-breaking.txt`, or label the pull request `breaking-api`. | git history of the base branch |
| `npm run check:migrations:drift` | Applies every migration to a throwaway `<name>_drift_test` database and diffs it with `prisma/schema.prisma`. Fails with the SQL a missing migration would need. | PostgreSQL (CREATEDB) |
| `npm run check:migrations:immutable` | A migration that is on the base branch must not change (line endings ignored) or be removed, and new migrations must sort after it. | git history of the base branch |
| `npm run check:generated` | Regenerates the Prisma client, `src/metadata.ts` (Swagger plugin metadata) and `openapi/openapi.json`, and fails if a committed file was out of date (it is left regenerated, ready to commit). `-- --fast` skips the OpenAPI export. | test database (OpenAPI export) |
| `npm run openapi:export` | Writes `openapi/openapi.json` from the running app. Commit it with any API change. | test database |

Base branch for `check:openapi` and `check:migrations:immutable`: `origin/main` by default; set `OPENAPI_BASE_REF` /
`MIGRATIONS_BASE_REF`, or pass `--base <ref>`. CI passes the pull request's base, or the previous commit on a push.

### Adding a route: the RBAC row

`npm run test:e2e` fails when a route has no row in `backend/test/rbac/matrix.ts`. Add one line, keyed
`'METHOD /path/:param'`, listing the roles that may call it:

```ts
'GET /networks/outage/current': ['system_admin', 'director', ...COMPANIES],
'DELETE /admin/users/:id': ['system_admin'],
'GET /auth/me': EVERY_ROLE,
```

The test then calls the route once as each of the 11 roles: a role not in the list must get exactly 403, a role in it
must get neither 401, 403 nor a server error. It also fails if any of those calls changed data. To see the current
behaviour of every route as a starting point: `RBAC_DRAFT=1 npx vitest run --config vitest.config.e2e.ts test/rbac/draft.e2e-spec.ts`
writes `test/rbac/matrix.draft.txt` (gitignored).

If the route takes a body, also check `test/contract/contract-table.ts`: the contract test sends an empty body and an
example built from the OpenAPI schema, and some routes need a note there (no 400 possible, or a 404 that is not an id).

### Adding a flow

A flow is a story across several requests, in `backend/test/flows/<name>.flow-spec.ts`:

```ts
import { createTestApp, type TestApp } from '../support/app.js';

describe('my flow', () => {
  let t: TestApp;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('step 1: a field engineer submits', async () => {
    const token = await t.token('field_engineer');
    await t.http.post('/api/v1/...').set('Authorization', `Bearer ${token}`).send({ ... }).expect(201);
  });
  it('step 2: a reviewer approves', async () => { ... });
});
```

Steps in one file run in order and share state (ids from earlier steps). Each run starts on a fresh copy of the test
database, so a flow may create and change data freely. `t.prisma` reads the database directly to check what a request did.

## Frontend checks (`cd frontend`)

| Command | What it checks |
| --- | --- |
| `npm run test:unit` | `test/unit`: the permission helper for each of the 11 roles **against the backend's real role catalogue** (`SIDEBARS` in `access.test.ts` is the readable table of what each role sees), number/money/date formatting (Western digits, no compact amounts below 1,000,000, Aleppo time), translations (plurals, missing keys), UTM 37N and drawn road length, the damage scale, coverage levels and operator colours, and the mocked API's contract. |
| `npm run test:component` | `test/component` (Testing Library + MSW): sign-in, password update, the AI gate settings and the sidebar of each role, rendered with the console's real session code. Every mocked route must exist in `backend/openapi/openapi.json`, every request body the console sends is checked against the API's schema, and a request with no mock fails the test. |
| `npm test` | both |
| `npm run lint` | ESLint (`eslint.config.mjs`: Next.js core-web-vitals + TypeScript). Three React Compiler rules warn instead of failing, because the compiler is not enabled; see the comment there. |
| `npm run typecheck` | `tsc` for the app and for the tests (`tsconfig.test.json`). |
| `npm run check` | The translation gate (every key in both languages, no hard-coded interface text) and the digit check (no Arabic-Indic digits, no direct `Intl` formatting). Unchanged. |
| `npm run build:next` | `next build --webpack` alone. `npm run build` also runs `check` and rebuilds the map data (`data:build`), which needs the QGIS sources; CI uses `build:next` because the built map data is committed. |
| `npm run test:e2e` | Playwright, see below. |

Tests live in `frontend/test/`, not `src/`, because the translation and digit gates scan `src/` and test data needs
Arabic text and Arabic-Indic digits.

### Browser checks (Playwright, `frontend/e2e/`)

They run against a running console and API (`npm run dev` in both apps) with the seeded test accounts; see
`frontend/playwright.config.ts` for the variables (`E2E_PASSWORD`, `E2E_DATA_EDITOR_PASSWORD` when it differs,
`E2E_ADMIN_PASSWORD` for the clean-up). So far: `data-editor.spec.ts`, the data editor's role check (landing, sidebar, no
forbidden buttons, map layers) and the shape edit on the 3D map through review (reject with a reason, fix, approve,
re-voxelized building). The flow changes one building in the database it runs against and puts its footprint back
afterwards; the change log keeps the steps. A dedicated test database and ports are still to do.

## Results

Kept up to date while the checks were built (2026-12-19).

| Area | Check | Result |
| --- | --- | --- |
| Backend | unit | 226 tests pass; pure-module coverage 98.5% statements / 92.1% branches |
| Backend | e2e (contract, RBAC, scoping, throttle) | 29 tests pass; RBAC matrix 123 routes × 11 roles ≈ 1,350 checks |
| Backend | db | 11 pass |
| Backend | flows | 20 pass |
| Backend | lint / typecheck / format | 0 errors (9 oxlint warnings, pre-existing) / 0 / clean |
| Backend | architecture | pass, 1 known violation (`ai.controller` uses `PrismaService`) |
| Backend | OpenAPI breaking-change | pass (first version; planted breaks detected) |
| Backend | migration drift / immutability | pass / pass (18 migrations unchanged) |
| Backend | generated files | pass |
| Frontend | unit + component | 110 pass |
| Frontend | ESLint | 0 errors, 68 warnings |
| Frontend | typecheck / i18n / digits / format | pass |
| Frontend | `next build --webpack` | pass |
