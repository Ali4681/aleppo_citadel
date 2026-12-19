/**
 * Generates src/metadata.ts with the @nestjs/swagger CLI plugin (DTO properties and types read from the TypeScript
 * types and class-validator decorators), so the OpenAPI document describes request bodies and query fields without
 * an @ApiProperty on every field. main.ts and the OpenAPI export load it (SwaggerModule.loadPluginMetadata). The file
 * is generated and committed; `npm run check:generated` fails when it is stale.
 *
 *   npm run openapi:metadata
 */
import { resolve } from 'node:path';
import { PluginMetadataGenerator } from '@nestjs/cli/lib/compiler/plugins/plugin-metadata-generator.js';
import { ReadonlyVisitor } from '@nestjs/swagger/plugin';

const root = resolve(import.meta.dirname, '..');
new PluginMetadataGenerator().generate({
  visitors: [new ReadonlyVisitor({ introspectComments: true, classValidatorShim: true, pathToSource: resolve(root, 'src') })],
  outputDir: resolve(root, 'src'),
  watch: false,
  tsconfigPath: resolve(root, 'tsconfig.build.json'),
});
