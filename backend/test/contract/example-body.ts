/**
 * A minimal valid request body from an OpenAPI schema: required properties only, each the simplest value its type
 * and limits allow. Used to show that a route refuses the id in its path (404) rather than the body (400).
 */
import type { OpenAPIObject } from '@nestjs/swagger';

type Schema = {
  $ref?: string;
  type?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  minItems?: number;
  format?: string;
  allOf?: Schema[];
  oneOf?: Schema[];
  anyOf?: Schema[];
};

/** Not the id used in the path (00…000), so a route comparing the two (reassign) still looks the path id up. */
const UUID = '00000000-0000-4000-8000-000000000001';

export function exampleValue(doc: OpenAPIObject, schema: Schema | undefined, name = '', depth = 0): unknown {
  if (!schema || depth > 6) return undefined;
  if (schema.$ref) return exampleValue(doc, doc.components?.schemas?.[schema.$ref.split('/').pop()!] as Schema, name, depth + 1);
  const choice = schema.allOf?.[0] ?? schema.oneOf?.[0] ?? schema.anyOf?.[0];
  if (choice) return exampleValue(doc, choice, name, depth + 1);
  if (schema.enum?.length) return schema.enum[0];
  if (/latitude/i.test(name)) return 36.2;
  if (/longitude/i.test(name)) return 37.16;
  switch (schema.type) {
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const key of schema.required ?? []) out[key] = exampleValue(doc, schema.properties?.[key], key, depth + 1);
      return out;
    }
    case 'array':
      return Array.from({ length: schema.minItems ?? 0 }, () => exampleValue(doc, schema.items, name, depth + 1));
    case 'number':
    case 'integer':
      return schema.minimum ?? (schema.maximum !== undefined ? Math.min(0, schema.maximum) : 1);
    case 'boolean':
      return false;
    case 'string':
      if (schema.format === 'uuid' || /id$/i.test(name)) return UUID;
      if (schema.format === 'date-time' || /date|At$/.test(name)) return '2026-01-01T00:00:00.000Z';
      if (/email/i.test(name)) return 'probe@example.org';
      if (/color|colour/i.test(name)) return '#336699';
      return 'x'.repeat(Math.max(1, schema.minLength ?? 1));
    default:
      return undefined;
  }
}

export function exampleBody(doc: OpenAPIObject, requestBody: unknown): unknown {
  const content = (requestBody as { content?: Record<string, { schema?: Schema }> })?.content;
  const schema = content?.['application/json']?.schema;
  return schema ? exampleValue(doc, schema) : undefined;
}
