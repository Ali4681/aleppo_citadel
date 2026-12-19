// Vitest setupFiles: runs in every worker before a test file is imported, so the test database is in DATABASE_URL
// before any module's `import 'dotenv/config'` could read backend/.env.
import { applyTestEnv } from './env.js';
applyTestEnv();
