<!-- next-upgrade: security; path="." -->

> **Record of the work on 27 October 2026.** The measurements below are from that run. Commands, routes and paths may have changed since: the original `/` explorer page was removed (`/` opens the console), the 3D map is `/aleppo-3d` and needs sign-in, utility networks now come from the database, and `npm run test:simulation` no longer exists. For current instructions see the README in this folder and [frontend/README.md](../README.md).

# Next.js security update — 27 October 2026

Upgraded the existing app from **Next.js 16.4.0 to 16.4.3**, the exact target
selected by `npx next upgrade --agent=security`. The first metadata lookup failed;
the retry completed and provided the upgrade handoff. No major-version codemod
was needed. The initial isolated npm install hit `ECONNRESET`; its retry completed.

The official security update is documented at
https://nextjs.org/blog/nextjs-security-update-october-14-2026 .

Changes applied to the working app:

- `package.json`: pins `next` to `16.4.3`.
- `package-lock.json`: matching Next.js runtime/environment/compiler packages.
  All non-Next package versions and existing app scripts were preserved.
- `next.config.ts`: sets `experimental.agentUpgrade` to `security`, preserving
  Strict Mode and `poweredByHeader: false`. Reminders remain enabled.

React and React DOM remain at 19.3.0. Installed Next sharp dependency is 0.35.5.
No GeoJSON, city models, citadel assets, mosque reference assets or application
components were changed by this upgrade.

## Preservation and Git

Before mutation, local branches/commits, remote heads and open GitHub pull
requests were checked. No equivalent work was found; the PR query returned `[]`.

Original package/config files are backed up in
`processing/output-security-upgrade-backup-20261027-010803/`.

An isolated worktree was used at `a separate worktree`, branch
`chore/security-next-16.4.3`. Commit **f6df45b** contains only the three dependency
and configuration files. The same changes were also applied to the project folder
while preserving its pre-existing uncommitted city/viewer changes. No remote
branch or pull request was published.

## Actual validation

- Installed `next --version`: **16.4.3** in both directories.
- `npm audit`: previously one critical affected package (Next.js, three
  advisories); afterwards **0 known vulnerabilities**.
- Production build, TypeScript and simulation checks passed in both directories.
  The current app build includes `/` and `/aleppo-3d`; the isolated Git baseline
  contains only the original homepage.
- Current-app mosque browser regression passed: 2/5 m models, original-model
  comparison, PDF images/pages/text, search, metadata, focus, keyboard controls,
  desktop/mobile and no JavaScript/shader errors.
- Current-app homepage/data/network parity browser regression passed: the 370
  labels and complete 34,097-feature utility export still match the homepage;
  all four networks, picking and desktop/mobile controls passed. Its result is
  recorded in `security-reference-browser.log`.
- The local development server was restarted on port 3000. Its startup log
  confirms **Next.js 16.4.3**; its error log is empty after the browser runs.

Logs are under `processing/security-*.log`; full audit reports are
`security-audit-before.json` and `security-audit-after.json`. The install retained
the existing npm script-execution policy; an esbuild postinstall warning did not
prevent builds, TypeScript or simulation/browser checks from passing.

The result is a patched installation with a clean npm advisory report at the
time of verification; future security updates should still be installed.
