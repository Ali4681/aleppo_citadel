import type { NextConfig } from 'next';

// LAN testing (field app on a phone): `npm run dev:lan` listens on every interface, and the dev server only serves its
// dev assets to hosts it knows, so list the computer's LAN address(es) here, e.g. ALLOWED_DEV_ORIGINS=192.168.1.151.
const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The repository root has its own package.json (shared dev tooling): keep tracing rooted at this app, as before.
  outputFileTracingRoot: import.meta.dirname,
  experimental: { agentUpgrade: 'security' },
  ...(allowedDevOrigins.length ? { allowedDevOrigins } : {}),
};
export default config;
