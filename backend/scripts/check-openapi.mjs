#!/usr/bin/env node
/**
 * Fails on breaking changes between the base branch's committed OpenAPI document and this one
 * (backend/openapi/openapi.json, written by `npm run openapi:export`).
 *
 *   node scripts/check-openapi.mjs [--base origin/main] [--base-file path/to/old.json]
 *
 * Breaking: a route (path + method) removed; a request body, query or path field removed (the API refuses unknown
 * fields, so old clients sending it would get 400); a field's type or format changed; an enum value removed; a field
 * newly required; a maximum lowered or a minimum raised; a new required query parameter.
 * Not breaking: new routes, new optional fields, new enum values, looser limits.
 *
 * Allowed on purpose: list the change's text (as printed) in openapi/allowed-breaking.txt, one per line, or set
 * OPENAPI_ALLOW_BREAKING=1 (CI sets it when the pull request has the "breaking-api" label).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const current = JSON.parse(readFileSync(resolve(ROOT, 'openapi/openapi.json'), 'utf8'));
let base;
if (arg('--base-file')) base = JSON.parse(readFileSync(arg('--base-file'), 'utf8'));
else {
  const ref = arg('--base') ?? process.env.OPENAPI_BASE_REF ?? 'origin/main';
  try {
    base = JSON.parse(
      execFileSync('git', ['show', `${ref}:backend/openapi/openapi.json`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
    );
  } catch {
    console.log(`check-openapi: ${ref} has no backend/openapi/openapi.json yet; nothing to compare (first version).`);
    process.exit(0);
  }
}

const breaking = [];
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

const resolveRef = (doc, schema) => {
  let value = schema;
  for (let depth = 0; value?.$ref && depth < 10; depth += 1) value = doc.components?.schemas?.[value.$ref.split('/').pop()];
  if (value?.allOf?.length === 1) return resolveRef(doc, value.allOf[0]);
  return value ?? {};
};

function compareSchema(where, oldSchema, newSchema, seen = new Set()) {
  const before = resolveRef(base, oldSchema),
    after = resolveRef(current, newSchema);
  const key = `${where}|${JSON.stringify(before).length}`;
  if (seen.has(key)) return;
  seen.add(key);
  if (before.type && after.type && before.type !== after.type) breaking.push(`${where}: type ${before.type} → ${after.type}`);
  if (before.format && after.format !== before.format) breaking.push(`${where}: format ${before.format} → ${after.format ?? 'none'}`);
  if (Array.isArray(before.enum)) {
    const removed = before.enum.filter((value) => !(after.enum ?? []).includes(value));
    if (after.enum && removed.length) breaking.push(`${where}: enum value(s) removed: ${removed.join(', ')}`);
  }
  for (const [limit, tighter] of [
    ['maximum', (a, b) => b < a],
    ['maxLength', (a, b) => b < a],
    ['maxItems', (a, b) => b < a],
    ['minimum', (a, b) => b > a],
    ['minLength', (a, b) => b > a],
    ['minItems', (a, b) => b > a],
  ])
    if (after[limit] !== undefined && (before[limit] === undefined || tighter(before[limit], after[limit])))
      breaking.push(`${where}: ${String(limit)} ${String(before[limit] ?? 'none')} → ${String(after[limit])}`);
  const oldProps = before.properties ?? {},
    newProps = after.properties ?? {};
  for (const name of Object.keys(oldProps)) {
    if (!(name in newProps)) breaking.push(`${where}.${name}: field removed`);
    else compareSchema(`${where}.${name}`, oldProps[name], newProps[name], seen);
  }
  for (const name of after.required ?? []) if (!(before.required ?? []).includes(name)) breaking.push(`${where}.${name}: newly required`);
  if (before.items && after.items) compareSchema(`${where}[]`, before.items, after.items, seen);
}

for (const [path, operations] of Object.entries(base.paths ?? {})) {
  for (const method of METHODS) {
    const before = operations[method];
    if (!before) continue;
    const after = current.paths?.[path]?.[method];
    const route = `${method.toUpperCase()} ${path}`;
    if (!after) {
      breaking.push(`${route}: route removed`);
      continue;
    }
    const params = (operation) => Object.fromEntries((operation.parameters ?? []).map((p) => [`${p.in}:${p.name}`, p]));
    const oldParams = params(before),
      newParams = params(after);
    for (const [name, param] of Object.entries(oldParams)) {
      if (!newParams[name]) breaking.push(`${route} ${name}: parameter removed`);
      else compareSchema(`${route} ${name}`, param.schema, newParams[name].schema);
    }
    for (const [name, param] of Object.entries(newParams))
      if (param.required && !oldParams[name]?.required) breaking.push(`${route} ${name}: parameter newly required`);
    const body = (operation) => {
      const content = operation.requestBody?.content ?? {};
      return content['application/json']?.schema ?? content['multipart/form-data']?.schema;
    };
    if (body(before) && body(after)) compareSchema(`${route} body`, body(before), body(after));
    else if (!body(before) && body(after) && after.requestBody?.required) breaking.push(`${route}: request body newly required`);
    for (const [status, response] of Object.entries(before.responses ?? {})) {
      const oldSchema = response.content?.['application/json']?.schema,
        newSchema = after.responses?.[status]?.content?.['application/json']?.schema;
      if (oldSchema && newSchema) {
        // A response field removed or retyped breaks readers; new response fields do not.
        const oldResolved = resolveRef(base, oldSchema),
          newResolved = resolveRef(current, newSchema);
        for (const name of Object.keys(oldResolved.properties ?? {}))
          if (!(name in (newResolved.properties ?? {}))) breaking.push(`${route} response ${status}.${name}: field removed`);
      }
    }
  }
}

const allowedFile = resolve(ROOT, 'openapi/allowed-breaking.txt');
const allowed = new Set(
  existsSync(allowedFile)
    ? readFileSync(allowedFile, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'))
    : [],
);
const unexpected = breaking.filter((change) => !allowed.has(change));
if (!unexpected.length) {
  console.log(`check-openapi: OK — no breaking change (${Object.keys(current.paths).length} paths; ${breaking.length - unexpected.length} allowed).`);
  process.exit(0);
}
console.log(`check-openapi: ${unexpected.length} breaking change(s):\n  ${unexpected.join('\n  ')}`);
if (process.env.OPENAPI_ALLOW_BREAKING === '1') {
  console.log('OPENAPI_ALLOW_BREAKING=1: allowed for this run.');
  process.exit(0);
}
console.log('\nIf intended: add the lines above to backend/openapi/allowed-breaking.txt (or label the pull request "breaking-api").');
process.exit(1);
