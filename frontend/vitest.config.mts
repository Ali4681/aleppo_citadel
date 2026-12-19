import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Tests live in test/ (not src/): the i18n and digit gates scan src/ and scripts/, and test data needs Arabic text
// and Arabic-Indic digits. `@/` resolves as in tsconfig.json.
// Windows: a shell that starts in "d:\\…" (lower-case drive, as Git Bash does) makes Vitest load itself twice ("failed to
// find the runner"); one upper-case root avoids it.
const root = import.meta.dirname.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const alias = { '@': resolve(root, 'src') };

export default defineConfig({
  root,
  plugins: [react()],
  resolve: { alias },
  test: {
    projects: [
      { extends: true, test: { name: 'unit', environment: 'node', include: ['test/unit/**/*.test.ts'] } },
      {
        extends: true,
        test: { name: 'component', environment: 'jsdom', include: ['test/component/**/*.test.tsx'], setupFiles: ['test/support/setup-component.ts'] },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/i18n/format.ts', 'src/i18n/translate.ts', 'src/lib/access.ts', 'src/lib/damage.ts', 'src/lib/telecom.ts', 'src/lib/map/utm37.ts'],
      reporter: ['text-summary', 'text'],
    },
  },
});
