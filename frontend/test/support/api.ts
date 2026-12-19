/**
 * The mocked API for component tests (MSW), tied to the backend's OpenAPI spec (backend/openapi/openapi.json):
 *  - every route is declared with route(), and test/unit/msw-contract.test.ts fails if a route is not in the spec;
 *  - every JSON request body a component sends is checked against the operation's request schema (required fields,
 *    types, no unknown fields, as the API's ValidationPipe with forbidNonWhitelisted would), and a mismatch fails.
 * The spec has no response schemas, so response bodies are written here against the console's own types.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { http, HttpResponse, type JsonBodyType } from 'msw';
import { API_BASE } from '@/components/console/session';

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[]; $ref?: string; allOf?: Schema[] };
type Spec = {
  paths: Record<string, Record<string, { requestBody?: { content?: Record<string, { schema?: Schema }> } }>>;
  components: { schemas: Record<string, Schema> };
};

export const SPEC: Spec = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../backend/openapi/openapi.json'), 'utf8'));
/** The API prefix in the spec's paths (/api/v1). */
const PREFIX = new URL(API_BASE).pathname.replace(/\/$/, '');

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
/** Every route the mocks answer, as "METHOD /path/{param}" in spec form. */
export const DECLARED: { method: Method; path: string }[] = [];
/** Body problems found during the current test; setup-component.ts fails the test when any is left. */
export const bodyProblems: string[] = [];

const deref = (schema: Schema): Schema => (schema.$ref ? SPEC.components.schemas[schema.$ref.split('/').at(-1)!] : (schema.allOf?.[0] ?? schema));

export function checkBody(value: unknown, schema: Schema, where: string): string[] {
  const resolved = deref(schema);
  if (resolved.enum && !resolved.enum.includes(value)) return [`${where}: ${JSON.stringify(value)} is not one of ${JSON.stringify(resolved.enum)}`];
  switch (resolved.type) {
    case 'string':
      return typeof value === 'string' ? [] : [`${where}: expected a string`];
    case 'number':
    case 'integer':
      return typeof value === 'number' ? [] : [`${where}: expected a number`];
    case 'boolean':
      return typeof value === 'boolean' ? [] : [`${where}: expected a boolean`];
    case 'array':
      return Array.isArray(value)
        ? value.flatMap((item, index) => (resolved.items ? checkBody(item, resolved.items, `${where}[${index}]`) : []))
        : [`${where}: expected an array`];
    default: {
      if (!resolved.properties) return [];
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${where}: expected an object`];
      const record = value as Record<string, unknown>;
      return [
        ...(resolved.required ?? []).filter((key) => record[key] === undefined).map((key) => `${where}.${key}: required`),
        ...Object.keys(record)
          .filter((key) => !(key in resolved.properties!))
          .map((key) => `${where}.${key}: not in the API's schema`),
        ...Object.entries(record)
          .filter(([key, item]) => key in resolved.properties! && item !== undefined && item !== null)
          .flatMap(([key, item]) => checkBody(item, resolved.properties![key], `${where}.${key}`)),
      ];
    }
  }
}

/**
 * Declares a mocked route. `path` is the API path without the prefix, in spec form ("/admin/users/{id}").
 * The reply gets the parsed JSON body (already checked against the spec) and the path parameters.
 */
export function route(
  method: Method,
  path: string,
  reply: (input: { body: unknown; params: Record<string, string>; url: URL }) => JsonBodyType | Response | Promise<JsonBodyType | Response>,
) {
  DECLARED.push({ method, path });
  const mswPath = `${API_BASE}${path.replace(/\{(\w+)\}/g, ':$1')}`;
  return http[method](mswPath, async ({ request, params }) => {
    let body: unknown = undefined;
    if ((request.headers.get('content-type') ?? '').includes('application/json')) {
      body = await request.json();
      const schema = SPEC.paths[`${PREFIX}${path}`]?.[method]?.requestBody?.content?.['application/json']?.schema;
      if (schema) bodyProblems.push(...checkBody(body, schema, `${method.toUpperCase()} ${path} body`));
      else bodyProblems.push(`${method.toUpperCase()} ${path}: sent a JSON body, but the API takes none`);
    }
    const result = await reply({ body, params: params as Record<string, string>, url: new URL(request.url) });
    return result instanceof Response ? result : HttpResponse.json(result);
  });
}

/** An API error in the shape Nest sends. */
export const apiError = (status: number, message: string | string[], extra: Record<string, unknown> = {}) =>
  HttpResponse.json({ statusCode: status, message, ...extra }, { status });

export { HttpResponse };
