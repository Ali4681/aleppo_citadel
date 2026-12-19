/**
 * Every route of the running application, read from the controllers' metadata (the same data Nest routes with), with
 * its access policy. Paths use the Nest form (/api/v1/assets/buildings/:id); `concrete()` fills the parameters.
 */
import type { INestApplication, Type } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { ACCESS_KEY, type AccessPolicy } from '../../src/access/access.js';

export type Route = { method: string; path: string; key: string; policy: AccessPolicy | undefined };

export function discoverRoutes(app: INestApplication): Route[] {
  const discovery = new DiscoveryService(app.get(ModulesContainer));
  const scanner = new MetadataScanner(),
    reflector = app.get(Reflector);
  const routes: Route[] = [];
  for (const wrapper of discovery.getControllers()) {
    const metatype = wrapper.metatype as Type<unknown>;
    const prototype = Object.getPrototypeOf(wrapper.instance) as Record<string, (...args: unknown[]) => unknown>;
    const bases = ([] as string[]).concat((Reflect.getMetadata(PATH_METADATA, metatype) as string | string[] | undefined) ?? '');
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[name];
      const paths = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
      if (paths === undefined) continue;
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
      const policy = reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_KEY, [handler, metatype]);
      for (const base of bases)
        for (const path of ([] as string[]).concat(paths)) {
          const full = `/api/v1/${[base, path].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '');
          routes.push({ method, path: full, key: `${method} ${full}`, policy });
        }
    }
  }
  return routes.sort((a, b) => a.key.localeCompare(b.key));
}

/** The path with every :param replaced (a fixed unused UUID unless given). */
export const concrete = (path: string, values: Record<string, string> = {}, fallback = '00000000-0000-4000-8000-000000000000') =>
  path.replace(/:([a-zA-Z]+)/g, (_, name: string) => values[name] ?? fallback);
