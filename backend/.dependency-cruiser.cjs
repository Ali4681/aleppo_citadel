/**
 * Architecture rules for the backend, written from how src/ is organised today (see TESTING.md, "Architecture check"):
 *   - one folder per Nest module (admin, ai, assessments, assets, auth, estimate, field, networks, telecom) plus the
 *     shared folders access/, prisma/, security/ and generated/ (the Prisma client, used everywhere);
 *   - a module uses another through its services, DTOs, module class and pure helpers; never through its controller;
 *   - controllers call services; the database is reached through PrismaService in services;
 *   - application code never imports tests, scripts, seeds or dev-only packages.
 * Known violations are kept in .dependency-cruiser-known-violations.json (npm run check:architecture fails only on new
 * ones; npm run check:architecture:baseline rewrites the list after a deliberate change).
 */
const SPEC = '\\.spec\\.ts$';
const GENERATED = ['^src/generated/', '^src/metadata\\.ts$'];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular imports between files make module start-up order fragile (Nest forwardRef hides them).',
      from: { path: '^src/' },
      to: { circular: true },
    },
    {
      name: 'no-controller-imports',
      severity: 'error',
      comment: 'A controller is the HTTP edge of its module: only its own module file imports it.',
      from: { path: '^src/', pathNot: ['\\.module\\.ts$', SPEC, ...GENERATED] },
      to: { path: '\\.controller\\.ts$' },
    },
    {
      name: 'controllers-use-services-not-prisma',
      severity: 'error',
      comment: 'Controllers call services; database access lives in services (PrismaService, the generated client).',
      from: { path: '\\.controller\\.ts$' },
      to: { path: ['^src/prisma/prisma\\.service\\.ts$', '^src/generated/'] },
    },
    {
      name: 'no-cross-module-internals',
      severity: 'error',
      comment:
        'Outside its folder a module is used through *.service, *.module, *.dto and its exported pure helpers; files in a sub-folder (networks/outage) and spec files are internal.',
      from: { path: '^src/([a-z-]+)/', pathNot: SPEC },
      to: { path: ['^src/(?!$1/)[a-z-]+/[a-z-]+/', '^src/(?!$1/)[a-z-]+/.+\\.spec\\.ts$'], pathNot: GENERATED },
    },
    {
      name: 'src-not-to-tests-scripts-seeds',
      severity: 'error',
      comment: 'Application code must not depend on tests, one-off scripts or seeds.',
      from: { path: '^src/', pathNot: SPEC },
      to: { path: ['^test/', '^scripts/', '^prisma/'] },
    },
    {
      name: 'not-to-spec',
      severity: 'error',
      from: { pathNot: SPEC },
      to: { path: SPEC },
    },
    {
      name: 'not-to-dev-dep',
      severity: 'error',
      comment: 'Production code must not import a devDependency (it is not installed in production).',
      from: { path: '^src/', pathNot: [SPEC, ...GENERATED] },
      to: { dependencyTypes: ['npm-dev', 'npm-no-pkg', 'npm-unknown'], dependencyTypesNot: ['type-only'], pathNot: ['node_modules/@types/'] },
    },
    {
      name: 'no-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules', '^src/generated/'] },
    exclude: { path: ['^dist/', '^coverage/'] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default'], extensions: ['.ts', '.js', '.json'] },
  },
};
