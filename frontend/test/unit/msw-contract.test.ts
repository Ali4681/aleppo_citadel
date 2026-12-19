/**
 * The component tests' mocked API must be the real API: every route() they declare exists in the backend's OpenAPI
 * spec with that method, and the request-body check (test/support/api.ts) refuses what the API's validation refuses.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SPEC, checkBody } from '../support/api';

const DIRS = [resolve(import.meta.dirname, '../component'), resolve(import.meta.dirname, '../support')];
const declared = DIRS.flatMap((dir) => readdirSync(dir).map((name) => resolve(dir, name)))
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('api.ts'))
  .flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/route\(\s*'(get|post|put|patch|delete)',\s*'([^']+)'/g)].map((match) => ({
      file: file.split(/[\\/]/).at(-1)!,
      method: match[1],
      path: match[2],
    })),
  );
const schema = (path: string, method: string) =>
  (SPEC.paths[`/api/v1${path}`] as Record<string, { requestBody?: { content: Record<string, { schema: object }> } }>)[method].requestBody!.content[
    'application/json'
  ].schema;

describe('mocked API routes', () => {
  it('the component tests declare routes', () => {
    expect(declared.length).toBeGreaterThan(5);
  });

  it.each(declared.map((entry) => [`${entry.method.toUpperCase()} ${entry.path} (${entry.file})`, entry] as const))('%s is in the OpenAPI spec', (_, entry) => {
    expect(Object.keys(SPEC.paths[`/api/v1${entry.path}`] ?? {}), 'path').toContain(entry.method);
  });
});

describe('request body check', () => {
  const changePassword = schema('/me/change-password', 'post');

  it('accepts what the API accepts', () => {
    expect(checkBody({ currentPassword: 'a', newPassword: 'b', confirmPassword: 'b' }, changePassword, 'body')).toEqual([]);
  });

  it('reports a missing required field, an unknown field and a wrong type', () => {
    expect(checkBody({ currentPassword: 'a', newPassword: 'b' }, changePassword, 'body')).toEqual(['body.confirmPassword: required']);
    expect(checkBody({ currentPassword: 'a', newPassword: 'b', confirmPassword: 'b', extra: 1 }, changePassword, 'body')).toEqual([
      "body.extra: not in the API's schema",
    ]);
    expect(checkBody({ currentPassword: 1, newPassword: 'b', confirmPassword: 'b' }, changePassword, 'body')).toEqual([
      'body.currentPassword: expected a string',
    ]);
  });

  it('checks numbers and enums too', () => {
    expect(checkBody({ threshold: '0.5' }, schema('/ai/gate', 'patch'), 'body')).toEqual(['body.threshold: expected a number']);
    expect(checkBody({ threshold: 0.5 }, schema('/ai/gate', 'patch'), 'body')).toEqual([]);
  });
});
